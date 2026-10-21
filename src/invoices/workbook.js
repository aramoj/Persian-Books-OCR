'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const ExcelJS = require('exceljs');
const {
  FIELDS, COLUMNS, TEMPLATE_COLUMNS, TRANSLITERATION_COLUMNS, blankRecord, completeRecord, normalized, digits, priceInRials,
} = require('./schema');
const { transliterateRecord } = require('./metadataService');
const TEMPLATE_FILE = path.join(__dirname, '..', '..', 'templates', 'WorkBook template.xlsx');

function problem(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function workbookPath(folder, name) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw problem('Enter an absolute Windows or UNC folder path.');
  if (typeof name !== 'string' || !name.trim() || /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
      /[. ]$/.test(name) || !/\.xlsx$/i.test(name) ||
      /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) {
    throw problem('Enter a valid workbook filename ending in .xlsx.');
  }
  if (!fs.statSync(folder).isDirectory()) throw problem('Workbook folder is not a directory.');
  return path.join(folder, name);
}

function validatePath(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.xlsx$/i.test(file)) {
    throw problem('Enter an absolute path to an .xlsx workbook.');
  }
}

function hash(file) {
  return fs.existsSync(file) ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
}

async function read(file) {
  validatePath(file);
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 50 * 1024 * 1024) throw problem('Workbook must be a file under 50 MB.');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return wb;
}

function cellText(cell) {
  if (cell.type === ExcelJS.ValueType.Formula) throw problem('Mapped columns contain formulas. Choose value-only columns.');
  return cell.text;
}

async function inspect(file, headerRow = 1) {
  if (!Number.isInteger(headerRow) || headerRow < 1 || headerRow > 100) throw problem('Header row must be between 1 and 100.');
  const initialHash = hash(file);
  const wb = await read(file);
  if (hash(file) !== initialHash) throw problem('Workbook changed while reading. Try again.', 409);
  const invoice = wb.getWorksheet('INVOICE');
  if (headerRow === 1 && invoice && TEMPLATE_COLUMNS.every(([, title], i) => invoice.getRow(2).getCell(i + 1).text.trim() === title)) headerRow = 2;
  return {
    hash: initialHash, headerRow, sheets: wb.worksheets.filter(ws => ws.state === 'visible').map(ws => ({
      name: ws.name,
      columns: Array.from({ length: ws.columnCount }, (_, i) => ({
        column: i + 1, header: ws.getRow(headerRow).getCell(i + 1).text || `Column ${i + 1}`,
        sample: ws.getRow(headerRow + 1).getCell(i + 1).text,
      })),
    })),
  };
}

function validateMapping(mapping, ws, headerRow) {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) throw problem('A column mapping is required.');
  const used = new Set();
  for (const [key, column] of Object.entries(mapping)) {
    if (!COLUMNS.some(([field]) => field === key) || !Number.isInteger(column) ||
        column < 1 || column > ws.columnCount || used.has(column)) {
      throw problem('Each field must map to a different valid column.');
    }
    used.add(column);
    for (let row = headerRow; row <= ws.rowCount; row++) {
      const cell = ws.getRow(row).getCell(column);
      if (cell.isMerged) throw problem('Mapped columns cannot contain merged cells.');
      cellText(cell);
    }
  }
  if (!mapping.title) throw problem('Map at least the title column.');
}

