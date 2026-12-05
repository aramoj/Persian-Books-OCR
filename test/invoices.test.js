'use strict';

const { test, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const sharp = require('sharp');
const { randomUUID } = require('node:crypto');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'persian-invoices-test-'));
process.env.INVOICES_DATA_DIR = path.join(root, 'data');
const schema = require('../src/invoices/schema');
const excel = require('../src/invoices/workbook');
const store = require('../src/invoices/store');
const app = require('../server');
const nativePicker = require('../src/invoices/nativePicker');
const childProcess = require('node:child_process');
let server;

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  fs.rmSync(root, { recursive: true });
});

function newProject(filename) {
  return {
    id: randomUUID(), name: 'Test', workbookPath: path.join(root, filename), workbookHash: null,
    records: [], images: [], mapping: {}, headerRow: 1, sheetName: 'Books',
  };
}

test('public template sanitization removes examples, helper sheets and personal metadata', async () => {
  const file = path.join(root, 'release-template.xlsx');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Private example author';
  const invoice = workbook.addWorksheet('INVOICE', { views: [{ rightToLeft: true }] });
  invoice.getCell('D2').value = 'Title';
  invoice.getCell('D2').font = { bold: true };
  invoice.getColumn('D').width = 30;
  invoice.getCell('D3').value = 'Private example book';
  invoice.getCell('D3').note = 'Private note';
  workbook.addWorksheet('SHIPPING LIST').getCell('A1').value = 'Private shipment';
  await workbook.xlsx.writeFile(file);
  await require('../scripts/prepare-release').cleanTemplate(file);
  const sanitized = new ExcelJS.Workbook();
  await sanitized.xlsx.readFile(file);
  assert.equal(sanitized.creator, 'Persian Books-OCR');
  assert.deepEqual(sanitized.worksheets.map(sheet => sheet.name), ['INVOICE']);
  const sheet = sanitized.getWorksheet('INVOICE');
  assert.equal(sheet.getCell('D3').value, null);
  assert.equal(sheet.getCell('D3').note, undefined);
  assert.equal(sheet.getCell('D2').value, 'Title');
  assert.equal(sheet.getCell('D2').font.bold, true);
  assert.equal(sheet.getColumn('D').width, 30);
  assert.equal(sheet.views[0].rightToLeft, true);
});

test('normalizes Persian / Arabic digits and control characters without stripping ZWNJ', () => {
  assert.equal(schema.normalized('\u200f۱۲٣ كارت ي\u200cها'), '123 کارت ی\u200cها');
});

test('ISBN-13 and ISBN-10 checksums accept correct values and reject incorrect values', () => {
  assert.equal(schema.validIsbn('۹۷۸-۹۶۴-۱۹۱-۰۱۹-۰'), true);
  assert.equal(schema.validIsbn('978-964-191-019-1'), false);
  assert.equal(schema.validIsbn('0-306-40615-2'), true);
  assert.equal(schema.validIsbn('garbage'), false);
});

test('extracts Persian catalog fields and keeps catalog and printing years separate', () => {
  const fields = schema.extractFields([
    '\u200fسرشناسه: شریفیان، روح‌انگیز',
    'عنوان و نام پدیدآور: کارت پستال / روح‌انگیز شریفیان.',
    'مشخصات نشر: تهران: مروارید، ۱۳۸۷.',
    'مشخصات ظاهری: ۲۶۵ ص.',
    'موضوع: داستان‌های فارسی',
    'چاپ چهارم زمستان ۱۳۸۸',
    'چاپ پنجم تابستان ۱۳۹۰',
    'چاپ. صحافی. لیتوگرافی: طیف‌نگار',
    'شابک: 978-964-191-019-0',
    '۴۹۰۰۰ ریال',
  ].join('\n'));
  assert.equal(fields.title, 'کارت پستال');
  assert.equal(fields.author, 'روح‌انگیز شریفیان');
  assert.equal(fields.place, 'تهران');
  assert.equal(fields.publisher, 'مروارید');
  assert.equal(fields.publicationYear, '1387');
  assert.equal(fields.printingYear, '1390');
  assert.equal(fields.edition, 'چاپ پنجم تابستان 1390');
  assert.equal(fields.isbn, '978-964-191-019-0');
  assert.equal(fields.pages, '265');
  assert.equal(fields.price, '49000 ریال');
});

test('handles OCR separators, no hallucinated missing fields', () => {
  const fields = schema.extractFields('عنوان و نام پدیدآور: کارت پستال | روح‌انگیز شریفیان. ۱\nمشخصات نشر: تهران: مروارید. ۱۳۸۷.');
  assert.equal(fields.title, 'کارت پستال');
  assert.equal(fields.author, 'روح‌انگیز شریفیان');
  assert.equal(fields.publicationYear, '1387');
  assert.equal(fields.isbn, '');
  assert.equal(fields.pages, '');
  assert.equal(schema.extractFields('دفتر: 0466264836').isbn, '');
});

