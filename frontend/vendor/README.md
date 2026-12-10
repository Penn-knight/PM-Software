# Locally served frontend libraries

## Document sharing

- The QRCode byte encoder from qrcode-terminal 0.12.0 generates share codes locally.
  The browser module wraps the original vendor/QRCode sources. See QRCode-LICENSE.txt.

## Document text diagrams

- Mermaid 12.3.0 renders Mermaid diagram source in a sandboxed frame.
  Source: https://registry.npmjs.org/mermaid/-/mermaid-12.3.0.tgz
  Distribution: `dist/mermaid.min.js`. License: Mermaid-LICENSE.txt (MIT).

## Document equations

- Temml 0.14.0 renders TeX into native MathML when a document contains formulas.
  Source: https://registry.npmjs.org/temml/-/temml-0.14.0.tgz
  Distribution: `dist/temml.min.js`. License: Temml-LICENSE.txt (MIT).

## Case module initials

- pinyin-pro 3.29.5 (MIT): https://pinyin-pro.cn/use/pinyin.html
  Source: https://registry.npmjs.org/pinyin-pro/-/pinyin-pro-3.29.5.tgz
  License: PinyinPro-LICENSE.txt
  `pinyin-pro.js` wraps the original `dist/index.js` UMD build in an isolated
  CommonJS scope and exports `pinyin` as ESM. It runs locally without a CDN.

## Dashboard dependency

- GridStack 10.1.2 (JavaScript and CSS), served locally to avoid blocking startup on a third-party CDN.
  Source: https://registry.npmjs.org/gridstack/-/gridstack-10.1.2.tgz
  License: GridStack-LICENSE.txt

- SheetJS CE 0.20.3: https://docs.sheetjs.com/docs/getting-started/installation/standalone/
  Download: https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js
  License: SheetJS-LICENSE.txt
- Mammoth 1.11.0: https://github.com/mwilliamson/mammoth.js
  Download: https://unpkg.com/mammoth@1.11.0/mammoth.browser.js
  License: Mammoth-LICENSE.txt
- docx 9.6.1 (MIT), locally loaded for Word export with images, lists and comments.
  Distribution: `dist/index.iife.js` from https://registry.npmjs.org/docx/-/docx-9.6.1.tgz
  License: docx-LICENSE.txt
- xlsx-calc 0.9.2 (MIT), for local workbook formula recalculation.
  Source: https://registry.npmjs.org/xlsx-calc/-/xlsx-calc-0.9.2.tgz
  The browser bundle is wrapped to expose only XLSX_CALC. License: xlsx-calc-LICENSE.txt

All libraries are served locally. GridStack is loaded by the application page;
pinyin-pro is imported by the case module name formatter. SheetJS is loaded on
demand for spreadsheet import or document preview, and Mammoth for DOCX preview.
Files are not sent to third-party preview services.
