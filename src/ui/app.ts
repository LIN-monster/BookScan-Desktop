import { Session, downloadURL, endDownloads } from "./session";
import { releaseScripts } from "../workers/script";
import { presets, target } from "../image/quality";
import { id, plan, positive, safeName, type Page, type Source } from "../core";
import { queue } from "../workers/client";
import { verify, preview, release, shutdownPDF } from "../pdf";
const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
const show = (key: string, on: boolean) => ($(key).hidden = !on);
const val = (key: string) => $(key).value;
const number = (key: string) => Number(val(key));
const label = (key: string, t: string) => ($(key).textContent = t);
const mb = (size: number) => (size / 1e6).toFixed(2) + " MB";
const button = (name: string, fn: () => void) => {
  const b = document.createElement("button");
  b.textContent = name;
  b.onclick = fn;
  return b;
};
const dialog = (key: string) =>
  document.querySelector<HTMLDialogElement>("#" + key)!;
let session = new Session(),
  book = session.book,
  selection = new Set<string>(),
  offset = 0,
  busy = false;
let thumb = new AbortController(),
  drawing = Promise.resolve();
const src = (p: Page) => book.sources.get(p.sourceId)!;
const picked = () => book.active.filter((p) => selection.has(p.pageId));
const per = 16;
function notify(t: string) {
  label("message", t);
  show("status", !!t);
  show("cancel", busy);
  show("dismiss", !busy);
}
function lock(on: boolean) {
  busy = on;
  for (const el of document.querySelectorAll<HTMLElement>("main,header"))
    el.inert = on;
  $("volumes").inert = false;
}
function stopDrawing() {
  thumb.abort();
  thumb = new AbortController();
  session.stopPreviews();
  // A cleared task may still be waiting for File.arrayBuffer(). Its queued
  // cleanup must never close the next session's PDF.js document.
  const owner = session;
  const cleanup = () => (owner === session ? release() : undefined);
  drawing = drawing.then(cleanup, cleanup);
}
async function run(
  fn: (signal: AbortSignal, tell: (s: string) => void) => Promise<void>,
  attempt?: { logicalPage: number; retry: () => void },
) {
  if (busy) return;
  stopDrawing();
  lock(true);
  const owner = session,
    signal = owner.control.signal;
  const start = performance.now();
  let msg = "",
    end = "";
  const tick = () =>
    !signal.aborted &&
    notify(
      msg + "　·　" + Math.floor((performance.now() - start) / 1000) + " 秒",
    );
  const timer = setInterval(tick, 500);
  const stop = () => clearInterval(timer);
  signal.addEventListener("abort", stop, { once: true });
  try {
    await drawing;
    signal.throwIfAborted();
    await fn(signal, (s) => {
      msg = s;
      tick();
    });
  } catch (e) {
    if (owner === session) {
      if (attempt && volumes.length && !current) {
        jobStatus = "failed";
        failedPage = attempt.logicalPage;
        const again = button("重试此卷", () => {
          if (session === owner && !busy && again.isConnected) {
            again.remove();
            attempt.retry();
          }
        });
        $("volumes").append(again);
      } else reset();
      end = String(e) + "。请检查输入或调整设置后重试。";
    }
  } finally {
    stop();
    signal.removeEventListener("abort", stop);
    if (owner === session) {
      lock(false);
      render();
      notify(end);
    }
  }
}
$("cancel").onclick = () => {
  dropTask();
  notify("任务已取消并清空，原件与已下载文件不受影响");
};
$("dismiss").onclick = () => notify("");
$("about").onclick = () => dialog("help").showModal();
document
  .querySelectorAll<HTMLButtonElement>(".close")
  .forEach((b) => (b.onclick = () => b.closest("dialog")!.close()));
document
  .querySelectorAll<HTMLButtonElement>(".pick")
  .forEach((b) => (b.onclick = () => $("files").click()));