test('tolerates rotated-photo OCR label noise: missing colons, pipes, bidi-moved years', () => {
  const fields = schema.extractFields([
    '۱ ۰۱۳۷۸ - ۱ \u200fسرشناسه زرین‌کوب: عبدالحسین؛\u200e',
    'لصه‌ها/ نوبسنده  : \u200fعنران او نام پدیدآور\u200e',
    '۳ \u200fنام پدیدآور : خلاصه‌ها / نویسنده عبدالحسین زرین‌کوب! به اهتمام محمدرضا روزبهانی\u200e',
    '\u200e.۱۴۰۵ \u200fمشخصات نشر | تهران: افراز\u200e',
    '۱۴ \u200fموضوع : _ داستان‌های فارسی -- قرن\u200e',
  ].join('\n'));
  assert.equal(fields.title, 'خلاصه‌ها');
  assert.equal(fields.author, 'عبدالحسین زرین‌کوب');
  assert.equal(fields.lastName, 'زرین‌کوب');
  assert.equal(fields.firstName, 'عبدالحسین');
  assert.equal(fields.place, 'تهران');
  assert.equal(fields.publisher, 'افراز');
  assert.equal(fields.publicationYear, '1405');
  assert.equal(fields.subject, 'داستان‌های فارسی -- قرن');
  assert.equal(schema.extractFields('سرشناسه زرین‌کوب: عبدالحسین؛ ;').author, 'عبدالحسین زرین‌کوب');
  const noisy = schema.extractFields([
    'سرشناسه + gle), غلامرضاء 1343 -',
    'عنوان و نام پدیدآور | آثار درویش محمد طبسی؛ به کوشش ایرج افشار.',
    'مشخصات نشر *تهران: انتشارات دکتر محمود افشار, 1305.',
  ].join('\n'));
  assert.equal(noisy.lastName, '');
  assert.equal(noisy.firstName, '');
  assert.equal(noisy.title, 'آثار درویش محمد طبسی');
  assert.equal(noisy.place, 'تهران');
  assert.equal(noisy.publisher, 'انتشارات دکتر محمود افشار');
});

test('splits catalog names without guessing compound surnames or given names', () => {
  const fields = schema.extractFields([
    'سرشناسه: مفیدی نصر آبادی، بهزاد',
    'عنوان و نام پدیدآور: یک کتاب / بهزاد مفیدی نصر آبادی.',
  ].join('\n'));
  assert.equal(fields.lastName, 'مفیدی نصر آبادی');
  assert.equal(fields.firstName, 'بهزاد');
  assert.deepEqual(schema.authorNames('محمد رضا احمدی'), { firstName: '', lastName: '' });
  const legacy = schema.completeRecord({
    ...schema.blankRecord(), author: 'روح‌انگیز شریفیان', price: '۴۹٬۰۰۰ ریال',
    rawText: 'سرشناسه: شریفیان، روح‌انگیز',
  });
  assert.equal(legacy.firstName, 'روح‌انگیز');
  assert.equal(legacy.lastName, 'شریفیان');
  assert.equal(legacy.priceRials, '49000');
});

test('extracts pages, printed currency and Rials without inventing missing values', () => {
  const fields = schema.extractFields('تعداد صفحه: ۲۶۵\nقیمت (ریال): ۴۹٬۰۰۰\nاندازه کتاب: ۲۱ سانتی متر\nنوع جلد: شومیز\nجلد: ۲');
  assert.equal(fields.pages, '265');
  assert.equal(fields.priceRials, '49000');
  assert.equal(fields.dimensions, '21');
  assert.equal(fields.binding, 'شومیز');
  assert.equal(fields.volume, '2');
  assert.equal(schema.extractFields('قیمت: ۴۹۰۰ تومان').priceRials, '49000');
  assert.equal(schema.priceInRials('۴۹٬۰۰۰ ریال'), '49000');
  assert.equal(schema.priceInRials('۴۹۰۰ تومان'), '49000');
  assert.equal(schema.priceInRials('4,900 تومان'), '49000');
  assert.equal(schema.priceInRials('٤٩٠٠ تومان'), '49000');
  assert.equal(schema.priceInRials('49000 ریال'), '49000');
  assert.equal(schema.priceInRials('123 dollars'), null);
  assert.equal(schema.priceInRials(''), '');
  assert.equal(schema.extractFields('No price or page count here').priceRials, '');
  assert.equal(schema.extractFields('No price or page count here').pages, '');
});

