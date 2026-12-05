'use strict';

const express = require('express');
const multer = require('multer');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const sharp = require('sharp');
const store = require('./src/invoices/store');
const excel = require('./src/invoices/workbook');
const ocr = require('./src/invoices/ocr');
const nativePicker = require('./src/invoices/nativePicker');
const {
  FIELDS, COLUMNS, TEMPLATE_COLUMNS, TRANSLITERATION_FIELDS, TRANSLITERATION_COLUMNS,
  blankRecord, warningsFor, priceInRials, completeRecord,
} = require('./src/invoices/schema');
const { crossReferenceRecord, transliterateRecord } = require('./src/invoices/metadataService');
const { searchBooks, recordFromSearchResult } = require('./src/invoices/searchService');

store.initialize();
const app = express();
app.disable('x-powered-by');
const jobs = new Map();
const busy = new Set();
let ocrBusy = false;
const token = randomUUID();
const { version } = require('./package.json');
const upload = multer({
  storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 20, fields: 2 },
});

app.use((req, res, next) => {
  const host = req.hostname;
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return next(excel.problem('Local access only.', 403));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'self' vscode-webview: *; base-uri 'none'; form-action 'self'");
  if (!['GET', 'HEAD'].includes(req.method) && req.get('X-App-Token') !== token) {
    return next(excel.problem('App authorization expired. Refresh this page.', 403));
  }
  next();
});
app.use(express.json({ limit: '5mb' }));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'invoices.html')));
app.use(express.static(path.join(__dirname, 'public')));
const route = handler => (req, res, next) => Promise.resolve().then(() => handler(req, res)).catch(next);

function available(id) {
  if (busy.has(id)) throw excel.problem('This workbook is busy. Wait until processing or saving finishes.', 409);
}

function presented(project) {
  return {
    ...project, name: path.basename(project.workbookPath, path.extname(project.workbookPath)),
    records: project.records.map(record => ({
      ...record, displayWarnings: warningsFor(record, project.records),
    })),
  };
}

