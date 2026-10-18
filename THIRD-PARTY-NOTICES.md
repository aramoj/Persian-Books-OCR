# Third-party components

The application copyright reservation does not replace third-party licenses.
The Windows installer includes a `licenses` directory containing the bundled
Node.js license, installed npm package license/notice files and an inventory
of the exact versions. Original notices are also preserved in `node_modules`.

- **Node.js:** MIT and additional bundled component licenses. The exact Node
  version and complete upstream license are included by the installer build.
- **Tesseract.js / Tesseract.js-core / Tesseract / Leptonica:** upstream licenses
  are included with their packages. OCR language models `fas` and `eng` come
  from [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast), Apache-2.0.
  Their SHA-256 checksums are verified by `scripts/setup-ocr.js`.
- **Sharp:** Apache-2.0. Its native Windows build contains dynamically loaded
  libvips and supporting libraries, including LGPL-covered components. Exact
  versions and upstream notices are preserved. Build recipes and license texts
  are bundled, with equivalent corresponding-source access from the upstream
  servers; see
  `licenses/native-source/README.txt` in the installed application.
  Users may replace the DLLs under `node_modules/@img/sharp-win32-x64/lib` with
  compatible modified builds. No application restriction prohibits this.
- **ExcelJS, Express, Multer and remaining npm dependencies:** see the generated
  `licenses/npm-inventory.json` and per-package original notices.
- **Application icons and workbook layout:** supplied by the project owner,
  who confirmed redistribution permission. The release template contains only
  the blank INVOICE layout, not example books or other sample worksheets.

The installer compiler is Inno Setup (not a runtime dependency). Use of the
compiler must comply with its terms, including commercial licensing where
applicable. Building or signing does not change component licensing.
