import { bounds, type Page } from "../core";
export async function pixels(
  file: File | ImageBitmap,
  p?: Page,
  max = Infinity,
  quality = 0.95,
  preview = false,
  shared = false,
  mainEncode = file instanceof ImageBitmap,
  checkInk = false,
) {
  const im =
    file instanceof ImageBitmap
      ? file
      : await createImageBitmap(file, { imageOrientation: "from-image" });
  const c = new OffscreenCanvas(1, 1);
  try {
    const { width: w, height: h } = im;
    if (!p) return { width: w, height: h };
    const r = bounds(p),
      x = Math.round(r.x * w),
      y = Math.round(r.y * h);
    const a = Math.round((r.x + r.width) * w) - x,
      b = Math.round((r.y + r.height) * h) - y;
    if (a <= 0 || b <= 0) throw Error("裁切宽高不足 1 像素");
    const k = Math.min(1, max / Math.max(a, b)),
      u = Math.max(1, Math.round(a * k)),
      v = Math.max(1, Math.round(b * k));
    const turn = preview ? p.rotation : 0;
    c.width = turn % 180 ? v : u;
    c.height = turn % 180 ? u : v;
    const g = c.getContext("2d", { alpha: false })!;
    g.fillStyle = "white";
    g.fillRect(0, 0, c.width, c.height);
    g.translate(c.width / 2, c.height / 2);
    g.rotate((turn * Math.PI) / 180);
    g.imageSmoothingQuality = "high";
    g.drawImage(im, x, y, a, b, -u / 2, -v / 2, u, v);
    if (!shared) im.close();
    if (checkInk && u * v <= 2e6) {
      const data = g.getImageData(0, 0, u, v).data;
      let binary = true;
      for (let i = 0; i < data.length; i += 4) {
        if (
          (data[i] !== 0 && data[i] !== 255) ||
          data[i + 1] !== data[i] ||
          data[i + 2] !== data[i]
        ) {
          binary = false;
          break;
        }
      }
      if (binary && c.convertToBlob) {
        const blob = await c.convertToBlob({ type: "image/png" });
        if (blob.type === "image/png" && blob.size)
          return { width: u, height: v, blob, lossless: true };
      }
    }
    if (mainEncode)
      return {
        width: c.width,
        height: c.height,
        bitmap: c.transferToImageBitmap(),
      };
    const blob = await c.convertToBlob({ type: "image/jpeg", quality });
    if (blob.type !== "image/jpeg" || !blob.size) throw Error("JPEG 编码失败");
    return { width: c.width, height: c.height, blob };
  } finally {
    if (!shared) im.close();
    c.width = c.height = 1;
  }
}
export function detect(buffer: ArrayBuffer) {
  const a = new Uint8Array(buffer.slice(0, 64)),
    s = String.fromCharCode(...a);
  if (s.startsWith("%PDF-")) return "pdf";
  if (s.startsWith("\xff\xd8\xff")) return "jpeg";
  if (s.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (s.slice(4, 8) === "ftyp" && /heic|heix|mif1/.test(s)) return "heic";
  throw Error(buffer.byteLength ? "格式未知或文件头损坏" : "文件为空");
}