app.get('/api/config', (req, res) => res.json({
  name: 'Persian Books-OCR', version, token, fields: FIELDS, columns: COLUMNS,
  templateColumns: TEMPLATE_COLUMNS,
  transliterationColumns: TRANSLITERATION_COLUMNS,
  transliterationFields: TRANSLITERATION_FIELDS,
  homeDirectory: require('node:os').homedir(),
  engine: { ...ocr.engine, ready: ocr.ready() }, dataDirectory: store.DATA_DIR,
}));
app.get('/api/projects', (req, res, next) => {
  try {
    res.json(store.list().map(project => ({
      ...project, name: path.basename(project.workbookPath, path.extname(project.workbookPath)),
    })));
  } catch (error) { next(error); }
});
app.post('/api/browse', route(async (req, res) => {
  const folder = req.body.path;
  if (folder === '') {
    const drives = await Promise.all('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(async letter => {
      const drive = `${letter}:\\`;
      try {
        await fs.promises.access(drive);
        return { name: drive, path: drive, directory: true };
      } catch (error) {
        if (['ENOENT', 'ENODEV', 'EACCES', 'EPERM'].includes(error.code)) return null;
        throw error;
      }
    }));
    return res.json({ path: '', parent: null, entries: drives.filter(Boolean) });
  }
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw excel.problem('Enter a full Windows or UNC folder path.');
  const current = path.resolve(folder);
  const entries = (await fs.promises.readdir(current, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() || (entry.isFile() && /\.xlsx$/i.test(entry.name)))
    .map(entry => ({ name: entry.name, path: path.join(current, entry.name), directory: entry.isDirectory() }))
    .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
  const parent = path.dirname(current);
  res.json({ path: current, parent: parent === current ? '' : parent, entries });
}));
app.post('/api/pick-path', route(async (req, res) => {
  res.json(await nativePicker.pickPath(req.body.mode, req.body.path || ''));
}));
app.post('/api/workbooks/resume', route((req, res) => {
  const file = req.body.path;
  if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.xlsx$/i.test(file)) {
    throw excel.problem('Enter a full path to an .xlsx workbook.');
  }
  const existing = store.list().find(project => path.resolve(project.workbookPath).toLowerCase() === path.resolve(file).toLowerCase());
  if (!existing) return res.json({ project: null });
  const project = store.load(existing.id);
  if (project.workbookHash !== excel.hash(project.workbookPath)) {
    throw excel.problem('Workbook changed outside the app. Import a renamed copy to avoid losing saved records and images.', 409);
  }
  res.json({ project: presented(project) });
}));
app.get('/api/projects/:id', route((req, res) => res.json(presented(store.load(req.params.id)))));
app.post('/api/projects', route((req, res) => {
  const { folder, fileName } = req.body;
  const workbookPath = excel.workbookPath(folder, fileName);
  if (fs.existsSync(workbookPath)) throw excel.problem('Workbook already exists. Use Open existing workbook instead.', 409);
  if (store.list().some(project => project.workbookPath.toLowerCase() === workbookPath.toLowerCase())) {
    throw excel.problem('This workbook already has saved data. Reopen it from Open existing workbook.', 409);
  }
  const project = store.save({
    id: randomUUID(), name: path.basename(workbookPath, path.extname(workbookPath)), workbookPath, workbookHash: null,
    records: [], images: [], mapping: {}, sheetName: 'INVOICE', headerRow: 2, templateVersion: 1,
  });
  res.status(201).json(presented(project));
}));
app.post('/api/workbooks/inspect', route(async (req, res) => {
  res.json(await excel.inspect(req.body.path, Number(req.body.headerRow || 1)));
}));
app.post('/api/workbooks/open', route(async (req, res) => {
  const { path: file, sheetName, mapping, hash } = req.body;
  const existing = store.list().find(project => project.workbookPath.toLowerCase() === String(file).toLowerCase());
  if (existing) {
    const project = store.load(existing.id);
    if (project.workbookHash === excel.hash(file)) return res.json(presented(project));
    throw excel.problem('This workbook belongs to a saved project but changed externally. Use a copy with a new filename to import changes; the saved project remains intact.', 409);
  }
  const headerRow = Number(req.body.headerRow || 1);
  const imported = await excel.importWorkbook(file, sheetName, headerRow, mapping, hash);
  const project = store.save({
    id: randomUUID(), name: path.basename(file, '.xlsx'), workbookPath: file,
    sheetName, headerRow, mapping, ...imported, images: [],
  });
  res.json(presented(project));
}));
app.post('/api/projects/:id/images', upload.array('files', 20), route(async (req, res) => {
  available(req.params.id);
  busy.add(req.params.id);
  const created = [];
  try {
    const project = store.load(req.params.id);
    if (!req.files?.length) throw excel.problem('Choose at least one image.');
    const images = [];
    for (const file of req.files) {
      const metadata = await sharp(file.buffer, { limitInputPixels: 40000000 }).metadata();
      if (!['jpeg', 'png', 'webp'].includes(metadata.format)) throw excel.problem('Only valid JPG, PNG and WebP images are supported.');
      const id = randomUUID();
      const filename = `${id}.${metadata.format === 'jpeg' ? 'jpg' : metadata.format}`;
      const target = path.join(store.IMAGE_DIR, filename);
      fs.writeFileSync(target, file.buffer, { flag: 'wx' });
      created.push(target);
      images.push({ id, filename, name: file.originalname, status: 'pending' });
    }
    project.images.push(...images);
    if (req.body.group === 'true') project.records.push(blankRecord(images.map(image => image.id)));
    else project.records.push(...images.map(image => blankRecord([image.id])));
    project.closedAt = null;
    store.save(project);
    res.json(presented(project));
  } catch (error) {
    for (const target of created) fs.unlinkSync(target);
    throw error;
  } finally { busy.delete(req.params.id); }
}));
app.get('/api/projects/:id/images/:imageId', route((req, res) => {
  const project = store.load(req.params.id);
  const image = project.images.find(item => item.id === req.params.imageId);
  if (!image) throw excel.problem('Image not found.', 404);
  res.sendFile(path.join(store.IMAGE_DIR, image.filename));
}));
app.get('/api/projects/:id/records/:recordId/ocr', route((req, res) => {
  const project = store.load(req.params.id);
  const record = project.records.find(item => item.id === req.params.recordId);
  if (!record) throw excel.problem('Book record not found.', 404);
  res.setHeader('Cache-Control', 'no-store');
  res.type('text/plain').send(record.rawText || 'No original OCR text is available for this record yet.');
}));
app.post('/api/projects/:id/records', route((req, res) => {
  available(req.params.id);
  const project = store.load(req.params.id);
  const newRecord = completeRecord({
    id: randomUUID(),
    number: String(project.records.length + 1),
    ...req.body,
    imageIds: req.body.imageIds || [],
    warnings: [],
    addedAt: new Date().toISOString(),
  });
  project.records.push(newRecord);
  res.status(201).json(presented(store.save(project)));
}));