$("files").onchange = () => {
  const fs = Array.from($("files").files!);
  $("files").value = "";
  add(fs);
};
document.ondragover = (e) => {
  e.preventDefault();
  $("drop").classList.add("hover");
};
document.ondragleave = () => $("drop").classList.remove("hover");
document.ondrop = (e) => {
  e.preventDefault();
  $("drop").classList.remove("hover");
  if (!busy) add(Array.from(e.dataTransfer!.files));
};
function add(files: File[]) {
  if (!files.length || busy || !discard()) return;
  run(async (signal, tell) => {
    const w = queue(signal),
      items: Source[] = [];
    try {
      for (const file of files) {
        tell(
          "本地检查 " +
            (items.length + 1) +
            " / " +
            files.length +
            "　" +
            file.name,
        );
        const source: Source = {
          file,
          displayName: file.name,
          sourceId: id(),
          importIndex: book.sources.size + items.length,
          byteLength: file.size,
          count: 0,
          width: 0,
          height: 0,
          mediaType: "",
        };
        items.push(await w.run<Source>({ kind: "inspect", source }));
      }
      signal.throwIfAborted();
      book.append(items, val("mode") === "two", val("direction"));
      select(
        book.active.find(
          (p) => p.sourceId === items.find((s) => s.count)?.sourceId,
        ),
      );
    } finally {
      w.close();
    }
  });
}
function select(p?: Page) {
  selection = new Set(p ? [p.pageId] : []);
  if (p) offset = Math.floor(p.logicalIndex / per) * per;
}
function draw(p: Page, img: HTMLImageElement, max: number, original = false) {
  const owner = session,
    signal = owner.preview(img),
    scope = img.id === "large" ? signal : thumb.signal,
    s = src(p);
  const next = drawing.then(async () => {
    let w: ReturnType<typeof queue> | undefined;
    try {
      if (signal.aborted || !img.isConnected) return;
      if (s.mediaType !== "pdf") w = queue(signal);
      const blob = w
        ? await w.run<Blob>({
            kind: "preview",
            file: s.file,
            page: original
              ? {
                  ...p,
                  rotation: 0,
                  side: "single",
                  cropRect: { x: 0, y: 0, width: 1, height: 1 },
                }
              : p,
            max,
          })
        : await preview(
            s.file,
            p.sourcePageIndex,
            p.rotation,
            max,
            signal,
            scope,
          );
      if (signal.aborted || !img.isConnected) return;
      owner.attach(img, signal, blob);
    } catch (e) {
      if (!signal.aborted) {
        img.classList.add("failed");
        img.alt = "预览失败 · 请检查原件";
        img.title = String(e);
      }
    } finally {
      w?.close();
      if (drawing === next || (img.id === "large" && owner === session))
        await release();
    }
  });
  drawing = next;
}
const observer = new IntersectionObserver((entries) => {
  for (const e of entries)
    if (e.isIntersecting) {
      const img = e.target as HTMLImageElement;
      observer.unobserve(img);
      const p = book.active[Number(img.dataset.index)];
      if (!busy && p && img.isConnected && $("grid").contains(img))
        draw(p, img, 300);
    }
});
function render() {
  stopDrawing();
  observer.disconnect();
  const pages = book.active,
    ss = [...book.sources.values()],
    bad = ss.filter((x) => x.error).length;
  show("home", !ss.length);
  show("desk", !!ss.length);
  show("clear", !!ss.length);
  if (!picked().length) select(pages[offset] || pages[0]);
  if (offset >= pages.length)
    offset = Math.max(0, Math.floor((pages.length - 1) / per) * per);
  label(
    "stats",
    ss.length +
      " 个输入 · " +
      (ss.length - bad) +
      " 有效 · " +
      bad +
      " 异常\n" +
      "原片合计 " +
      mb(ss.reduce((a, s) => a + s.byteLength, 0)),
  );
  label("count", pages.length + " 个逻辑页");
  $("undo").disabled = !book.history.length;
  $("export").disabled = !pages.length || !!bad;
  for (const b of document.querySelectorAll<HTMLButtonElement>(
    "#sources button",
  ))
    b.onclick = null;
  $("sources").replaceChildren();
  const ordered = new Set([...book.pages.map(src), ...ss]);
  for (const s of ordered) {
    const p = pages.find((p) => src(p) === s);
    const b = button(
      (s.error ? "⚠ " : p ? "" : "已排除 · ") + s.displayName,
      () => {
        if (p) {
          select(p);
          render();
          $("grid").scrollTop = 0;
        }
      },
    );
    const sub = document.createElement("small");
    sub.textContent =
      s.error ||
      "#" +
        (s.importIndex + 1) +
        " · " +
        s.mediaType.toUpperCase() +
        " · " +
        (s.mediaType === "pdf" ? s.count + " 页" : s.width + " × " + s.height);
    b.append(sub);
    b.title = s.displayName;
    if (s.error) {
      b.className = "error";
      b.append("　点击移除异常项");
      b.onclick = () => {
        book.sources.delete(s.sourceId);
        render();
      };
    }
    $("sources").append(b);
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>("#grid button"))
    b.onclick = b.ondblclick = null;
  $("grid").replaceChildren();
  for (const p of pages.slice(offset, offset + per)) {
    const b = button("", () => {});
    const img = new Image();
    img.alt = "";
    img.dataset.index = String(p.logicalIndex);
    b.append(
      img,
      String(p.logicalIndex + 1) +
        (p.side === "single" ? "" : p.side === "left" ? "　左" : "　右") +
        (p.rotation ? " · " + p.rotation + "°" : ""),
    );
    b.title = src(p).displayName;
    b.dataset.id = p.pageId;
    b.onclick = (e) => {
      if (e.metaKey || e.ctrlKey) {
        if (selection.has(p.pageId)) selection.delete(p.pageId);
        else selection.add(p.pageId);
      } else select(p);
      focusPage();
    };
    b.ondblclick = () => zoom(p);
    $("grid").append(b);
    observer.observe(img);
  }
  $("prev").disabled = !offset;
  $("next").disabled = offset + per >= pages.length;
  label(
    "range",
    pages.length
      ? offset +
          1 +
          " – " +
          Math.min(offset + per, pages.length) +
          " / " +
          pages.length
      : "无页面",
  );
  focusPage();
  estimate();
}
function focusPage() {
  const items = picked(),
    p = items[0];
  for (const b of document.querySelectorAll<HTMLElement>("#grid button"))
    b.classList.toggle("chosen", selection.has(b.dataset.id!));
  label(
    "selected",
    p ? "已选 " + items.length + " 页 · " + src(p).displayName : "请先选择页面",
  );
  for (const key of ["rotate", "remove", "zoom", "move"]) $(key).disabled = !p;
  $("position").value = String((p?.logicalIndex || 0) + 1);
  const photo = !!p && src(p).mediaType !== "pdf";
  show("geometry", photo);
  session.close($("original") as unknown as HTMLImageElement);
  if (!photo) {
    const blank = new Image();
    blank.id = "original";
    $("original").replaceWith(blank);
    return;
  }
  $("layout").value = p.side === "single" ? "one" : "two";
  $("direction").value = p.readingDirection;
  $("split").value = String(p.splitLine * 100);
  const r = p.cropRect;
  [r.x, r.y, 1 - r.x - r.width, 1 - r.y - r.height].forEach(
    (v, i) => ($("edge" + i).value = String(Math.round(v * 100))),
  );
  const img = new Image();
  img.id = "original";
  $("original").replaceWith(img);
  draw(p, img, 550, true);
  guide();
}
function stopZoom() {
  const img = document.querySelector<HTMLImageElement>("#large")!;
  session.close(img);
  img.removeAttribute("src");
  img.classList.remove("failed");
  img.title = "";
  img.alt = "";
}
dialog("viewer").onclose = () => {
  if (!dialog("viewer").open) stopZoom();
};
dialog("viewer").oncancel = stopZoom;
dialog("viewer").querySelector<HTMLButtonElement>(".close")!.onclick = () => {
  stopZoom();
  dialog("viewer").close();
};