test('native picker handles selection/cancel and passes paths without shell interpolation', async () => {
  if (process.platform !== 'win32') return;
  let result = { cancelled: true, path: null };
  const calls = [];
  const mocked = mock.method(childProcess, 'execFile', (executable, args, options, callback) => {
    calls.push({ executable, args, options });
    callback(null, JSON.stringify(result), '');
  });
  try {
    assert.deepEqual(await nativePicker.pickPath('folder', root), result);
    result = { cancelled: false, path: root };
    assert.deepEqual(await nativePicker.pickPath('folder', root), result);
    const file = path.join(root, 'picker-file.xlsx');
    fs.writeFileSync(file, 'picker validation only');
    result = { cancelled: false, path: file };
    assert.deepEqual(await nativePicker.pickPath('file', file), result);
    assert.equal(calls.at(-1).options.env.PERSIAN_OCR_PICKER_PATH, file);
    assert.ok(calls[0].args.includes('-STA'));
    assert.equal(calls[0].args.includes(root), false);
    assert.equal(calls[0].options.shell, undefined);
    result = { cancelled: false, path: 'relative' };
    await assert.rejects(nativePicker.pickPath('file'), /invalid selection/);
    await assert.rejects(nativePicker.pickPath('invalid'), /folder or file/);
  } finally { mocked.mock.restore(); }
});

test('invalid Rials price blocks template saving rather than writing mislabeled currency', async () => {
  const project = newProject('invalid-price.xlsx');
  project.records.push({ ...schema.blankRecord(), title: 'Book', priceRials: '10 dollars' });
  await assert.rejects(excel.saveWorkbook(project), /Invalid price/);
  assert.equal(fs.existsSync(project.workbookPath), false);
});

test('warns about duplicate ISBN, missing titles and invalid ISBN', () => {
  const first = { ...schema.blankRecord(), title: 'Book', isbn: '978-964-191-019-0' };
  const duplicate = { ...schema.blankRecord(), isbn: '۹۷۸۹۶۴۱۹۱۰۱۹۰' };
  assert.match(schema.warningsFor(duplicate, [first, duplicate]).join(' '), /duplicate/);
  assert.match(schema.warningsFor(duplicate).join(' '), /Title is missing/);
  assert.match(schema.warningsFor({ ...duplicate, isbn: '123' }).join(' '), /checksum/);
});

test('project persistence survives reload and prevents path traversal', () => {
  const project = newProject('persist.xlsx');
  project.records.push({ ...schema.blankRecord(), title: 'کارت پستال' });
  store.save(project);
  assert.equal(store.load(project.id).records[0].title, 'کارت پستال');
  assert.ok(store.list().some(item => item.id === project.id));
  assert.throws(() => store.load('..\\server'), /Invalid project ID/);
});

test('workbook destination requires an absolute existing directory and safe .xlsx name', () => {
  assert.equal(excel.workbookPath(root, 'Books.xlsx'), path.join(root, 'Books.xlsx'));
  for (const name of ['..\\Books.xlsx', 'Book.xlsm', 'CON.xlsx', 'Book.xlsx ']) {
    assert.throws(() => excel.workbookPath(root, name));
  }
  assert.throws(() => excel.workbookPath('relative', 'Books.xlsx'));
});

test('creates a Persian workbook, edits rows, appends without duplication and creates backup', async () => {
  const project = newProject('create-edit.xlsx');
  project.records.push({
    ...schema.blankRecord(), title: 'کارت پستال', author: 'روح‌انگیز شریفیان',
    firstName: 'روح‌انگیز', lastName: 'شریفیان', pages: '265', price: '۴۹۰۰ تومان',
    isbn: '978-964-191-019-0', publicationYear: '1387', printingYear: '1390',
    notes: '=HYPERLINK("bad")',
  });
  assert.equal(await excel.saveWorkbook(project), null);
  assert.equal(project.records[0].rowNumber, 3);
  project.records[0].publisher = 'مروارید';
  project.records.push({ ...schema.blankRecord(), title: 'Second book' });
  const backup = await excel.saveWorkbook(project);
  assert.ok(fs.existsSync(backup));
  await excel.saveWorkbook(project);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(project.workbookPath);
  const ws = wb.getWorksheet('INVOICE');
  assert.deepEqual(wb.worksheets.map(sheet => sheet.name), ['INVOICE', 'Transliteration']);
  assert.equal(ws.views[0].rightToLeft, true);
  assert.equal(ws.views[0].ySplit, 2);
  assert.equal(ws.getCell(3, project.mapping.publisher).value, 'مروارید');
  assert.equal(ws.getCell(3, project.mapping.isbn).value, '978-964-191-019-0');
  assert.equal(ws.getCell(3, project.mapping.isbn).numFmt, '@');
  assert.equal(ws.getCell(3, project.mapping.title).alignment.readingOrder, 'rtl');
  assert.equal(ws.getCell(3, project.mapping.notes).type, ExcelJS.ValueType.String);
  assert.match(ws.getCell(3, project.mapping.notes).text, /1387/);
  assert.equal(ws.getCell(3, project.mapping.printingYear).value, 1390);
  assert.equal(ws.getCell('B3').text, 'شریفیان');
  assert.equal(ws.getCell('C3').text, 'روح‌انگیز');
  assert.equal(ws.getCell('J3').value, 265);
  assert.equal(ws.getCell('Q3').value, 49000);
  assert.equal(ws.getCell('Q3').numFmt, '#,##0');
  assert.equal(ws.getCell('D4').text, 'Second book');
  assert.equal(ws.getCell('D5').text, '');
  const original = new ExcelJS.Workbook();
  await original.xlsx.readFile(excel.TEMPLATE_FILE);
  const template = original.getWorksheet('INVOICE');
  for (let i = 1; i <= 18; i++) {
    assert.equal(ws.getRow(2).getCell(i).text, template.getRow(2).getCell(i).text);
    assert.deepEqual(ws.getRow(2).getCell(i).style, template.getRow(2).getCell(i).style);
    assert.equal(ws.getColumn(i).width, template.getColumn(i).width);
  }
  assert.deepEqual(original.worksheets.map(sheet => sheet.name), ['INVOICE']);
  template.eachRow((row, number) => {
    if (number > 2) row.eachCell(cell => assert.equal(cell.text, '', 'Public template must not contain example books'));
  });
});