app.put('/api/projects/:id/records', route((req, res) => {
  available(req.params.id);
  const project = store.load(req.params.id);
  if (!Array.isArray(req.body.records) || req.body.records.length !== project.records.length) throw excel.problem('Record list does not match the project. Reload it.');
  const ids = new Set();
  for (const edit of req.body.records) {
    const record = project.records.find(item => item.id === edit.id);
    if (!record || ids.has(edit.id)) throw excel.problem('Unknown or repeated record ID.');
    ids.add(edit.id);
    const printedPriceChanged = typeof edit.price === 'string' && edit.price !== record.price;
    const rialPriceChanged = typeof edit.priceRials === 'string' && edit.priceRials !== record.priceRials;
    for (const [field] of [...FIELDS, ...TRANSLITERATION_FIELDS]) {
      if (edit[field] === undefined) continue;
      if (typeof edit[field] !== 'string' || edit[field].length > 20000) throw excel.problem(`Invalid ${field}; use text up to 20,000 characters.`);
      record[field] = edit[field];
    }
    const amount = priceInRials(printedPriceChanged && !rialPriceChanged ? record.price : record.priceRials);
    if (amount === null) throw excel.problem('Enter a whole price in Rials, or include تومان for automatic conversion to Rials.');
    record.priceRials = amount;
    if (record.firstName || record.lastName) record.author = [record.firstName, record.lastName].filter(Boolean).join(' ');
  }
  project.closedAt = null;
  res.json(presented(store.save(project)));
}));

app.delete('/api/projects/:id/records/:recordId', route((req, res) => {
  available(req.params.id);
  const project = store.load(req.params.id);
  const index = project.records.findIndex(item => item.id === req.params.recordId);
  if (index === -1) throw excel.problem('Record not found.', 404);
  project.records.splice(index, 1);
  for (let i = 0; i < project.records.length; i++) {
    project.records[i].number = String(i + 1);
  }
  project.closedAt = null;
  res.json(presented(store.save(project)));
}));

app.post('/api/projects/:id/records/:recordId/lookup', route(async (req, res) => {
  available(req.params.id);
  const project = store.load(req.params.id);
  const record = project.records.find(item => item.id === req.params.recordId);
  if (!record) throw excel.problem('Record not found.', 404);
  const enriched = await crossReferenceRecord(record);
  Object.assign(record, enriched);
  res.json(presented(store.save(project)));
}));

app.post('/api/projects/:id/lookup-all', route(async (req, res) => {
  available(req.params.id);
  busy.add(req.params.id);
  try {
    const project = store.load(req.params.id);
    for (const record of project.records) {
      try {
        const enriched = await crossReferenceRecord(record);
        Object.assign(record, enriched);
      } catch (_) {}
    }
    res.json(presented(store.save(project)));
  } finally {
    busy.delete(req.params.id);
  }
}));

app.post('/api/barcode/lookup', route(async (req, res) => {
  const isbn = req.body.isbn;
  if (!isbn) throw excel.problem('ISBN or barcode value is required.');
  const enriched = await crossReferenceRecord({ ...req.body, isbn, barcode: req.body.barcode || isbn });
  res.json(enriched);
}));

app.get('/api/books/search', route(async (req, res) => {
  const { q, type = 'any' } = req.query;
  if (typeof q !== 'string' || typeof type !== 'string') throw excel.problem('Enter a title, author or ISBN to search.');
  res.setHeader('Cache-Control', 'no-store');
  res.json(await searchBooks(q, type));
}));

app.post('/api/projects/:id/search-records', route(async (req, res) => {
  available(req.params.id);
  store.load(req.params.id);
  busy.add(req.params.id);
  try {
    const fields = await recordFromSearchResult(req.body.result, req.body.target);
    const project = store.load(req.params.id);
    project.records.push(completeRecord({
      id: randomUUID(),
      number: String(project.records.length + 1),
      ...fields,
      imageIds: [],
      addedAt: new Date().toISOString(),
    }));
    project.closedAt = null;
    res.status(201).json(presented(store.save(project)));
  } finally { busy.delete(req.params.id); }
}));