function zoom(p: Page) {
  stopZoom();
  const img = new Image();
  img.id = "large";
  img.alt = "读取中…";
  $("large").replaceWith(img);
  dialog("viewer").showModal();
  draw(p, img, 2500);
}
$("zoom").onclick = () => zoom(picked()[0]);
for (const [i, t] of ["左", "上", "右", "下"].entries()) {
  const input = document.createElement("input");
  input.id = "edge" + i;
  input.type = "number";
  input.min = "0";
  input.max = "99";
  input.value = "0";
  input.oninput = guide;
  $("edges").append(t, input);
}
function edges() {
  return [0, 1, 2, 3].map((i) => number("edge" + i));
}
function guide() {
  const [l, t, r, b] = edges();
  $("box").style.inset = [t, r, b, l].map((x) => x + "%").join(" ");
  $("line").style.left = val("split") + "%";
  show("line", val("layout") === "two");
  label("percent", val("split") + "%");
}
$("split").oninput = $("layout").onchange = guide;
function edit(fn: () => void) {
  try {
    if (!discard()) return;
    fn();
    render();
    notify("");
  } catch (e) {
    notify(String(e));
  }
}
function apply(all: boolean) {
  const [x, y, r, b] = edges().map((n) => n / 100);
  const ids = new Set((all ? book.active : picked()).map((p) => p.sourceId));
  if (
    !confirm(
      "重建" +
        (all ? "全部有效" : "所选") +
        "照片的页面？同一原片已删除的半页会恢复，两侧沿用首个页面的旋转。",
    )
  )
    return;
  edit(() =>
    book.layout(
      ids,
      val("layout") === "two",
      val("direction"),
      number("split") / 100,
      { x, y, width: 1 - x - r, height: 1 - y - b },
    ),
  );
}
$("apply").onclick = () => apply(false);
$("batch").onclick = () => apply(true);
$("all").onclick = () => {
  selection = new Set(book.active.map((p) => p.pageId));
  focusPage();
};
$("order").onchange = () => {
  edit(() => {
    book.sort(val("order") === "natural");
    select(book.active[0]);
  });
  $("order").value = "";
};
$("remove").onclick = () => edit(() => book.edit(selection, true));
$("rotate").onclick = () => edit(() => book.edit(selection));
$("undo").onclick = () => edit(() => book.undo());
$("move").onclick = () =>
  edit(() => {
    const i = positive(val("position")) - 1;
    if (!book.active[i] || selection.size !== 1)
      throw Error("请选择一个页面并填写有效位置");
    book.move(picked()[0], i);
    select(book.active[i]);
  });
