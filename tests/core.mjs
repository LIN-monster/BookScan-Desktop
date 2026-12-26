import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Book, make, bounds, plan } from "../src/core/index.ts";

const image = { sourceId: "sample", mediaType: "jpeg", count: 1 };
test("right-to-left spread, exact seam and invalid crops", () => {
  const pages = make(image, true, "RTL", 0.375);
  assert.deepEqual(pages.map(p => p.side), ["right", "left"]);
  assert.equal(bounds(pages[0]).x, bounds(pages[1]).width);
  assert.equal(bounds(pages[0]).width, 0.625);
  assert.throws(() => make(image, true, "LTR", 1));
});
test("mixed inputs, move and undo without splitting PDF pages", () => {
  const book = new Book();
  book.append([image, { sourceId: "doc", mediaType: "pdf", count: 2 }], true, "LTR");
  assert.equal(book.active.length, 4);
  book.move(book.active[3], 0);
  assert.equal(book.active[0].sourcePageIndex, 1);
  book.undo();
  assert.deepEqual(book.active.map(p => p.side), ["left","right","single","single"]);
  assert.deepEqual(book.active.map(p => p.logicalIndex), [0,1,2,3]);
});
test("volume boundaries cover every page exactly once", () => {
  assert.deepEqual(plan(7, "pages", "3"), [3,6,7]);
  assert.deepEqual(plan(7, "manual", "1-3,4-7"), [3,7]);
  assert.throws(() => plan(7, "manual", "1-3,5-7"));
});
test("release digest and offline content security policy", () => {
  const html = readFileSync(new URL("../dist/BookScan-Desktop.html", import.meta.url));
  assert.equal(createHash("sha256").update(html).digest("hex"),
    "35452951d2b341ffe937a0b1e3ec5be368b4ddfcff02ffa817b13c89c6afce95");
  assert.ok(html.includes("connect-src 'none'"));
});
