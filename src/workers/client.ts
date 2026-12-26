import { scriptURL } from "./script";
import type { Source, Page } from "../core";
import type { Job } from "./task";
type Command =
  | { kind: "preview"; file: File; page: Page; max: number }
  | { kind: "inspect"; source: Source }
  | { kind: "volume"; job: Job };
declare const TASK: string;

export function queue(signal: AbortSignal) {
  signal.throwIfAborted();
  const w = new Worker(scriptURL(TASK));
  let closed = false;
  let canvas: HTMLCanvasElement | undefined;
  let reject: (e: unknown) => void;
  const stop = () => {
    if (closed) return;
    closed = true;
    if (canvas) canvas.width = canvas.height = 1;
    w.onmessage = null;
    w.onerror = null;
    w.terminate();
    reject?.(new DOMException("已取消", "AbortError"));
  };
  signal.addEventListener("abort", stop, { once: true });
  return {
    close() {
      signal.removeEventListener("abort", stop);
      stop();
    },
    run<T>(m: Command, progress?: (n: number) => void): Promise<T> {
      signal.throwIfAborted();
      return new Promise((ok, fail) => {
        reject = fail;
        w.onerror = (e) =>
          fail(Error(e.message || "Worker 失败，请减少每卷页数"));
        w.onmessage = ({ data }) => {
          if (data.encode) {
            const c = (canvas = document.createElement("canvas"));
            c.width = data.encode.width;
            c.height = data.encode.height;
            c.getContext("2d")!.drawImage(data.encode, 0, 0);
            data.encode.close();
            c.toBlob(
              (b) => {
                c.width = c.height = 1;
                canvas = undefined;
                if (closed) return;
                if (!b || b.type !== "image/jpeg")
                  return fail(Error("JPEG 编码失败"));
                b.arrayBuffer()
                  .then(
                    (buffer) => !closed && w.postMessage({ buffer }, [buffer]),
                  )
                  .catch(fail);
              },
              "image/jpeg",
              data.quality,
            );
          } else if (data.request) {
            const file =
              m.kind === "preview"
                ? m.file
                : m.kind === "inspect"
                  ? m.source.file
                  : m.job.sources.find((s) => s.sourceId === data.request)!
                      .file;
            if (data.bitmap) {
              createImageBitmap(file.slice(0, file.size, data.mime), {
                imageOrientation: "from-image",
              })
                .then((image) => {
                  if (closed) image.close();
                  else w.postMessage({ image }, [image]);
                })
                .catch(() => !closed && w.postMessage({ image: "failed" }));
              return;
            }
            file
              .arrayBuffer()
              .then((buffer) => {
                if (!closed) w.postMessage({ buffer }, [buffer]);
              })
              .catch(fail);
          } else if (data.progress) progress?.(data.progress);
          else if (data.error) fail(Error(data.error));
          else if (m.kind === "inspect")
            ok({ ...data.result, file: m.source.file });
          else if (m.kind === "preview")
            ok(new Blob([data.result], { type: "image/jpeg" }) as T);
          else ok(data.result);
        };
        const strip = (s: Source) => ({ ...s, file: null });
        const mainDecode =
          /AppleWebKit/.test(navigator.userAgent) &&
          !/Chrome/.test(navigator.userAgent);
        w.postMessage(
          m.kind === "preview"
            ? { ...m, mainDecode, file: null }
            : m.kind === "inspect"
              ? { ...m, mainDecode, source: strip(m.source) }
              : {
                  ...m,
                  mainDecode,
                  job: { ...m.job, sources: m.job.sources.map(strip) },
                },
        );
      });
    },
  };
}