for (const key of ["next", "prev"])
  $(key).onclick = () => {
    offset += key === "next" ? per : -per;
    select(book.active[offset]);
    render();
    $("grid").scrollTop = 0;
  };
function dropTask() {
  stopZoom();
  for (const d of document.querySelectorAll("dialog[open]"))
    (d as HTMLDialogElement).close();
  observer.disconnect();
  stopDrawing();
  session.dispose();
  shutdownPDF();
  drawing = Promise.resolve();
  session = new Session();
  book = session.book;
  reset();
  lock(false);
  $("files").value = "";
  $("name").value = "Book";
  for (const s of document.querySelectorAll<HTMLSelectElement>("main select"))
    s.selectedIndex = 0;
  $("low").checked = false;
  $("value").value = "";
  show("value", false);
  $("split").value = "50";
  for (let i = 0; i < 4; i++) $("edge" + i).value = "0";
  guide();
  select();
  offset = 0;
  render();
  notify("");
}
$("clear").onclick = () => {
  if (confirm("清空当前任务？未下载的结果将丢失，原件与已下载文件不受影响。"))
    dropTask();
};
window.addEventListener("pagehide", () => {
  dropTask();
  endDownloads();
  releaseScripts();
});
// History traversal can restore form state after pageshow. Never reset on blur.
window.addEventListener("pageshow", (e) => {
  if (e.persisted || (!book.sources.size && !busy)) dropTask();
});
function options() {
  const mode = val("strategy"),
    v = val("value"),
    index = number("quality");
  return {
    ends: plan(book.active.length, mode, v),
    mode,
    limit:
      mode === "bytes"
        ? positive(v)
        : mode === "gem"
          ? 180e6
          : mode === "chat"
            ? 450e6
            : Number.MAX_SAFE_INTEGER,
    ...presets[index],
    low: $("low").checked,
    a4:
      document.querySelector<HTMLSelectElement>("#paper")!.selectedIndex === 1,
  };
}
function estimate() {
  try {
    const pages = book.active;
    if (!pages.length) {
      label("estimate", "");
      return;
    }
    const o = options();
    let photos = 0,
      pdf = 0;
    // Rough encoded bytes per target pixel from the synthetic book set.
    // Existing PDF input is prorated because page resources may be shared.
    const rate = [0.24, 0.25, 0.224, 0.215][number("quality")];
    for (const p of pages) {
      const s = src(p);
      if (s.mediaType === "pdf") {
        pdf += s.byteLength / s.count;
        continue;
      }
      const t = target(s, p, o.max, o.auto);
      photos += t.pixels * rate;
    }
    const size = photos + pdf + pages.length * 400;
    const count = Math.max(
      o.ends.length,
      Math.ceil(size / o.limit),
      Math.ceil(photos / (o.low ? 13e6 : 145e6)),
    );
    label(
      "estimate",
      (o.auto
        ? "学习档 · 大图长边目标 3000 px / 85%。像素减少不足 20% 时不缩放，可安全直嵌的 JPEG 节省不足 10% 时保留原编码。"
        : "") +
        "预计输出约 " +
        mb(size) +
        "（估算）· 约 " +
        count +
        " 卷。内容会影响大小，分卷不压缩。1 MB = 10⁶ 字节。",
    );
  } catch (e) {
    label("estimate", String(e));
  }
}
$("strategy").onchange = () => {
  const m = val("strategy");
  show("value", ["pages", "bytes", "manual"].includes(m));
  $("value").value =
    m === "manual"
      ? "1-" + book.active.length
      : m === "pages"
        ? "100"
        : "100000000";
  estimate();
};
$("quality").onchange = $("value").oninput = $("low").onchange = estimate;
type Volume = {
  number: number;
  filename: string;
  first: number;
  last: number;
  bytes: number;
  status: string;
  verified: boolean;
  pages: object[];
};
let jobStatus = "pending";
let failedPage: number | undefined;
let volumes: Volume[] = [],
  current: Blob | undefined,
  jobId = "",
  settings: ReturnType<typeof options> | undefined,
  title = "";
