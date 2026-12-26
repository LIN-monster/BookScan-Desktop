export const id = () => crypto.randomUUID();
export type Source = {
  sourceId: string;
  importIndex: number;
  displayName: string;
  file: File;
  mediaType: string;
  byteLength: number;
  count: number;
  width: number;
  height: number;
  error?: string;
};
export type Rect = { x: number; y: number; width: number; height: number };
export type Page = {
  pageId: string;
  sourceId: string;
  sourcePageIndex: number;
  rotation: number;
  side: "single" | "left" | "right";
  readingDirection: string;
  cropRect: Rect;
  splitLine: number;
  logicalIndex: number;
  isExcluded: boolean;
};
export const full = { x: 0, y: 0, width: 1, height: 1 };
export function bounds(p: Page) {
  const { x, y, width: w, height: h } = p.cropRect,
    s = p.splitLine;
  if (
    !(
      x >= 0 &&
      y >= 0 &&
      w > 0 &&
      h > 0 &&
      x + w <= 1.00000001 &&
      y + h <= 1.00000001 &&
      (p.side === "single" || (s > x && s < x + w))
    )
  )
    throw Error("裁框越界或分割线不在框内");
  return {
    x: p.side === "right" ? s : x,
    y,
    width: p.side === "left" ? s - x : p.side === "right" ? x + w - s : w,
    height: h,
  };
}
export function make(
  src: Source,
  double = false,
  dir = "LTR",
  split = 0.5,
  rect = full,
): Page[] {
  const pages: Page[] = [];
  for (let i = 0; i < src.count; i++) {
    const sides: Page["side"][] =
      double && src.mediaType !== "pdf" ? ["left", "right"] : ["single"];
    for (const side of dir === "RTL" ? sides.reverse() : sides) {
      const p = {
        pageId: id(),
        sourceId: src.sourceId,
        sourcePageIndex: i,
        side,
        readingDirection: dir,
        cropRect: rect,
        splitLine: split,
        rotation: 0,
        logicalIndex: 0,
        isExcluded: false,
      };
      bounds(p);
      pages.push(p);
    }
  }
  return pages;
}
export class Book {
  sources = new Map<string, Source>();
  pages: Page[] = [];
  history: Page[][] = [];
  get active() {
    return this.pages.filter((p) => !p.isExcluded);
  }
  commit(next: Page[], save = true) {
    let i = 0;
    const checked = next.map((p) => {
      const s = this.sources.get(p.sourceId);
      if (!s || p.sourcePageIndex < 0 || p.sourcePageIndex >= s.count)
        throw Error("来源页无效");
      bounds(p);
      return { ...p, logicalIndex: p.isExcluded ? -1 : i++ };
    });
    if (save) {
      this.history.push(this.pages);
      if (this.history.length > 35) this.history.shift();
    }
    this.pages = checked;
  }
  append(s: Source[], double: boolean, dir: string) {
    for (const a of s) this.sources.set(a.sourceId, a);
    this.history = [];
    this.commit(
      [...this.pages, ...s.flatMap((a) => make(a, double, dir))],
      false,
    );
  }
  undo() {
    const last = this.history.pop();
    if (last) this.commit(last, false);
  }
  sort(natural: boolean) {
    const coll = new Intl.Collator("zh-CN", {
      numeric: true,
      sensitivity: "base",
    });
    this.commit(
      [...this.pages].sort((a, b) => {
        const x = this.sources.get(a.sourceId)!,
          y = this.sources.get(b.sourceId)!;
        return (
          (natural ? coll.compare(x.displayName, y.displayName) : 0) ||
          x.importIndex - y.importIndex ||
          a.sourcePageIndex - b.sourcePageIndex ||
          (a.side === b.side
            ? 0
            : (a.side === "left") === (a.readingDirection === "LTR")
              ? -1
              : 1)
        );
      }),
    );
  }
  edit(ids: Set<string>, del = false) {
    this.commit(
      this.pages.map((p) =>
        ids.has(p.pageId)
          ? del
            ? { ...p, isExcluded: true }
            : { ...p, rotation: (p.rotation + 90) % 360 }
          : p,
      ),
    );
  }
  move(p: Page, to: number) {
    const target = this.active[to];
    if (!target || p === target) return;
    const a = this.pages.filter((x) => x !== p);
    a.splice(this.pages.indexOf(target), 0, p);
    this.commit(a);
  }
  layout(
    ids: Set<string>,
    double: boolean,
    dir: string,
    line: number,
    r: Rect,
  ) {
    const seen = new Set<string>();
    this.commit(
      this.pages.flatMap((p) => {
        const s = this.sources.get(p.sourceId)!;
        if (!ids.has(p.sourceId) || s.mediaType === "pdf") return [p];
        if (seen.has(p.sourceId)) return [];
        seen.add(p.sourceId);
        return make(s, double, dir, line, r).map((q) => ({
          ...q,
          rotation: p.rotation,
        }));
      }),
    );
  }
}
export function positive(x: string) {
  const n = Number(x);
  if (!Number.isSafeInteger(n) || n <= 0) throw Error("请输入正整数");
  return n;
}
export function plan(n: number, mode: string, v: string) {
  if (mode === "manual") {
    let last = 0;
    const ends = v.split(/[,，]/).map((s) => {
      const range = s.trim().split("-").map(positive);
      if (range.length !== 2 || range[0] !== last + 1 || range[1] < range[0])
        throw Error("范围须从 1 连续到末页，如 1-3,4-8");
      return (last = range[1]);
    });
    if (last !== n) throw Error("范围须覆盖全部逻辑页");
    return ends;
  }
  const step = mode === "pages" ? positive(v) : n;
  return Array.from({ length: Math.ceil(n / step) }, (_, i) =>
    Math.min(n, (i + 1) * step),
  );
}
export const safeName = (s: string) =>
  Array.from(s.replace(/[^\p{L}\p{N}_-]+/gu, "_"))
    .slice(0, 42)
    .join("") || "Book";
