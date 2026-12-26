import { Book } from "../core";

// Every operation has a lifetime. Disconnecting a slot also invalidates queued
// work which has not started reading its File yet.
export class Session {
  readonly book = new Book();
  readonly control = new AbortController();
  private previews = new Map<HTMLImageElement, AbortController>();
  preview(img: HTMLImageElement) {
    this.close(img);
    const slot = new AbortController();
    this.previews.set(img, slot);
    return slot.signal;
  }
  attach(img: HTMLImageElement, signal: AbortSignal, blob: Blob) {
    if (
      signal.aborted ||
      !img.isConnected ||
      this.previews.get(img)?.signal !== signal
    )
      return;
    const url = URL.createObjectURL(blob);
    signal.addEventListener(
      "abort",
      () => {
        img.removeAttribute("src");
        URL.revokeObjectURL(url);
      },
      { once: true },
    );
    img.src = url;
  }
  close(img: HTMLImageElement) {
    this.previews.get(img)?.abort();
    this.previews.delete(img);
  }
  stopPreviews() {
    for (const img of this.previews.keys()) this.close(img);
  }
  dispose() {
    if (this.control.signal.aborted) return;
    this.control.abort();
    this.stopPreviews();
    this.book.sources.clear();
    this.book.pages = [];
    this.book.history = [];
  }
}

// Browser downloads have a separate hand-off lifetime. Editing or resetting a
// job must not interrupt a click which the browser is still consuming.
const transfers = new Map<string, number>();
function releaseDownload(url: string) {
  if (!transfers.has(url)) return;
  clearTimeout(transfers.get(url));
  URL.revokeObjectURL(url);
  transfers.delete(url);
}
export function downloadURL(blob: Blob) {
  const url = URL.createObjectURL(blob);
  transfers.set(
    url,
    window.setTimeout(() => releaseDownload(url), 10000),
  );
  return url;
}
export function endDownloads() {
  for (const url of transfers.keys()) releaseDownload(url);
}