async function importWorkbook(file, sheetName, headerRow, mapping, expectedHash) {
  const inspection = await inspect(file, headerRow);
  headerRow = inspection.headerRow;
  if (inspection.hash !== expectedHash) throw problem('Workbook changed. Inspect it again before opening.', 409);
  const wb = await read(file);
  const ws = wb.getWorksheet(sheetName);
  if (!ws || ws.state !== 'visible') throw problem('Choose a visible worksheet.');
  validateMapping(mapping, ws, headerRow);
  const records = [];
  const ids = new Set();
  for (let row = headerRow + 1; row <= ws.rowCount; row++) {
    if (![...Object.values(mapping)].some(column => ws.getRow(row).getCell(column).text.trim())) continue;
    const record = blankRecord();
    record.rowNumber = row;
    for (const [key, column] of Object.entries(mapping)) {
      const text = cellText(ws.getRow(row).getCell(column));
      if (key === 'id' && text) record.id = text;
      else if (key === 'number') record.number = text;
      else if (key === 'sources') record.importedSources = text;
      else if (key === 'addedAt' && text) record.addedAt = text;
      else if (FIELDS.some(([field]) => field === key)) record[key] = text;
    }
    if (ids.has(record.id)) throw problem('Duplicate Record IDs found in workbook.');
    ids.add(record.id);
    if (!record.author) record.author = [record.firstName, record.lastName].filter(Boolean).join(' ');
    records.push(completeRecord(record));
  }
  const transWs = wb.getWorksheet('Transliteration');
  if (transWs && transWs.rowCount > 2) {
    const transMap = new Map();
    for (let r = 3; r <= transWs.rowCount; r++) {
      const num = transWs.getRow(r).getCell(1).text.trim();
      if (!num) continue;
      const transData = {
        lastNameEn: transWs.getRow(r).getCell(2).text.trim(),
        firstNameEn: transWs.getRow(r).getCell(3).text.trim(),
        titleEn: transWs.getRow(r).getCell(4).text.trim(),
        contributorsEn: transWs.getRow(r).getCell(5).text.trim(),
        placeEn: transWs.getRow(r).getCell(6).text.trim(),
        publisherEn: transWs.getRow(r).getCell(7).text.trim(),
        editionEn: transWs.getRow(r).getCell(9).text.trim(),
      };
      const noteCell = transWs.getRow(r).getCell(18).text.trim();
      const srcMatch = noteCell.match(/\[([^\]]+)\]/);
      if (srcMatch) transData.transliterationSource = srcMatch[1];
      transMap.set(num, transData);
    }
    for (const record of records) {
      const t = transMap.get(String(record.number));
      if (t) {
        if (t.titleEn) record.titleEn = t.titleEn;
        if (t.lastNameEn) record.lastNameEn = t.lastNameEn;
        if (t.firstNameEn) record.firstNameEn = t.firstNameEn;
        if (t.contributorsEn) record.contributorsEn = t.contributorsEn;
        if (t.placeEn) record.placeEn = t.placeEn;
        if (t.publisherEn) record.publisherEn = t.publisherEn;
        if (t.editionEn) record.editionEn = t.editionEn;
        if (t.transliterationSource) record.transliterationSource = t.transliterationSource;
      }
    }
  }
  if (hash(file) !== expectedHash) throw problem('Workbook changed during import. Try again.', 409);
  const templateVersion = sheetName === 'INVOICE' && headerRow === 2 &&
    TEMPLATE_COLUMNS.every(([key], i) => mapping[key] === i + 1) ? 1 : undefined;
  return { records, workbookHash: expectedHash, headerRow, ...(templateVersion ? { templateVersion } : {}) };
}