test('reimports app-generated workbook with auto-recognizable headers', async () => {
  const project = newProject('reimport.xlsx');
  project.records.push({ ...schema.blankRecord(), title: 'کارت پستال' });
  await excel.saveWorkbook(project);
  const info = await excel.inspect(project.workbookPath);
  assert.equal(info.headerRow, 2);
  const mapping = Object.fromEntries(schema.TEMPLATE_COLUMNS.map(([key, name]) => [
    key, info.sheets[0].columns.find(column => column.header.trim() === name).column,
  ]));
  const imported = await excel.importWorkbook(project.workbookPath, 'INVOICE', 1, mapping, info.hash);
  assert.equal(imported.records.length, 1);
  assert.equal(imported.templateVersion, 1);
  assert.equal(imported.headerRow, 2);
  assert.equal(imported.records[0].title, 'کارت پستال');
});

test('explicit mapping preserves existing rows, unmapped cells, formatting and other sheets', async () => {
  const file = path.join(root, 'mapped.xlsx');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Inventory');
  ws.addRow(['Inventory']);
  ws.addRow(['Name', 'Writer', 'Keep']);
  ws.addRow(['Old title', 'Old author', 'DO NOT CHANGE']);
  ws.getCell('C3').font = { bold: true };
  wb.addWorksheet('Other').getCell('B2').value = 'Unrelated';
  await wb.xlsx.writeFile(file);
  const hash = excel.hash(file);
  const mapping = { title: 1, author: 2 };
  const imported = await excel.importWorkbook(file, 'Inventory', 2, mapping, hash);
  const project = { ...newProject('mapped.xlsx'), ...imported, mapping, sheetName: 'Inventory', headerRow: 2 };
  project.records[0].title = 'Edited title';
  project.records.push({ ...schema.blankRecord(), title: 'New title' });
  await excel.saveWorkbook(project);
  const saved = new ExcelJS.Workbook();
  await saved.xlsx.readFile(file);
  assert.equal(saved.getWorksheet('Inventory').getCell('A3').value, 'Edited title');
  assert.equal(saved.getWorksheet('Inventory').getCell('A4').value, 'New title');
  assert.equal(saved.getWorksheet('Inventory').getCell('C3').value, 'DO NOT CHANGE');
  assert.equal(saved.getWorksheet('Inventory').getCell('C3').font.bold, true);
  assert.equal(saved.getWorksheet('Other').getCell('B2').value, 'Unrelated');
});

test('rejects missing title mapping, duplicate mappings and mapped formulas / merged cells', async () => {
  const file = path.join(root, 'invalid-mapping.xlsx');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Books');
  ws.addRow(['Title', 'Formula']);
  ws.addRow(['A', { formula: '1+1', result: 2 }]);
  await wb.xlsx.writeFile(file);
  const hash = excel.hash(file);
  await assert.rejects(excel.importWorkbook(file, 'Books', 1, {}, hash), /title/);
  await assert.rejects(excel.importWorkbook(file, 'Books', 1, { title: 1, author: 1 }, hash), /different/);
  await assert.rejects(excel.importWorkbook(file, 'Books', 1, { title: 2 }, hash), /formulas/);
  ws.mergeCells('A2:A3');
  await wb.xlsx.writeFile(file);
  await assert.rejects(excel.importWorkbook(file, 'Books', 1, { title: 1 }, excel.hash(file)), /merged/);
});

test('refuses overwrites or external workbook changes without changing original bytes', async () => {
  const project = newProject('conflict.xlsx');
  project.records.push({ ...schema.blankRecord(), title: 'A' });
  await excel.saveWorkbook(project);
  const other = newProject('conflict.xlsx');
  other.records.push({ ...schema.blankRecord(), title: 'B' });
  const before = fs.readFileSync(project.workbookPath);
  await assert.rejects(excel.saveWorkbook(other), /outside/);
  assert.deepEqual(fs.readFileSync(project.workbookPath), before);
  fs.appendFileSync(project.workbookPath, 'external change');
  await assert.rejects(excel.saveWorkbook(project), /outside/);
});

