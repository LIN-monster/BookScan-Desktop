# BookScan Desktop 0.1.2

[中文](#中文) · [English](#english) · [Build / 构建](#build--构建) · [Licenses / 许可证](#licenses--许可证)

## 中文

BookScan Desktop 是一个离线桌面网页工具。把照片和静态 PDF 放在同一份任务里，可以拆分对开照片、调整裁框、旋转、排序，再按需分卷下载。界面为中文。

1. 下载 [BookScan-Desktop.html](dist/BookScan-Desktop.html) 的原始文件，并一并下载 [NOTICE.txt](dist/NOTICE.txt) 保留第三方版权及许可声明。在桌面 Chrome 中打开 HTML 即可，无需服务器或账号。再分发时请随附 NOTICE.txt。
2. 导入 JPEG、PNG、受支持的 HEIC/HEIF 或静态 PDF。对开照片请核对书脊、阅读方向及页序。已有 PDF 整页复制，不新增 OCR。
3. 选择照片质量和分卷方式。生成后逐卷点击下载，等浏览器完成并检查文件，再确认保存。确认按钮仅更新任务状态。

**隐私**　运行时无需联网、外部 CDN 或遥测。程序在浏览器内处理文件，不主动上传或持久保存任务。清空、刷新或关闭会丢弃未下载的结果。原件和已下载文件保留。浏览器及操作系统可能产生缓存、临时文件或交换数据。复制的 PDF 可能带有原始元数据，下载清单可能含自填书名。分享前请检查内容。

**兼容性**　已用 macOS 桌面 Chrome 159 对此版本的 HTML 做过本地测试。HEIC 支持依赖浏览器和系统解码能力。加密或含交互内容的 PDF 可能被拒绝。手机、Windows 和 Safari 本体未完成验证。处理大文件时请预留内存及磁盘空间。

## English

BookScan Desktop is an offline browser tool with a Chinese interface. Combine photographs and static PDFs, split photographed spreads, crop, rotate, reorder and download a PDF in one or more volumes.

1. Download the raw [BookScan-Desktop.html](dist/BookScan-Desktop.html) file together with [NOTICE.txt](dist/NOTICE.txt), which contains third-party copyright and license notices. Open the HTML in desktop Chrome; no server or account is required. Include NOTICE.txt when redistributing the HTML.
2. Import JPEG, PNG, supported HEIC/HEIF files or static PDFs. Check the seam and reading order. Existing PDF pages are copied whole. The app adds no OCR.
3. Choose quality and volume settings. Download each volume and check the saved file before confirming. Confirmation only updates task status.

**Privacy**　The app processes files locally without a runtime CDN, telemetry, automatic uploads or persistent task storage. Clearing, reloading or closing discards unsaved results. Originals and downloads remain. Browser or OS caches, temporary files and swap may persist. Copied PDFs may retain metadata. A downloaded manifest may include your chosen title. Review files before sharing.

**Compatibility**　This HTML was tested locally with desktop Chrome 159 on macOS. HEIC support depends on available decoders. Encrypted or interactive PDFs may be rejected. Mobile browsers, Windows and Safari have not been validated. Large jobs require free memory and disk space.

## Build / 构建

在仓库根目录执行以下命令。验证环境为 macOS、Node.js 24.16.0、npm 11.13.0。安装构建依赖时需要访问 npm 或已有缓存。构建包含 TypeScript 类型检查。轻量测试仅用合成记录和发行文件。

Run in the repository root with Node.js 24.16.0 and npm 11.13.0 as tested on macOS. Dependency installation requires npm access or a populated cache. The build includes type checking. Lightweight tests use synthetic records and the packaged HTML.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
shasum -a 256 dist/BookScan-Desktop.html
```

Expected HTML SHA-256 / 成品校验值

```text
35452951d2b341ffe937a0b1e3ec5be368b4ddfcff02ffa817b13c89c6afce95
```

## Licenses / 许可证

自有代码采用 [MIT](LICENSE)。第三方组件保留各自许可证。再分发时请一并附上 [NOTICE.txt](dist/NOTICE.txt)，包含完整许可文本、上游署名及打包修改说明。

Original project code is under [MIT](LICENSE). Third-party components retain their own licenses. Include [NOTICE.txt](dist/NOTICE.txt) with redistributions for license texts, attribution and packaging changes.

| Component / 组件 | License / 许可 |
| --- | --- |
| pdf-lib 1.17.1, @pdf-lib/standard-fonts 1.0.0, @pdf-lib/upng 1.0.1 | MIT |
| pako 1.0.11 | MIT and zlib |
| tslib 1.14.1 | 0BSD |
| PDF.js (pdfjs-dist 6.5.438) | Apache-2.0 |
| Adobe CMaps, PDFium Foxit fonts | Respective BSD-style terms in NOTICE.txt |
| Adobe core font metrics in standard-fonts | Adobe AFM terms in NOTICE.txt |