async function saveWorkbook(project) {
  validatePath(project.workbookPath);
  if (hash(project.workbookPath) !== project.workbookHash) {
    throw problem('Workbook was changed outside this project. Reopen it through the mapping screen before saving.', 409);
  }
  const wb = await read(project.workbookHash ? project.workbookPath : TEMPLATE_FILE);
  let ws;
  if (!project.workbookHash) {
    wb.creator = 'Persian Books-OCR';
    ws = wb.getWorksheet('INVOICE');
    if (!ws || TEMPLATE_COLUMNS.some(([, header], i) => ws.getRow(2).getCell(i + 1).text.trim() !== header)) {
      throw problem('Bundled workbook template headers do not match the expected INVOICE layout.', 500);
    }
    for (const sheet of [...wb.worksheets]) {
      if (sheet.id !== ws.id) wb.removeWorksheet(sheet.id);
    }
    ws.eachRow((row, index) => {
      if (index <= 2) return;
      row.eachCell(cell => { cell.value = null; });
    });
    project.templateVersion = 1;
    project.mapping = Object.fromEntries(TEMPLATE_COLUMNS.map(([key], i) => [key, i + 1]));
    project.sheetName = ws.name;
    project.headerRow = 2;
  } else {
    ws = wb.getWorksheet(project.sheetName);
    if (!ws) throw problem('Selected worksheet no longer exists.', 409);
    validateMapping(project.mapping, ws, project.headerRow);
  }
  let lastRow = project.templateVersion
    ? Math.max(project.headerRow, ...project.records.map(record => record.rowNumber || 0))
    : Math.max(ws.rowCount, project.headerRow);
  if (project.templateVersion) {
    ws.views = ws.views.length ? ws.views.map(view => ({ ...view, rightToLeft: true }))
      : [{ rightToLeft: true, state: 'frozen', ySplit: 2 }];
  }
  const rowNumbers = new Map();
  for (const [index, original] of project.records.entries()) {
    const record = completeRecord(original);
    const rowNumber = record.rowNumber || ++lastRow;
    rowNumbers.set(record.id, rowNumber);
    const values = {
      ...record, number: record.number || String(index + 1), sources: [
        record.importedSources,
        ...(record.imageIds || []).map(id => {
          const image = (project.images || []).find(item => item.id === id);
          return image ? `${image.name} [${image.id}]` : '';
        }),
      ].filter(Boolean).join('; '),
    };
    if (project.templateVersion) {
      values.author = [record.firstName, record.lastName].filter(Boolean).join(' ') || record.author;
      values.printingYear = record.printingYear || record.publicationYear;
      values.edition = normalized(record.edition).match(/چاپ\s+(.+?)(?:\s+(?:بهار|تابستان|پاییز|زمستان|1[34]\d{2})|$)/)?.[1] || record.edition;
      const price = priceInRials(record.priceRials || record.price);
      if (price === null) throw problem(`Invalid price for book ${index + 1}. Enter a whole price in Rials before saving.`);
      values.priceRials = price;
      values.notes = [
        record.notes,
        record.subject ? `موضوع: ${record.subject}` : '',
        record.publicationYear && record.publicationYear !== values.printingYear ? `سال نشر اولیه: ${record.publicationYear}` : '',
        record.price.includes('تومان') ? `قیمت روی کتاب: ${record.price}` : '',
        record.author && (!record.firstName || !record.lastName) ? `پدیدآور (نام تفکیک نشده): ${record.author}` : '',
      ].filter(Boolean).join('\n');
      if (rowNumber > 3) {
        for (let column = 1; column <= TEMPLATE_COLUMNS.length; column++) {
          ws.getRow(rowNumber).getCell(column).style = structuredClone(ws.getRow(3).getCell(column).style);
        }
      }
    }
    for (const [key, column] of Object.entries(project.mapping)) {
      const cell = ws.getRow(rowNumber).getCell(column);
      cell.style = structuredClone(cell.style);
      const value = String(values[key] || '');
      const numeric = project.templateVersion &&
        ['number', 'pages', 'printingYear', 'priceRials', 'volume'].includes(key) &&
        /^\d+$/.test(digits(value)) && Number.isSafeInteger(Number(digits(value)));
      cell.value = numeric ? Number(digits(value)) : value;
      cell.numFmt = numeric ? (key === 'priceRials' ? '#,##0' : '0') : '@';
      cell.alignment = { ...cell.alignment, vertical: 'top', wrapText: true, readingOrder: 'rtl', horizontal: 'right' };
    }
    if (project.templateVersion) {
      ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: Math.max(lastRow, 2), column: TEMPLATE_COLUMNS.length } };
    }
  }
  // Ensure and populate the Transliteration sheet
  let transWs = wb.getWorksheet('Transliteration');
  if (!transWs) {
    transWs = wb.addWorksheet('Transliteration');
  }
  // Right-to-left matching INVOICE sheet, frozen at row 2
  transWs.views = [{ rightToLeft: true, state: 'frozen', ySplit: 2 }];

  // Copy column widths and header rows (Row 1 & Row 2) from ws (INVOICE)
  for (let c = 1; c <= 18; c++) {
    const colWidth = ws.getColumn(c).width;
    if (colWidth) transWs.getColumn(c).width = colWidth;

    // Row 1
    const cell1 = transWs.getRow(1).getCell(c);
    cell1.style = structuredClone(ws.getRow(1).getCell(c).style);
    cell1.value = ws.getRow(1).getCell(c).value;

    // Row 2 (Headers)
    const cell2 = transWs.getRow(2).getCell(c);
    cell2.style = structuredClone(ws.getRow(2).getCell(c).style);
    cell2.value = ws.getRow(2).getCell(c).value;
  }
  transWs.getRow(1).height = ws.getRow(1).height;
  transWs.getRow(2).height = ws.getRow(2).height;

  // Clear any existing data rows past row 2
  transWs.eachRow((row, index) => {
    if (index > 2) {
      row.eachCell(cell => { cell.value = null; });
    }
  });

  // Populate transliterated rows starting at row 3 (matching INVOICE structure)
  for (const [index, original] of project.records.entries()) {
    const record = completeRecord(original);
    const trans = record.titleEn ? record : { ...record, ...transliterateRecord(record) };
    const rowNum = index + 3;
    const row = transWs.getRow(rowNum);

    // Style row from template row 3
    for (let c = 1; c <= 18; c++) {
      row.getCell(c).style = structuredClone(ws.getRow(3).getCell(c).style);
    }

    const price = priceInRials(trans.priceRials || trans.price);
    const transliteratedValues = [
      record.number || (index + 1), // Col 1: #
      trans.lastNameEn || '',        // Col 2: Author Last Name
      trans.firstNameEn || '',       // Col 3: Author First Name
      trans.titleEn || '',           // Col 4: Title
      trans.contributorsEn || '',    // Col 5: Contributors
      trans.placeEn || '',           // Col 6: Place
      trans.publisherEn || '',       // Col 7: Publisher
      trans.printingYear || trans.publicationYear || '', // Col 8: Year
      trans.editionEn || trans.edition || '', // Col 9: Edition
      trans.pages || '',             // Col 10: Pages
      trans.dimensions || '',        // Col 11: Dimensions
      trans.binding || '',           // Col 12: Binding
      trans.volume || '',            // Col 13: VOL
      trans.isbn || '',              // Col 14: ISBN/ISSN
      trans.isbnSet || '',           // Col 15: ISBN (Set)
      trans.barcode || '',           // Col 16: HARVARD BARCODE
      price !== null ? price : '',   // Col 17: Price (Rials)
      [trans.notes, trans.transliterationSource ? ('[' + trans.transliterationSource + ']') : ''].filter(Boolean).join('\n'), // Col 18: Notes
    ];

    transliteratedValues.forEach((val, colIdx) => {
      const colNum = colIdx + 1;
      const cell = row.getCell(colNum);
      const isNumeric = [1, 8, 10, 13, 17].includes(colNum) &&
        /^\d+$/.test(digits(val)) && Number.isSafeInteger(Number(digits(val)));
      cell.value = isNumeric ? Number(digits(val)) : String(val || '');
      cell.numFmt = isNumeric ? (colNum === 17 ? '#,##0' : '0') : '@';
      cell.alignment = { ...cell.alignment, vertical: 'top', wrapText: true, readingOrder: 'rtl', horizontal: 'right' };
    });
  }

  transWs.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: Math.max(project.records.length + 2, 2), column: 18 },
  };
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const temp = path.join(path.dirname(project.workbookPath), `.${randomUUID()}.xlsx.tmp`);
  let backupPath = null;
  try {
    fs.writeFileSync(temp, buffer, { flag: 'wx' });
    if (hash(project.workbookPath) !== project.workbookHash) throw problem('Workbook changed during save. No changes were written.', 409);
    if (project.workbookHash) {
      backupPath = `${project.workbookPath}.${Date.now()}-${randomUUID()}.bak`;
      fs.copyFileSync(project.workbookPath, backupPath, fs.constants.COPYFILE_EXCL);
      fs.renameSync(temp, project.workbookPath);
    } else {
      // COPYFILE_EXCL also prevents overwriting a file created after the hash check.
      fs.copyFileSync(temp, project.workbookPath, fs.constants.COPYFILE_EXCL);
    }
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
  for (const record of project.records) record.rowNumber = rowNumbers.get(record.id);
  project.workbookHash = createHash('sha256').update(buffer).digest('hex');
  return backupPath;
}

module.exports = { problem, workbookPath, hash, inspect, importWorkbook, saveWorkbook, TEMPLATE_FILE };
