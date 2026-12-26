import { cleanJpeg } from "../image/jpeg";
import { target, oversized, detailOK } from "../image/quality";
import { decodeHeic } from "../image/heic";
import {
  PDFStream,
  PDFDocument,
  PDFName,
  degrees,
  PageSizes,
} from "pdf-lib";
import { detect, pixels } from "../image";
import { type Source, type Page } from "../core";
const send = (data: object, transfer: Transferable[] = []) =>
  self.postMessage(data, { transfer });
let fulfill: (data: ArrayBuffer) => void;
function bytes(request: string): Promise<ArrayBuffer> {
  return new Promise((ok) => {
    fulfill = ok;
    send({ request });
  });
}
let receive: (image: ImageBitmap | "failed") => void;
async function local(buffer: ArrayBuffer, key: string) {
  const kind = detect(buffer);
  if (mainDecode) {
    const image = await new Promise<ImageBitmap | "failed">((ok) => {
      receive = ok;
      send({ request: key, bitmap: true, mime: "image/" + kind });
    });
    if (image !== "failed") return image;
    if (kind !== "heic") throw Error("浏览器无法解码此图像");
  }
  const file = new File([buffer], "input", { type: "image/" + kind });
  if (kind !== "heic") return file;
  if (!mainDecode) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      /* Try HEVC tiles below. */
    }
  }
  return decodeHeic(buffer);
}
declare const FileReaderSync: new () => {
  readAsArrayBuffer: (b: Blob) => ArrayBuffer;
};
async function encoded(
  { blob, bitmap }: { blob?: Blob; bitmap?: ImageBitmap },
  quality: number,
) {
  if (bitmap)
    return new Promise<ArrayBuffer>((ok) => {
      fulfill = ok;
      send({ encode: bitmap, quality }, [bitmap]);
    });
  return new FileReaderSync().readAsArrayBuffer(blob!);
}
async function inspect(s: Source) {
  try {
    if (s.byteLength > 320_000_000)
      throw Error("超过单份文件预检上限 320 MB，请先在本地分卷");
    const buffer = await bytes(s.sourceId);
    s.mediaType = detect(buffer);
    if (s.mediaType === "pdf") {
      const d = await PDFDocument.load(buffer, {
        throwOnInvalidObject: true,
        updateMetadata: false,
      });
      if (
        [
          "AcroForm",
          "OpenAction",
          "AA",
          "Names",
          "Outlines",
          "Collection",
          "Perms",
          "AF",
        ].some((k) => d.catalog.has(PDFName.of(k)))
      )
        throw Error("包含表单、书签、动作或附加数据，仅接受普通静态 PDF");
      const pages = d.getPages();
      if (
        !pages.length ||
        pages.some(
          (p) =>
            p.node.Annots()?.size() ||
            p.node.has(PDFName.of("AA")) ||
            !p.node.Contents() ||
            !(p.getWidth() > 0 && p.getHeight() > 0),
        )
      )
        throw Error("空页、链接、批注或无效页面，请检查静态 PDF");
      Object.assign(s, pages[0].getSize(), { count: pages.length });
    } else {
      if (buffer.byteLength > 90_000_000) throw Error("照片超过 90 MB");
      const dim = await pixels(await local(buffer, s.sourceId));
      if (dim.width * dim.height > 60e6) throw Error("超过 6000 万像素");
      Object.assign(s, dim, { count: 1 });
    }
  } catch (e) {
    s.error = String(e).includes("encrypted")
      ? "加密 PDF 无法处理"
      : String(e).slice(0, 180);
  }
  return s;
}
export type Job = {
  pages: Page[];
  sources: Source[];
  quality: number;
  max: number;
  a4: boolean;
  limit: number;
  low: boolean;
  auto: boolean;
};
async function volume({
  pages,
  sources,
  quality,
  max,
  a4,
  limit,
  low,
  auto,
}: Job) {
  const doc = await PDFDocument.create(),
    refs: number[] = [],
    dimensions: number[][] = [];
  let used = 0,
    pdfBytes = 0;
  const budget = low ? 13e6 : 145e6;
  const files = new Map(sources.map((s) => [s.sourceId, s]));
  // Only adjacent halves of the same photo may share a full-resolution bitmap.
  let shared: ImageBitmap | undefined;
  const direct: number[] = [],
    lossless: number[] = [];
  const groups = new Map<string, number[]>();
  let accepted = 0;
  try {
    for (let i = 0; i < pages.length; ) {
      const p = pages[i],
        s = files.get(p.sourceId)!;
      send({ progress: p.logicalIndex + 1 });
      try {
        if (s.mediaType === "pdf") {
          if (!groups.has(s.sourceId)) {
            if (i && pdfBytes + used + s.byteLength > 320e6) break;
            pdfBytes += s.byteLength;
            groups.set(s.sourceId, []);
          }
          groups.get(s.sourceId)!.push(i++);
          accepted = i;
        } else {
          const t = target(s, p, max, auto);
          const input = shared ? undefined : await bytes(s.sourceId);
          const original =
            input &&
            s.mediaType === "jpeg" &&
            t.whole &&
            (auto || t.limit === Infinity)
              ? cleanJpeg(input, s.width, s.height)
              : undefined;
          let jpeg: ArrayBuffer,
            width = s.width,
            height = s.height;
          const compare =
            original &&
            auto &&
            t.limit === Infinity &&
            oversized(original.byteLength, t.pixels);
          let png = false;
          if (original && t.limit === Infinity && !compare) {
            jpeg = original;
            direct.push(i);
          } else {
            const image = shared ?? (await local(input!, s.sourceId));
            const keep = pages[i + 1]?.sourceId === p.sourceId;
            if ((keep || compare) && !shared)
              shared =
                image instanceof ImageBitmap
                  ? image
                  : await createImageBitmap(image, {
                      imageOrientation: "from-image",
                    });
            const output = await pixels(
              shared ?? image,
              p,
              t.limit,
              quality,
              false,
              keep || !!compare,
              mainDecode,
              auto && s.mediaType === "png" && t.limit === Infinity,
            );
            png = !!output.lossless;
            width = output.width;
            height = output.height;
            jpeg = await encoded(output, quality);
            // A clean original wins if resampling saves under 10% of bytes.
            if (
              auto &&
              original &&
              (jpeg.byteLength > original.byteLength * 0.9 ||
                (compare && !(await detailOK(shared!, jpeg))))
            ) {
              jpeg = original;
              width = s.width;
              height = s.height;
              direct.push(i);
            }
          }
          if (pages[i + 1]?.sourceId !== p.sourceId) {
            shared?.close();
            shared = undefined;
          }
          // Flush PNGs immediately: pdf-lib otherwise retains all decoded
          // RGB planes until save. Charge the actual Flate stream to this volume.
          const ink = png ? await doc.embedPng(jpeg) : undefined;
          if (ink) await ink.embed();
          const cost = ink
            ? doc.context.lookup(ink.ref, PDFStream).getContentsSize()
            : jpeg.byteLength;
          if (
            (used + cost > budget || pdfBytes + used + cost > 320e6) &&
            i > 0
          ) {
            if (ink) doc.context.delete(ink.ref);
            break;
          }
          used += cost;
          const img = ink ?? (await doc.embedJpg(jpeg));
          if (ink) lossless.push(i);
          const size: [number, number] = a4
            ? width > height
              ? [PageSizes.A4[1], PageSizes.A4[0]]
              : PageSizes.A4
            : [width * 0.24, height * 0.24];
          const scale = Math.min(size[0] / width, size[1] / height);
          const w = width * scale,
            h = height * scale;
          const page = doc.addPage(size);
          page.drawImage(img, {
            x: (size[0] - w) / 2,
            y: (size[1] - h) / 2,
            width: w,
            height: h,
          });
          page.setRotation(degrees(p.rotation));
          refs[i] = page.ref.objectNumber;
          dimensions[i] = [width, height];
          accepted = ++i;
          if (used > limit) break;
        }
      } catch (e) {
        throw Error(
          "逻辑页 " +
            (p.logicalIndex + 1) +
            " · " +
            s.displayName +
            " · " +
            String(e),
        );
      }
    }
  } finally {
    shared?.close();
  }
  // Only one source document is loaded at a time. Copying in a single
  // call shares the source resource graph even across intervening photos.
  const copied = new Map<number, import("pdf-lib").PDFPage>();
  for (const [key, indices] of groups) {
    const input = await PDFDocument.load(await bytes(key), {
      updateMetadata: false,
      throwOnInvalidObject: true,
    });
    const copies = await doc.copyPages(
      input,
      indices.map((i) => pages[i].sourcePageIndex),
    );
    indices.forEach((i, k) => copied.set(i, copies[k]));
  }
  for (let i = 0; i < accepted; i++) {
    const page = copied.get(i);
    if (!page) continue;
    page.setRotation(
      degrees((page.getRotation().angle + pages[i].rotation) % 360),
    );
    doc.insertPage(i, page);
    refs[i] = page.ref.objectNumber;
    dimensions[i] = [page.getWidth(), page.getHeight()];
  }
  const data = await doc.save({ objectsPerTick: 100 });
  if (data.length > limit) {
    send({ result: { over: data.length, count: refs.length } });
    return;
  }
  send({ result: { data, refs, dimensions, direct, lossless } }, [data.buffer]);
}
let mainDecode = false;
self.onmessage = async ({ data: m }) => {
  try {
    if (m.image) {
      receive(m.image);
      return;
    }
    if (m.buffer) {
      fulfill(m.buffer);
      return;
    }
    mainDecode = m.mainDecode;
    if (m.kind === "inspect") send({ result: await inspect(m.source) });
    else if (m.kind === "preview") {
      const result = await encoded(
        await pixels(
          await local(await bytes("preview"), "preview"),
          m.page,
          m.max,
          0.88,
          true,
        ),
        0.88,
      );
      send({ result }, [result]);
    } else await volume(m.job);
  } catch (e) {
    send({ error: String(e) });
  }
};
