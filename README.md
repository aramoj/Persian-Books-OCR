# Persian Books-OCR V0.1.3

A local Windows application for Persian book-image OCR and editable,
right-to-left Excel workbooks. OCR runs on your computer, not a cloud service.
V0.1.3 is an early release: always review OCR before exporting.

## Install the Windows app

Download `Persian-Books-OCR-V0.1.3-Setup-x64.exe` and `SHA256SUMS.txt` from
[GitHub Releases](https://github.com/aramoj/Persian-Books-OCR/releases).
Verify the SHA-256 with `Get-FileHash`, run Setup, then start **Persian Books-OCR**
from the Start menu. Windows 10/11 x64 and a modern browser are required.
The single installer bundles Node.js, dependencies and Persian/English models;
no Node/npm installation, internet connection or administrator account is needed.

The app opens http://127.0.0.1:3001. Use its notification-area icon to reopen
or quit it. Save edits and finish OCR/uploads before quitting or uninstalling.
Uninstalling preserves saved OCR records/images and your chosen Excel files.
See [INSTALL.txt](INSTALL.txt) for data locations and camera requirements.

The installer is **not publisher-signed**. SmartScreen may display an unknown
publisher warning. Verify the official download and checksum; do not disable
Windows security protections. A signing certificate is required for a signed
public build. The source is visible but **not open source**: see [LICENSE](LICENSE)
and [third-party notices](THIRD-PARTY-NOTICES.md).

## Run from source on Windows

Double-click `start.bat`. It copies this app from the network share into
`%LOCALAPPDATA%\PersianBooksInvoices\app`, installs locked dependencies when needed,
downloads missing public OCR models, and starts http://127.0.0.1:3001.
Initial setup needs internet; normal use is offline, with no remote UI assets.
Alternatively use Node 22 x64 and run `npm ci`, `npm run setup:ocr`, then
`npm start` in a local copy. Source startup does not create the installed tray UI.

The app name is Persian Books-OCR. The existing source/runtime folder names and
data locations are retained so previously saved workbooks and images still open.
The new server binds to 127.0.0.1 only. Set `PORT` to choose another port.
Projects and photos persist outside the runtime folder in
`%LOCALAPPDATA%\PersianBooksInvoices\data`. Set `INVOICES_DATA_DIR` before starting
to change that directory. Back it up along with your Excel workbooks. The app
runs with your Windows account's file permissions; do not expose it to the network.

## OCR engine — verified at runtime

The original app had **no OCR engine**. This app uses **Tesseract.js 6**, local
Tesseract LSTM inference, `fas` (Persian) and `eng` (English) `tessdata_fast` models.
Sharp auto-orients, resizes and converts each photo to grayscale. Two OCR passes
use adaptive local thresholding and global thresholding to reduce shadows and
show-through. Missing fields are filled from the second pass; disagreements are
flagged for review. Both original OCR outputs remain available.
The header and `/api/config` show the actual installed OCR version and model
readiness. The setup script verifies expected SHA-256 hashes for existing and
downloaded models, and logs hashes on download.
Models are from https://github.com/tesseract-ocr/tessdata_fast (Apache-2.0).
There are no cloud OCR calls. OCR and label-based field extraction are fallible:
always compare suggestions with the original image, especially dates, ISBN and
printing information. Confidence is an engine estimate, not measured accuracy.
Unrecognized fields remain empty; conflicting grouped-image suggestions never
replace an existing value.

### Troubleshoot OCR not starting

A fresh source checkout does not include `node_modules` or `models` (the
trained data are intentionally ignored by Git). Running `npm start` alone does
not install them. Follow the source setup above: `npm ci`, `npm run setup:ocr`,
then `npm start`, or use `start.bat`. The installer bundles both dependencies
and models; a separate native Tesseract installation is not required.

Check `/api/config`: `engine.ready: false` means one or both local model files
are absent, not that an OCR attempt failed. Readiness checks file existence;
`npm run setup:ocr` also verifies their checksums. A checksum failure must be
resolved before retrying; do not disable verification.

If models are ready, choose **Process OCR queue** after adding images. Uploading
alone does not run OCR. Per-image failures appear in the queue and processing
summary, while **Original OCR** shows recognized text even when no catalog
fields were extracted. The source server prints errors to its console; the
installed tray launcher writes timestamped `*-error.log` and `*-output.log`
files under `%LOCALAPPDATA%\PersianBooksInvoices\logs` (or alongside a custom
`INVOICES_DATA_DIR`). Keep the exact error when diagnosing a failed image.

## Workflow

1. Start with **New workbook**: enter its name and folder address, or use
   **Browse folders** to open the Explorer-style Windows folder selection dialog
   (with an address bar, search and New folder) and
   navigate drives, local folders or UNC/network shares.
   The workbook name identifies its saved OCR data; no project name is required.
   `.xlsx` is appended to a workbook name if omitted.
2. **Open existing workbook** offers a search/path bar, saved workbook matches and
   **Browse workbooks**, which opens the native Windows Explorer-style `.xlsx`
   file selection dialog. These dialogs open on the computer running the local
   server; they require an interactive Windows desktop. Cancellation leaves the
   previous address unchanged; picker failures are shown explicitly. Manual
   address entry remains available. Saved workbooks reopen directly with their images, text
   and edits, even if their Excel file has not been saved yet. Other `.xlsx`
   workbooks are inspected for explicit worksheet/column mapping.
3. Choose multiple JPG/PNG/WebP photos or drag and drop them. Each selection is
   **automatically uploaded and added to the OCR queue**. No second Add step.
   Select up to 20 images, 20 MB and 40 megapixels each. Check grouping **before**
   selecting/dropping photos of the same book; otherwise each image is one record.
   Wait for the upload to finish before selecting another batch. Failed uploads
   are reported explicitly; select those files again to retry.
   Alternatively choose **Use camera**, allow camera access, select the desired
   camera and use **Capture photo**. Each capture is immediately uploaded as a
   separate image/book record (regardless of the file-grouping checkbox). Keep
   capturing without reopening the camera, then **Close camera** to release it
   and process the queue. Photos stay local, use the camera's actual preview
   resolution, and are encoded as high-quality JPEG. Camera permission/device
   failures are shown with a retry option; failed uploads are not counted as
   successful captures. Use a browser with camera support at the local app URL.
4. The **OCR queue** tab badge counts pending/failed images, not book records.
   Choose **Process OCR queue**. Progress and per-image errors are shown.
   Successful images are not reprocessed; failed images remain queued for retry.
5. After OCR, **Book table** shows editable Last name, First name, Title, Publisher,
   Publication year, Pages and Price (Rials), plus **Image** and **Original OCR**
   icon links opening in new tabs/windows. The supplied book and OCR icons replace
   link text; tooltips and accessible labels retain filenames, processing status
   and confidence. Grouped books have one book icon per image.
   No full-size images or raw OCR blocks appear inline. Grouped records link to
   every source image. Review warnings are collapsed; **More fields** opens the
   other preserved fields for editing. Catalog and printing years stay separate.
6. After processing choose **A — Add more files**, **Review book table**, or
   **B — Save & close workbook**. Saving asks for review confirmation.
7. **Save edits** persists data without writing Excel. **Save Excel** creates or
   updates the workbook. **Save & close workbook** returns to the saved workbook
   list; it does not close your browser or control an Excel application window.
   Existing rows can be edited and new photos appended without duplication.
8. The **Find a book** tab (next to **OCR queue**) adds books without photos.
   Its badge counts the current suggestions.
   Type a title, author or ISBN in Persian or English; suggestions appear after a
   short pause, or press **Search**. Choose **Any field**, **Title**, **Author** or
   **ISBN** to narrow the search (ISBNs are detected automatically). The local
   server queries Open Library, Google Books and ketab.ir in parallel and reports
   each source's result count or error. Choose **Add to Book table** or
   **Add to Transliteration** on a result to append it as a new record. You stay
   on the search tab to add more books; **Open Book table** /
   **Open Transliteration** next to the ✓ jumps to the new row.
   ketab.ir picks are enriched from the book's ketab.ir page with author,
   contributors, ISBN, place and price. Persian values fill the Persian fields and are
   transliterated with the ALA-LC rules. Romanized catalog values fill the
   English fields, and also the Persian columns when added to the book table.
   Gregorian years are recorded in Notes, never as Solar Hijri years. Book
   searches need internet access. Set `GOOGLE_BOOKS_API_KEY` to avoid Google
   Books rate limits (HTTP 429).

Photo additions and OCR results persist immediately. Manual edits must be saved;
navigation inside the app saves them and browser closing warns about unsaved edits.
An interrupted OCR job can be restarted; only unfinished images are retried.
Possible duplicate books are warned about, never silently discarded.

## Existing Excel workbooks and explicit mapping

### New workbook template

New exports use the bundled copy of your `WorkBook template.xlsx`:
the **INVOICE** sheet, original 18 Persian/English headers on row 2, column widths,
header formatting, body styling, frozen top two rows and **right-to-left worksheet
view**. Example book rows are cleared. As approved, the ISBN and SHIPPING LIST
helper sheets are excluded because their source formulas contain broken `#REF!`
references. The original template file is not modified.

The columns are: number, surname, given name, title, contributors, publication
place, publisher, printing year, edition, pages, book size, binding, volume,
ISBN/ISSN, set ISBN, library barcode, price in Rials and notes. Unknown values
remain blank. No library barcode, physical dimensions or binding is guessed.
The printing-year column uses the actual printing year if known, otherwise the
catalog publication year. A different original publication year and any subject
are retained in Notes. ISBNs and barcodes are text; valid whole page counts,
years and Rial prices are numeric. Rial prices use a thousands-separator format.

Names are split from explicit `سرشناسه: surname، given name` catalog headings,
including compound surnames/given names. Names without an explicit boundary are
not split heuristically: enter the two parts manually. Original full-author text
remains in More fields; an unsplit name is included in template Notes rather than
silently discarded. Existing local records acquire the new fields on load,
without rewriting saved data until an explicit save.

OCR recognizes page counts and explicit Rial/Toman price text when legible.
**Price (Rials)** is the export amount: a price explicitly marked in Tomans is
multiplied by 10; an unmarked entered amount is treated as Rials. Original printed
price text remains available. Entering an amount followed by `تومان` in the
Price (Rials) field also converts it on Save edits/Save Excel and stores only the
Rial amount, so repeated saves do not multiply it again. Changing the printed
price in More fields updates the Rial amount unless it was explicitly overridden
in the same edit. Unreadable prices/pages stay blank; page-count disagreements between OCR passes
also leave the page count blank with an explicit warning rather than selecting a
possibly incorrect value. Other OCR disagreements remain flagged and need review.
Invalid currency strings block new template saves.

Existing workbooks keep their layouts and mappings, including old app-generated
workbooks. Fields not mapped there remain in local OCR data. To get the new layout,
create a new workbook; the app does not replace existing sheets or add columns
without mapping. Template-format workbooks are detected at header row 2 when
imported, and their Persian column headers are mapped automatically for review.

Use **Open existing workbook**, browse or enter its full path and, if needed, set
the header row under **Import options for other workbooks**. Open it to inspect it,
choose a visible worksheet and map fields to distinct columns. Title is required.
Exact app-generated header names are preselected, but you must review and confirm
the mapping. Unmapped columns and other worksheets are not intentionally modified.
Unmapped fields remain in the saved OCR data and are labeled as not mapped.
Mapped formula or merged cells are rejected.

**Only plain value-only `.xlsx` workbooks are supported.** Macro-enabled files,
charts, pivots, drawings, external links and other advanced Excel features are
outside scope: ExcelJS round-tripping does not guarantee their preservation.
Keep an original copy. Workbooks must be under 50 MB.

Before updating an existing workbook the app creates a uniquely named `.bak` file
beside it, writes through a temporary file and checks for external changes.
Keep Excel closed while saving. Permission/lock errors are reported and the
project remains available for retry. New workbooks cannot overwrite an existing
file. ISBNs and other fields are written as text, not formulas.
Avoid simultaneous external edits while a save is in progress.

If an attached workbook was edited externally, saving is blocked to avoid data
loss. Import a renamed copy through the mapping screen; the original saved
project and its image references remain intact. Excel records imported without
a saved project have no photo attachments. Do not delete the local project data
if you want to retain source images and OCR text.

## Validation

Run `npm test` in a source checkout for extraction, project persistence,
workbook mapping, append/edit, conflict detection and HTTP workflow checks.
Run `node --test test\ocr.test.js` for focused OCR readiness, local-worker
configuration, two-pass preprocessing and worker-cleanup checks. These tests
stub inference and do not download models or measure recognition accuracy.

Run `npm run verify:sample -- "full path to Book 1.jpg"` to check the actual local
OCR against the supplied sample's title, full author, first/last names, place,
publisher, publication year, printing year and ISBN. Those nine fields were verified successfully;
the engine confidence was 60%, and page count and price still needed manual
review. This is a single-image check, not a general accuracy claim.

## Build a single Windows installer

Install the official Inno Setup 7 compiler (complying with its licensing terms).
From a Windows source checkout, run:

```powershell
npm ci
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\build-installer.ps1 -Compiler "C:\path\to\ISCC.exe"
```

The builder uses a fresh payload under `%LOCALAPPDATA%\PersianBooksOCR-build`,
downloads the pinned official Node 22.23.3 x64 runtime, verifies its checksum and
executable signature, installs locked production dependencies, verifies both
OCR model checksums, sanitizes the template and collects third-party notices.
The resulting single Setup EXE and SHA-256 file are in `dist`.
Pass a new `-BuildRoot` on subsequent builds; existing payloads are deliberately
not reused. Only the explicit application allowlist is packaged. User data,
sample invoices, workbooks, source-control metadata and legacy clone utilities
are excluded. The repository does not include generated dependencies or models.

Release checks: `npm test`, clean install into a separate folder, launch using
the bundled Node without relying on system Node/npm, verify offline OCR and
template export, native selection dialogs, camera permission/capture and
uninstall preserving data. Physical camera quality and additional Windows
machines still need user acceptance testing; simulated camera tests are not a
claim of physical-camera compatibility. No multi-user/network hosting is supported.