test('deletes a record, returns 404 for unknown records, renumbers and persists', async () => {
  const project = newProject('delete-record.xlsx');
  project.records = [1, 2, 3].map((number) => ({ ...schema.blankRecord(), number: String(number) }));
  store.save(project);
  const listener = app.listen(0, '127.0.0.1');
  await new Promise(resolve => listener.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${listener.address().port}`;
    const config = await (await fetch(base + '/api/config')).json();
    const deleted = await fetch(`${base}/api/projects/${project.id}/records/${project.records[1].id}`, {
      method: 'DELETE', headers: { 'X-App-Token': config.token },
    });
    assert.equal(deleted.status, 200);
    const result = await deleted.json();
    assert.equal(result.records.some(record => record.id === project.records[1].id), false);
    assert.deepEqual(result.records.map(record => record.number), ['1', '2']);
    const missing = await fetch(`${base}/api/projects/${project.id}/records/not-a-record`, {
      method: 'DELETE', headers: { 'X-App-Token': config.token },
    });
    assert.equal(missing.status, 404);
    const reloaded = store.load(project.id);
    assert.equal(reloaded.records.length, 2);
    assert.deepEqual(reloaded.records.map(record => record.number), ['1', '2']);
    assert.equal(reloaded.records.some(record => record.id === project.records[1].id), false);
  } finally {
    await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  }
});

test('HTTP workflow: create, multi-upload/group, edit, save-close, reopen and append', async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base + '/api/config');
  const config = await response.json();
  assert.equal(config.name, 'Persian Books-OCR');
  assert.equal(config.version, require('../package.json').version);
  assert.equal(config.engine.name, 'Tesseract.js');
  assert.deepEqual(config.engine.languages, ['fas', 'eng']);
  assert.equal(config.engine.local, true);
  assert.equal((await fetch(base)).status, 200);
  for (const icon of ['book', 'ocr']) {
    const image = await fetch(`${base}/icons/${icon}.png`);
    assert.equal(image.status, 200);
    assert.match(image.headers.get('content-type'), /^image\/png/);
  }
  async function request(url, body, method = 'POST') {
    const response = await fetch(base + url, {
      method, headers: { 'X-App-Token': config.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.ok, true, JSON.stringify(result));
    return result;
  }
  const pickerMock = mock.method(nativePicker, 'pickPath', async (mode, initial) => {
    assert.equal(mode, 'folder');
    assert.equal(initial, root);
    return { cancelled: false, path: root };
  });
  try {
    assert.deepEqual(await request('/api/pick-path', { mode: 'folder', path: root }), { cancelled: false, path: root });
  } finally { pickerMock.mock.restore(); }
  assert.equal((await fetch(base + '/api/projects', { method: 'POST' })).status, 403);
  let project = await request('/api/projects', { folder: root, fileName: 'http.xlsx' });
  assert.equal(project.name, 'http');
  assert.equal((await request('/api/workbooks/resume', { path: project.workbookPath })).project.id, project.id);
  const listing = await request('/api/browse', { path: root });
  assert.equal(listing.path, root);
  assert.ok(listing.entries.some(entry => entry.name === 'data' && entry.directory));
  assert.ok(listing.entries.some(entry => entry.name === 'mapped.xlsx' && !entry.directory));
  assert.ok(listing.entries.every(entry => entry.directory || entry.name.endsWith('.xlsx')));
  const noSavedWorkbook = await request('/api/workbooks/resume', { path: path.join(root, 'mapped.xlsx') });
  assert.equal(noSavedWorkbook.project, null);
  const invalidBrowse = await fetch(base + '/api/browse', {
    method: 'POST', headers: { 'X-App-Token': config.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: '..\\relative' }),
  });
  assert.equal(invalidBrowse.status, 400);
  const pixel = await sharp({ create: { width: 40, height: 40, channels: 3, background: 'white' } }).png().toBuffer();
  async function upload(group) {
    const form = new FormData();
    form.append('files', new Blob([pixel], { type: 'image/png' }), 'first.png');
    form.append('files', new Blob([pixel], { type: 'image/png' }), 'second.png');
    form.append('group', String(group));
    const response = await fetch(`${base}/api/projects/${project.id}/images`, {
      method: 'POST', headers: { 'X-App-Token': config.token }, body: form,
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  project = await upload(false);
  assert.equal(project.records.length, 2);
  assert.equal(project.images.length, 2);
  project = await upload(true);
  assert.equal(project.records.length, 3);
  assert.equal(project.records[2].imageIds.length, 2);
  assert.equal((await fetch(`${base}/api/projects/${project.id}/images/${project.images[0].id}`)).status, 200);
  const ocrUrl = `${base}/api/projects/${project.id}/records/${project.records[0].id}/ocr`;
  const pendingOcr = await fetch(ocrUrl);
  assert.match(pendingOcr.headers.get('content-type'), /^text\/plain/);
  assert.match(await pendingOcr.text(), /No original OCR/);
  const persisted = store.load(project.id);
  persisted.name = 'Old project name that must no longer display';
  persisted.records[0].rawText = 'کارت پستال\n<script>alert("text only")</script>';
  store.save(persisted);
  assert.equal(await (await fetch(ocrUrl)).text(), persisted.records[0].rawText);
  assert.equal((await (await fetch(`${base}/api/projects/${project.id}`)).json()).name, 'http');
  const savedList = await (await fetch(base + '/api/projects')).json();
  assert.equal(savedList.find(item => item.id === project.id).name, 'http');
  project.records.forEach((record, index) => { record.title = `Book ${index}`; });
  project.records[0].priceRials = '۴۹۰۰ تومان';
  project = await request(`/api/projects/${project.id}/records`, { records: project.records }, 'PUT');
  assert.equal(project.records[0].priceRials, '49000');
  project = await request(`/api/projects/${project.id}/records`, { records: project.records }, 'PUT');
  assert.equal(project.records[0].priceRials, '49000', 'Repeated saves must not convert twice');
  project.records[0].price = '۶۰۰۰ تومان';
  project = await request(`/api/projects/${project.id}/records`, { records: project.records }, 'PUT');
  assert.equal(project.records[0].priceRials, '60000', 'Editing printed Toman price updates the Rial value');
  let saved = await request(`/api/projects/${project.id}/save`, { close: true });
  assert.ok(saved.project.closedAt);
  project = await (await fetch(`${base}/api/projects/${project.id}`)).json();
  assert.equal(project.records[0].title, 'Book 0');
  const resumed = await request('/api/workbooks/resume', { path: project.workbookPath });
  assert.equal(resumed.project.records[0].rawText, persisted.records[0].rawText);
  assert.equal(resumed.project.images.length, 4);
  project.records[0].title = 'Edited after reopening';
  await request(`/api/projects/${project.id}/records`, { records: project.records }, 'PUT');
  saved = await request(`/api/projects/${project.id}/save`, { close: false });
  assert.ok(saved.backupPath);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(project.workbookPath);
  assert.equal(wb.getWorksheet('INVOICE').getCell('D3').text, 'Edited after reopening');
  assert.equal(wb.getWorksheet('INVOICE').getCell('Q3').value, 60000);
  assert.equal(wb.getWorksheet('INVOICE').getCell('D5').text, 'Book 2');
  assert.equal(wb.getWorksheet('INVOICE').getCell('D6').text, '');
  const badForm = new FormData();
  badForm.append('files', new Blob(['not an image'], { type: 'image/png' }), 'fake.png');
  const bad = await fetch(`${base}/api/projects/${project.id}/images`, {
    method: 'POST', headers: { 'X-App-Token': config.token }, body: badForm,
  });
  assert.equal(bad.ok, false);
  assert.equal(store.load(project.id).images.length, 4);
  assert.equal((await fetch(`${base}/api/projects/${project.id}/job`)).status, 200);
  fs.appendFileSync(project.workbookPath, 'external change');
  const conflict = await fetch(base + '/api/workbooks/resume', {
    method: 'POST', headers: { 'X-App-Token': config.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: project.workbookPath }),
  });
  assert.equal(conflict.status, 409);
});

test('camera JPEG captures persist as separate queued images and records', async () => {
  const listener = app.listen(0, '127.0.0.1');
  await new Promise(resolve => listener.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${listener.address().port}`;
    const configResponse = await fetch(base + '/api/config');
    assert.match(configResponse.headers.get('content-security-policy'), /media-src 'self' blob:/);
    const config = await configResponse.json();
    const created = await fetch(base + '/api/projects', {
      method: 'POST',
      headers: { 'X-App-Token': config.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: root, fileName: 'camera.xlsx' }),
    });
    assert.equal(created.status, 201);
    let project = await created.json();
    const photo = await sharp({
      create: { width: 1920, height: 1440, channels: 3, background: 'white' },
    }).jpeg({ quality: 95 }).toBuffer();
    for (let index = 0; index < 2; index++) {
      const form = new FormData();
      form.append('files', new Blob([photo], { type: 'image/jpeg' }), `camera-${index}.jpg`);
      form.append('group', 'false');
      const response = await fetch(`${base}/api/projects/${project.id}/images`, {
        method: 'POST', headers: { 'X-App-Token': config.token }, body: form,
      });
      assert.equal(response.status, 200);
      project = await response.json();
    }
    const persisted = store.load(project.id);
    assert.equal(persisted.records.length, 2);
    assert.equal(persisted.images.length, 2);
    for (const [index, image] of persisted.images.entries()) {
      assert.equal(image.status, 'pending');
      assert.deepEqual(persisted.records[index].imageIds, [image.id]);
      const metadata = await sharp(path.join(store.IMAGE_DIR, image.filename)).metadata();
      assert.equal(metadata.format, 'jpeg');
      assert.equal(metadata.width, 1920);
      assert.equal(metadata.height, 1440);
    }
  } finally {
    await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  }
});