function reset() {
  settings = undefined;
  title = "";
  label("total", "");
  volumes = [];
  current = undefined;
  jobId = "";
  jobStatus = "pending";
  failedPage = undefined;
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#volumes button",
  ))
    button.onclick = null;
  $("volumes").replaceChildren();
  show("manifest", false);
}
function discard() {
  if (current && !confirm("放弃尚未确认保存的卷并重新整理？")) return false;
  reset();
  return true;
}
function download(blob: Blob, name: string) {
  try {
    const a = document.createElement("a");
    a.download = name;
    a.href = downloadURL(blob);
    document.body.append(a);
    try {
      a.click();
    } finally {
      a.remove();
    }
    return true;
  } catch (e) {
    notify("下载失败，请检查磁盘空间或下载权限后重试。" + String(e));
    return false;
  }
}
$("manifest").onclick = () => {
  if (!jobId || !volumes.length || busy) return;
  download(
    new Blob(
      [
        JSON.stringify(
          {
            jobId,
            jobStatus,
            // Never serialize exception messages, file names or Worker payloads.
            jobError:
              failedPage === undefined
                ? ""
                : {
                    code: "EXPORT_FAILED",
                    logicalPage: failedPage,
                    message: "导出失败，请检查输入或调整设置后重试。",
                  },
            settings,
            volumes,
            excluded: book.pages.filter((p) => p.isExcluded),
            total: book.active.length,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    ),
    title + "_" + jobId + ".json",
  );
};
$("export").onclick = () => {
  if (busy) return;
  try {
    if (!discard()) return;
    settings = options();
    title = safeName(val("name"));
    jobId = id().slice(0, 12);
    generate(0);
  } catch (e) {
    notify(String(e));
  }
};
function generate(first: number) {
  const config = settings!,
    token = jobId;
  failedPage = undefined;
  jobStatus = "processing";
  const attempt = {
    logicalPage: first + 1,
    retry: () => {
      if (token === jobId) generate(first);
    },
  };
  run(async (signal, tell) => {
    const pages = book.active,
      n = volumes.length + 1;
    tell("正在生成第 " + n + " 卷");
    let end = config.ends.find((e) => e > first)!;
    while (true) {
      const batch = pages.slice(first, end);
      attempt.logicalPage = first + 1;
      const w = queue(signal);
      type Candidate = {
        data: Uint8Array<ArrayBuffer>;
        refs: number[];
        dimensions: number[][];
        direct: number[];
        lossless: number[];
        over: number;
        count: number;
      };
      const c = await w
        .run<Candidate>(
          {
            kind: "volume",
            job: {
              ...config,
              pages: batch,
              sources: [...new Set(batch.map(src))],
            },
          },
          (i) => {
            if (Number.isSafeInteger(i) && i > first && i <= end)
              attempt.logicalPage = i;
            tell(
              "第 " +
                n +
                " 卷 · 处理逻辑页 " +
                i +
                " / " +
                pages.length +
                " · 已核验 " +
                first +
                " 页",
            );
          },
        )
        .finally(() => w.close());
      signal.throwIfAborted();
      if (token !== jobId) return;
      // Volume-level failures refer to the first unconfirmed page.
      attempt.logicalPage = first + 1;
      if (c.over) {
        if (c.count === 1)
          throw Error(
            "第 " +
              (first + 1) +
              " 页单页超限（" +
              c.over +
              " 字节），请提高上限或选择更小的照片预设",
          );
        end =
          first +
          Math.max(
            1,
            Math.min(
              c.count - 1,
              Math.floor((c.count * config.limit) / c.over),
            ),
          );
        continue;
      }
      jobStatus = "generated";
      const blob = new Blob([c.data], { type: "application/pdf" });
      tell("第 " + n + " 卷 · 独立核验页数、页序与字节");
      await verify(blob, c.refs, signal);
      signal.throwIfAborted();
      const last = first + c.refs.length;
      const filename =
        title +
        "_" +
        jobId +
        "_" +
        String(n).padStart(3, "0") +
        "_p" +
        String(first + 1).padStart(4, "0") +
        "-" +
        String(last).padStart(4, "0") +
        ".pdf";
      const v: Volume = {
        number: n,
        filename,
        first: first + 1,
        last,
        bytes: blob.size,
        verified: true,
        status: "verified",
        pages: batch.slice(0, c.refs.length).map((p, i) => ({
          ...p,
          logicalIndex: p.logicalIndex + 1,
          volumeIndex: i + 1,
          dimensions: c.dimensions[i],
          encoding:
            src(p).mediaType === "pdf"
              ? "copy"
              : c.lossless.includes(i)
                ? "lossless-png"
                : c.direct.includes(i)
                  ? "original-jpeg"
                  : "jpeg",
          units: src(p).mediaType === "pdf" ? "pt" : "px",
        })),
      };
      jobStatus = "verified";
      volumes.push(v);
      current = blob;
      const sum = volumes.reduce((a, v) => a + v.bytes, 0);
      label(
        "total",
        (last === pages.length ? "实际输出合计" : "已生成合计") +
          " " +
          mb(sum) +
          " · " +
          sum +
          " 字节",
      );
      show("manifest", true);
      const row = document.createElement("section"),
        info = document.createElement("p");
      const update = (s: string) =>
        (info.textContent =
          "卷 " +
          n +
          " · 页 " +
          (first + 1) +
          "–" +
          last +
          " · " +
          mb(blobSize) +
          " · " +
          blobSize +
          " 字节 · " +
          s);
      const blobSize = v.bytes;
      update("已生成 · 页序及大小已核验");
      const save = button("下载 PDF", () => {
        if (
          busy ||
          token !== jobId ||
          volumes.at(-1) !== v ||
          !current ||
          !download(current, filename)
        )
          return;
        jobStatus = v.status = "downloadTriggered";
        update("已触发下载，请等浏览器完成后再关闭网页");
        confirmSave.hidden = false;
      });
      const more = last < pages.length;
      const confirmSave = button(
        more ? "确认已保存，继续下一卷" : "确认已保存",
        () => {
          if (
            busy ||
            token !== jobId ||
            volumes.at(-1) !== v ||
            v.status !== "downloadTriggered"
          )
            return;
          jobStatus = v.status = "saveConfirmed";
          current = undefined;
          update("用户已确认保存");
          save.onclick = confirmSave.onclick = null;
          row.replaceChildren(info);
          if (more) generate(last);
        },
      );
      confirmSave.hidden = true;
      row.append(info, save, confirmSave);
      $("volumes").append(row);
      row.scrollIntoView({ block: "nearest" });
      return;
    }
  }, attempt);
}
for (const el of document.querySelectorAll("input,select"))
  el.setAttribute("autocomplete", "off");
if (
  !globalThis.Worker ||
  !globalThis.OffscreenCanvas ||
  !globalThis.createImageBitmap
)
  notify("当前浏览器缺少离线图像处理能力，请使用新版 Chrome 或 Safari。");