async function runOcr(id, job) {
  try {
    let project = store.load(id);
    const images = project.images.filter(image => image.status !== 'done');
    job.total = images.length;
    for (const item of images) {
      job.file = item.name;
      job.progress = 0;
      try {
        const result = await ocr.recognize(path.join(store.IMAGE_DIR, item.filename), (status, progress) => {
          job.stage = status;
          job.progress = progress || 0;
        });
        project = store.load(id);
        const image = project.images.find(image => image.id === item.id);
        Object.assign(image, { status: 'done', error: null, text: result.text, confidence: result.confidence });
        const record = project.records.find(record => record.imageIds.includes(item.id));
        record.warnings.push(...result.warnings);
        record.rawText = record.imageIds.map(imageId => {
          const source = project.images.find(image => image.id === imageId);
          return source?.text ? `--- ${source.name} ---\n${source.text}` : '';
        }).filter(Boolean).join('\n\n');
        for (const [field] of FIELDS) {
          const value = result.fields[field];
          if (!value) continue;
          if (!record[field]) record[field] = value;
          else if (record[field] !== value) {
            record.warnings.push(`Conflicting ${field} from ${item.name}: ${value}. Existing value kept; review the original text.`);
          }
        }
        if (result.confidence < 75) record.warnings.push(`OCR confidence ${result.confidence}% for ${item.name}. Review all fields.`);
        store.save(project);
      } catch (error) {
        console.error('OCR image failed:', item.name, error);
        project = store.load(id);
        const image = project.images.find(image => image.id === item.id);
        image.status = 'error';
        image.error = error.message;
        store.save(project);
        job.errors.push(`${item.name}: ${error.message}`);
      }
      job.completed++;
    }
    job.status = 'done';
  } catch (error) {
    console.error('OCR job failed:', error);
    job.status = 'error';
    job.errors.push(error.message);
  } finally { busy.delete(id); ocrBusy = false; }
}

app.post('/api/projects/:id/process', route((req, res) => {
  available(req.params.id);
  if (ocrBusy) throw excel.problem('Another OCR job is running. Please wait.', 409);
  if (!ocr.ready()) throw excel.problem('OCR models missing. Run npm run setup:ocr first.', 503);
  const project = store.load(req.params.id);
  if (!project.images.some(image => image.status !== 'done')) throw excel.problem('No pending images. Add more images first.');
  const job = { id: randomUUID(), status: 'running', completed: 0, total: 0, errors: [] };
  jobs.set(project.id, job);
  busy.add(project.id);
  ocrBusy = true;
  res.status(202).json(job);
  setImmediate(() => { void runOcr(project.id, job); });
}));
app.get('/api/projects/:id/job', route((req, res) => {
  store.load(req.params.id);
  res.json(jobs.get(req.params.id) || { status: 'idle' });
}));
app.post('/api/projects/:id/save', route(async (req, res) => {
  available(req.params.id);
  busy.add(req.params.id);
  try {
    const project = store.load(req.params.id);
    if (!project.records.length) throw excel.problem('There are no book records to save.');
    const backupPath = await excel.saveWorkbook(project);
    project.closedAt = req.body.close ? new Date().toISOString() : null;
    project.savedAt = new Date().toISOString();
    store.save(project);
    res.json({ project: presented(project), backupPath });
  } finally { busy.delete(req.params.id); }
}));
app.use((error, req, res, next) => {
  console.error(`${req.method} ${req.path}:`, error);
  if (res.headersSent) return next(error);
  let message = error.message;
  if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) message = 'File is locked or access is denied. Close it in Excel and check folder permissions. ' + message;
  if (error.code === 'ENOENT') message = 'File or folder not found. Check the full path. ' + message;
  res.status(error.status || (error instanceof multer.MulterError ? 400 : 500)).json({ error: message });
});

if (require.main === module) {
  const port = Number(process.env.PORT || 3001);
  const server = app.listen(port, '127.0.0.1', () => {
    console.log(`Persian Books-OCR V${version}: http://127.0.0.1:${port}`);
    console.log(`OCR: ${ocr.engine.name} ${ocr.engine.version}, fas + eng, local models ready: ${ocr.ready()}`);
    console.log(`Persistent projects: ${store.DATA_DIR}`);
  });
  server.on('error', error => { console.error('Server startup failed:', error); process.exitCode = 1; });
}
module.exports = app;