const { parseKetabSearch, parseKetabBook } = require('../src/invoices/sources/ketab');
const searchService = require('../src/invoices/searchService');
const { EventEmitter } = require('node:events');
const https = require('node:https');

const KETAB_ID = 'bd8e5caf-d37f-402e-9fde-9b69b67770f9';
const KETAB_SEARCH_HTML = `
  <div class="card mt-4" style="x"><div class="card-body">
    <h4 class="card-title"><b><a class="text-dark" href="/book/${KETAB_ID}" target="_blank">
      &#x6A9;&#x627;&#x631;&#x62A; &#x67E;&#x633;&#x62A;&#x627;&#x644;</a></b></h4>
    <div class="my-1" style="font-size:13px;">ناشر: مروارید</div>
    <div class="my-1" style="font-size:13px;">چاپ 1 سال 1387</div>
    <div class="my-1" style="font-size:13px;">272 صفحه رقعی</div>
    <div class="my-1 d-none" style="font-size:13px;">0 ریال</div>
  </div></div>
  <div class="card mt-4"><a class="text-dark" href="/book/${KETAB_ID}">duplicate</a></div>`;
const KETAB_BOOK_HTML = `<h1>کارت پستال</h1>
  <div class="col-lg-2 col-4 pe-0 col-4 border-0 text-muted">قیمت</div>
  <div class="col-lg-10 col-8 ps-0 boldTr border-0"> 39,000 </div>
  <div class="col-lg-2 pe-0 col-4 border-0 text-muted">شابک</div>
  <div class="col-lg-10 ps-0 col-8 boldTr border-0">978-964-191-019-0</div>
  <span style="font-weight:normal"> نويسنده : <a class="unlink" href="/search/author/x"> شریفیان ، روح‌انگیز </a></span>
  <span style="font-weight:normal"> مترجم : <a class="unlink" href="/search/author/y"> احمدی ، علی </a></span>
  <a href="/Publisher/1">مروارید</a>
  <div class="col-3 py-2 border-bottom border-0 text-muted">محل نشر</div>
  <div class="col-9 py-2 border-bottom boldTr">تهران - تهران</div>
  <div class="col-3 py-2 border-bottom border-0 text-muted">مشخصات</div>
  <div class="col-9 py-2 border-bottom boldTr"> جلد - 272 صفحه - تالیف - چاپ 1 </div>
  <span>تاریخ نشر</span> <span>1387/01/01</span>`;

