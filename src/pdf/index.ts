import { scriptURL } from "../workers/script";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
declare const PDFWORK: string, ASSETS: Record<string, string>;
const assets = ASSETS;
class LocalFiles {
  async fetch({ filename }: { filename: string }) {
    if (!Object.hasOwn(assets, filename))
      throw Error("缺少离线字体或解码资源 " + filename);
    return Uint8Array.from(atob(assets[filename]), (c) => c.charCodeAt(0));
  }
}
// PDF.js normally waits for an acknowledgement from the worker. A page
// about to freeze cannot rely on another event-loop turn for that reply.
const ports = new Set<Worker>();
function terminate(port: Worker) {
  if (!ports.delete(port)) return;
  port.onerror = null;
  port.terminate();
  if (GlobalWorkerOptions.workerPort === port)
    GlobalWorkerOptions.workerPort = null;
}
export function shutdownPDF() {
  cache = undefined;
  for (const port of ports) terminate(port);
}
function read(data: Uint8Array, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = (GlobalWorkerOptions.workerPort = new Worker(
    scriptURL(PDFWORK),
  ));
  ports.add(worker);
  let task: ReturnType<typeof getDocument>;
  try {
    task = getDocument({
      data,
      useWorkerFetch: false,
      BinaryDataFactory: LocalFiles,
      useWasm: false,
      stopAtErrors: true,
      enableXfa: false,
      maxImageSize: 60e6,
    });
  } catch (e) {
    terminate(worker);
    throw e;
  }
  const stopped = Promise.withResolvers<never>();
  void stopped.promise.catch(() => {});
  const wait = <T>(op: Promise<T>) => Promise.race([op, stopped.promise]);
  let closing: Promise<void> | undefined;
  const close = () => {
    if (!closing) {
      signal.removeEventListener("abort", close);
      stopped.reject(signal.reason ?? Error("PDF Worker 已停止"));
      let timer: number;
      const timeout = new Promise<void>((ok) => {
        timer = window.setTimeout(ok, 350);
      });
      closing = Promise.race([task.destroy().catch(() => {}), timeout]).finally(
        () => {
          clearTimeout(timer);
          terminate(worker);
        },
      );
    }
    return closing;
  };
  worker.onerror = close;
  signal.addEventListener("abort", close, { once: true });
  return { promise: wait(task.promise), close, wait };
}
export async function verify(blob: Blob, refs: number[], signal: AbortSignal) {
  const t = read(new Uint8Array(await blob.arrayBuffer()), signal);

  try {
    const doc = await t.promise;
    if (doc.numPages !== refs.length) throw Error("页数不一致");
    for (let i = 0; i < refs.length; i++) {
      signal.throwIfAborted();
      const page = await t.wait(doc.getPage(i + 1));
      if (page.ref?.num !== refs[i] || !page.view.every(Number.isFinite))
        throw Error("页引用或尺寸不一致 " + (i + 1));
      page.cleanup();
    }
  } finally {
    await t.close();
  }
}
let cache:
  | {
      file: File;
      doc: PDFDocumentProxy;
      handle: ReturnType<typeof read>;
      signal: AbortSignal;
    }
  | undefined;
export async function release() {
  const last = cache;
  cache = undefined;
  if (last) await last.handle.close();
}
export async function preview(
  file: File,
  index: number,
  angle: number,
  max: number,
  signal: AbortSignal,
  scope: AbortSignal,
) {
  if (cache?.file !== file || cache.signal !== scope) {
    await release();
    const data = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    const t = read(data, scope);
    try {
      const doc = await t.promise;
      scope.throwIfAborted();
      signal.throwIfAborted();
      cache = { file, doc, handle: t, signal: scope };
    } catch (error) {
      await t.close();
      throw error;
    }
  }
  signal.throwIfAborted();
  const page = await cache.handle.wait(cache.doc.getPage(index + 1));
  signal.throwIfAborted();
  const v = page.getViewport({
    scale: 1,
    rotation: (angle + page.rotate) % 360,
  });
  const viewport = v.clone({ scale: max / Math.max(v.width, v.height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  try {
    const rendering = page.render({ canvas, viewport });
    const cancel = () => rendering.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await cache.handle.wait(rendering.promise);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    signal.throwIfAborted();
    return await new Promise<Blob>((ok, fail) =>
      canvas.toBlob((b) => (b ? ok(b) : fail(Error("预览失败")))),
    );
  } finally {
    page.cleanup();
    canvas.width = canvas.height = 1;
  }
}
