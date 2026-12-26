import { build } from "esbuild";
import {
  readFileSync as read,
  readdirSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { createHash } from "node:crypto";
const str = (f) => read(f, "utf8"),
  base = "node_modules/pdfjs-dist/";
const assets = {};
for (const dir of ["cmaps", "standard_fonts"])
  for (const file of readdirSync(base + dir))
    if (/\.(bcmap|pfb)$/.test(file))
      assets[file] = read(base + dir + "/" + file).toString("base64");
const licenses = [
  "LICENSE",
  ...[
    "pdf-lib/LICENSE.md",
    "@pdf-lib/standard-fonts/LICENSE.md",
    "@pdf-lib/upng/LICENSE",
    "tslib/LICENSE.txt",
    "pako/LICENSE",
    "pdfjs-dist/LICENSE",
    "pdfjs-dist/cmaps/LICENSE",
    "pdfjs-dist/standard_fonts/LICENSE_FOXIT",
  ].map((x) => "node_modules/" + x),
];
const notices =
  "PDF.js (Mozilla contributors), bundled and minified. PDF.js, pdf-lib and dependencies as listed below.\n" +
  licenses.map((f) => f + "\n" + str(f)).join("\n\n") +
  "\npako zlib\n" +
  str("node_modules/pako/lib/zlib/inflate.js").split("var utils")[0];
async function bundle(file, define = {}) {
  return (
    await build({
      entryPoints: [file],
      bundle: true,
      format: "iife",
      target: "es2023",
      logOverride: { "empty-import-meta": "silent" },
      minify: true,
      write: false,
      define,
      legalComments: "inline",
    })
  ).outputFiles[0].text;
}
const code = (
  await bundle("src/ui/app.ts", {
    TASK: JSON.stringify(await bundle("src/workers/task.ts")),
    PDFWORK: JSON.stringify(await bundle(base + "build/pdf.worker.min.mjs")),
    ASSETS: JSON.stringify(assets),
  })
).replace(/<\/script/gi, "<\\/script");
const hash = createHash("sha256").update(code).digest("base64");
mkdirSync("dist", { recursive: true });

writeFileSync(
  "dist/BookScan-Desktop.html",
  str("src/ui/index.html")
    .replace("@HASH", hash)
    .replace("@CSS", () => str("src/ui/style.css"))
    .replace("@NOTICE", () =>
      notices.replaceAll("&", "&amp;").replaceAll("<", "&lt;"),
    )
    .replace("@APP", () => code),
);

// Supplemental attributions accompany the unchanged, hash-pinned HTML.
const supplement = [
  "Adobe core font metrics. The standard-fonts package converts the AFM data to compressed JSON. Original notices remain in each record. No font metrics were changed by BookScan.",
  "License source: https://github.com/matplotlib/matplotlib/blob/v3.10.0/lib/matplotlib/mpl-data/fonts/pdfcorefonts/readme.txt",
  "Font Metrics for the 14 PDF Core Fonts\n======================================\n\nThis directory contains font metrics for the 14 PDF Core Fonts,\ndownloaded from Adobe. The title and this paragraph were added by\nMatplotlib developers. The download URL was\n<http://partners.adobe.com/public/developer/font/index.html>.\n\nThis file and the 14 PostScript(R) AFM files it accompanies may be used, copied, \nand distributed for any purpose and without charge, with or without modification, \nprovided that all copyright notices are retained; that the AFM files are not \ndistributed without this file; that all modifications to this file or any of \nthe AFM files are prominently noted in the modified file(s); and that this \nparagraph is not modified. Adobe Systems has no responsibility or obligation \nto support the use of the AFM files.\n",
  "Redistribution notes for the desktop bundle",
  "PDF.js 6.5.438 main and worker modules were bundled and minified for local use.",
  str(base + "build/pdf.mjs").split("*/")[0] + "*/",
  "The PDF.js CMaps and Foxit font programs are packaged as Base64 data.",
  "pako and its zlib port were bundled and minified for the browser.",
  "Upstream afm attribution acknowledged by @pdf-lib/standard-fonts:",
  str("node_modules/@pdf-lib/standard-fonts/LICENSE.md").replace(
    "Copyright (c) 2018 Andrew Dillon", "Copyright 2015–2018 Christopher Brown."
  ),
].join("\n\n");
writeFileSync("dist/NOTICE.txt", notices + "\n\n" + supplement);