function mockKetabHttps(pages) {
  return mock.method(https, 'request', (options, callback) => {
    const req = new EventEmitter();
    req.end = () => setImmediate(() => {
      const res = new EventEmitter();
      const body = pages(options.path);
      Object.assign(res, { statusCode: body === null ? 404 : 200, headers: {} });
      callback(res);
      if (body) res.emit('data', body);
      res.emit('end');
    });
    req.destroy = () => {};
    return req;
  });
}

test('parses ketab.ir search cards and book details', () => {
  const results = parseKetabSearch(KETAB_SEARCH_HTML);
  assert.equal(results.length, 1);
  assert.deepEqual(results[0], {
    source: 'ketab.ir', title: 'کارت پستال', publisher: 'مروارید', edition: 'چاپ 1',
    publicationYear: '1387', pages: '272', url: `https://ketab.ir/book/${KETAB_ID}`,
  });
  const book = parseKetabBook(KETAB_BOOK_HTML, results[0].url);
  assert.equal(book.isbn, '978-964-191-019-0');
  assert.equal(book.place, 'تهران');
  assert.equal(book.price, '39,000 ریال');
  assert.deepEqual(book.creators, [
    { role: 'نويسنده', name: 'شریفیان ، روح‌انگیز' }, { role: 'مترجم', name: 'احمدی ، علی' },
  ]);
});

test('detects ISBN queries and validates book search input', async () => {
  assert.equal(searchService.resolveType('978-964-191-019-0', 'any'), 'isbn');
  assert.equal(searchService.resolveType('۹۷۸۹۶۴۱۹۱۰۱۹۰', 'any'), 'isbn');
  assert.equal(searchService.resolveType('بوف کور', 'any'), 'any');
  assert.equal(searchService.resolveType('Hedayat', 'author'), 'author');
  await assert.rejects(searchService.searchBooks('a'), { status: 400 });
  await assert.rejects(searchService.searchBooks('Hedayat', 'publisher'), { status: 400 });
  await assert.rejects(searchService.recordFromSearchResult({ source: 'evil.example', title: 'x' }), { status: 400 });
  await assert.rejects(searchService.recordFromSearchResult({ source: 'Open Library', title: 'x' }, 'other'), { status: 400 });
});

test('maps Latin catalog results to transliteration or book fields without inventing Solar Hijri years', async () => {
  const result = {
    source: 'Open Library', title: 'The Blind Owl', authors: ['Ṣādiq Hidāyat', 'Naveed Noori'],
    publisher: 'Grove Press', year: '1994', pages: '128', isbn: '9780802131805',
    url: 'https://openlibrary.org/books/OL7874589M',
  };
  const trans = await searchService.recordFromSearchResult(result, 'trans');
  assert.equal(trans.title, undefined);
  assert.equal(trans.titleEn, 'The Blind Owl');
  assert.equal(trans.authorEn, 'Ṣādiq Hidāyat');
  assert.equal(trans.lastNameEn, 'Hidāyat');
  assert.equal(trans.contributorsEn, 'Naveed Noori');
  assert.equal(trans.publisherEn, 'Grove Press');
  assert.equal(trans.publicationYear, undefined);
  assert.match(trans.notes, /Published 1994 \(Gregorian, per Open Library\)/);
  assert.equal(trans.transliterationSource, 'Open Library');
  assert.equal(trans.openLibraryUrl, result.url);
  const book = await searchService.recordFromSearchResult({ ...result, url: 'https://evil.example/x' }, 'book');
  assert.equal(book.title, 'The Blind Owl');
  assert.equal(book.lastName, 'Hidāyat');
  assert.equal(book.firstName, 'Ṣādiq');
  assert.equal(book.openLibraryUrl, '');
  assert.doesNotMatch(book.notes, /evil/);
});

test('HTTP book search suggests from all sources and adds the selected ketab.ir book', async () => {
  const realFetch = globalThis.fetch;
  const fetchMock = mock.method(globalThis, 'fetch', async (url, options) => {
    const target = String(url);
    if (target.startsWith('https://openlibrary.org/search.json')) {
      assert.match(target, /[?&]isbn=9789641910190/);
      return Response.json({ docs: [{ key: '/works/OL1W', title: 'Kārt pustāl', author_name: ['Rūḥʹangīz Sharīfiyān'],
        editions: { docs: [{ key: '/books/OL1M', title: 'Kārt pustāl', publisher: ['Ich and Is'], publish_date: ['2009'], isbn: ['9789641910190'] }] } }] });
    }
    if (target.startsWith('https://www.googleapis.com/books/v1/volumes')) return new Response('{}', { status: 429 });
    return realFetch(url, options);
  });
  const httpsMock = mockKetabHttps(urlPath => {
    if (urlPath === '/') return '<html></html>';
    if (urlPath.startsWith('/search/')) return KETAB_SEARCH_HTML;
    if (urlPath === `/book/${KETAB_ID}`) return KETAB_BOOK_HTML;
    return null;
  });
  const listener = app.listen(0, '127.0.0.1');
  await new Promise(resolve => listener.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${listener.address().port}`;
    const config = await (await fetch(base + '/api/config')).json();
    const post = (url, body) => fetch(base + url, {
      method: 'POST', headers: { 'X-App-Token': config.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal((await fetch(`${base}/api/books/search?q=x`)).status, 400);
    const search = await (await fetch(`${base}/api/books/search?q=${encodeURIComponent('978-964-191-019-0')}`)).json();
    assert.equal(search.type, 'isbn');
    assert.deepEqual(search.sources.map(source => [source.name, source.ok, source.count]),
      [['Open Library', true, 1], ['Google Books', false, 0], ['ketab.ir', true, 1]]);
    assert.equal(search.results[0].url, 'https://openlibrary.org/books/OL1M');
    let project = await (await post('/api/projects', { folder: root, fileName: 'search.xlsx' })).json();
    const ketabResult = search.results.find(result => result.source === 'ketab.ir');
    assert.equal((await post(`/api/projects/${project.id}/search-records`, { result: ketabResult, target: 'nowhere' })).status, 400);
    const added = await post(`/api/projects/${project.id}/search-records`, { result: ketabResult, target: 'trans' });
    assert.equal(added.status, 201);
    project = await added.json();
    assert.equal(project.records.length, 1);
    const record = store.load(project.id).records[0];
    assert.equal(record.number, '1');
    assert.equal(record.title, 'کارت پستال');
    assert.equal(record.lastName, 'شریفیان');
    assert.equal(record.firstName, 'روح‌انگیز');
    assert.equal(record.contributors, 'مترجم: علی احمدی');
    assert.equal(record.isbn, '978-964-191-019-0');
    assert.equal(record.place, 'تهران');
    assert.equal(record.publicationYear, '1387');
    assert.equal(record.priceRials, '39000');
    assert.ok(record.titleEn && record.lastNameEn && record.publisherEn);
    assert.equal(record.transliterationSource, 'ketab.ir + ALA-LC');
    assert.deepEqual(record.imageIds, []);
  } finally {
    fetchMock.mock.restore();
    httpsMock.mock.restore();
    await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  }
});
