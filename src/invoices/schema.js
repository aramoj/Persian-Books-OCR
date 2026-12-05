'use strict';

const { randomUUID } = require('node:crypto');

const FIELDS = [
  ['title', 'Title (FA)'], ['author', 'Author (FA)'],
  ['lastName', 'Author last name (FA)'], ['firstName', 'Author first name (FA)'],
  ['contributors', 'Contributors / translator (FA)'],
  ['place', 'Publication place (FA)'], ['publisher', 'Publisher (FA)'],
  ['publicationYear', 'Publication year (Solar Hijri)'],
  ['edition', 'Printing / edition (FA)'], ['printingYear', 'Printing year (Solar Hijri)'],
  ['isbn', 'ISBN'], ['pages', 'Pages'], ['subject', 'Subject (FA)'],
  ['price', 'Price (as printed)'], ['priceRials', 'Price (Rials)'],
  ['dimensions', 'Book size (cm)'], ['binding', 'Binding'],
  ['volume', 'Volume'], ['isbnSet', 'ISBN (Set)'], ['barcode', 'Library barcode'],
  ['notes', 'Notes'],
];
const COLUMNS = [
  ['id', 'Record ID'], ['number', '#'], ...FIELDS,
  ['sources', 'Source images'], ['addedAt', 'Date added'],
];
const TRANSLITERATION_FIELDS = [
  ['titleEn', 'Title (EN)'],
  ['lastNameEn', 'Author last name (EN)'],
  ['firstNameEn', 'Author first name (EN)'],
  ['authorEn', 'Author full name (EN)'],
  ['contributorsEn', 'Contributors (EN)'],
  ['placeEn', 'Publication place (EN)'],
  ['publisherEn', 'Publisher (EN)'],
  ['editionEn', 'Edition (EN)'],
  ['transliterationSource', 'Metadata source'],
];

const TRANSLITERATION_COLUMNS = [
  ['number', '#', 6],
  ['lastNameEn', 'Author Last Name (EN)', 22],
  ['firstNameEn', 'Author First Name (EN)', 20],
  ['titleEn', 'Title (EN)', 42],
  ['contributorsEn', 'Contributors (EN)', 25],
  ['placeEn', 'Place of Publication (EN)', 20],
  ['publisherEn', 'Publisher (EN)', 28],
  ['printingYear', 'Year', 10],
  ['editionEn', 'Edition (EN)', 16],
  ['pages', 'Pages', 10],
  ['dimensions', 'Size (cm)', 12],
  ['binding', 'Binding', 14],
  ['volume', 'VOL', 8],
  ['isbn', 'ISBN/ISSN', 18],
  ['isbnSet', 'ISBN (Set)', 18],
  ['barcode', 'HARVARD BARCODE', 20],
  ['priceRials', 'Price (Rials)', 16],
  ['notes', 'Notes', 30],
];

const TEMPLATE_COLUMNS = [
  ['number', '#'], ['lastName', 'نام خانوادگی سرشناسه'], ['firstName', 'نام سرشناسه'],
  ['title', 'عنوان کتاب'], ['contributors', 'دیگر پدیدآوران'], ['place', 'محل نشر'],
  ['publisher', 'ناشر'], ['printingYear', 'سال چاپ'], ['edition', 'نوبت چاپ'],
  ['pages', 'تعداد صفحه'], ['dimensions', 'اندازه کتاب (سانتی متر)'],
  ['binding', 'نوع جلد'], ['volume', 'VOL'], ['isbn', 'ISBN/ISSN'],
  ['isbnSet', 'ISBN (Set)'], ['barcode', 'HARVARD BARCODE'],
  ['priceRials', 'قیمت (ریال)'], ['notes', 'Notes'],
];

function priceInRials(value) {
  const text = normalized(value).trim();
  if (!text) return '';
  const match = text.match(/^(\d[\d,٬\s]*)\s*(ریال|تومان)?$/);
  if (!match) return null;
  const amount = Number(match[1].replace(/[,٬\s]/g, '')) * (match[2] === 'تومان' ? 10 : 1);
  return Number.isSafeInteger(amount) && amount >= 0 ? String(amount) : null;
}

function authorNames(author, catalogName = '') {
  const catalog = normalized(catalogName || author).trim().replace(/^[\s_:\-–—\.]+/g, '');
  const parts = catalog.split(/[،,»«,:：]/).map(p => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts.slice(2).some(part => !/^[\d\s\-–()قشم.,]+$/.test(digits(part)))) {
    return { lastName: '', firstName: '' };
  }
  const lastName = parts[0].trim();
  let firstName = parts[1].split(/[؛.]|\s+1[34]\d{2}/)[0].trim();
  const full = normalized(author).trim().replace(/[.]$/, '');
  if (!firstName && lastName && full.endsWith(` ${lastName}`)) firstName = full.slice(0, -lastName.length).trim();
  const plausible = name => !name || (/^[\u0600-\u06ff\u200c\s]+$/.test(name) && /[\u0600-\u06ff]{2}/.test(name));
  if (!plausible(lastName) || !plausible(firstName)) return { lastName: '', firstName: '' };
  return { lastName, firstName };
}

function completeRecord(record) {
  const result = { ...Object.fromEntries(FIELDS.map(([key]) => [key, ''])), ...Object.fromEntries(TRANSLITERATION_FIELDS.map(([key]) => [key, ''])), imageIds: [], warnings: [], ...record };
  if (!result.firstName && !result.lastName) {
    const catalog = normalized(result.rawText || '').match(/سرشناسه\s*[:：|]?\s*([^\n]*[^\s\n][^\n]*)/);
    Object.assign(result, authorNames(result.author, catalog?.[1]));
  }
  if (!result.priceRials && result.price) result.priceRials = priceInRials(result.price) || '';
  return result;
}

function digits(value) {
  return String(value).replace(/[\u06f0-\u06f9\u0660-\u0669]/g, ch => (
    String(ch.charCodeAt(0) - (ch <= '\u0669' ? 0x0660 : 0x06f0))
  ));
}

function normalized(value) {
  return digits(value).replace(/\u064a/g, '\u06cc').replace(/\u0643/g, '\u06a9')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
}

function validIsbn(value) {
  const s = digits(value).replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{13}$/.test(s)) {
    return [...s].reduce((sum, ch, i) => sum + Number(ch) * (i % 2 ? 3 : 1), 0) % 10 === 0;
  }
  if (/^\d{9}[\dX]$/.test(s)) {
    return [...s].reduce((sum, ch, i) => sum + (ch === 'X' ? 10 : Number(ch)) * (10 - i), 0) % 11 === 0;
  }
  return false;
}

function blankRecord(imageIds = []) {
  return {
    id: randomUUID(), ...Object.fromEntries(FIELDS.map(([key]) => [key, ''])),
    imageIds, addedAt: new Date().toISOString(), rawText: '', warnings: [],
  };
}

function extractFields(text) {
  const result = Object.fromEntries(FIELDS.map(([key]) => [key, '']));
  const lines = normalized(text).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const labels = [
    ['title', /عنوان\s*(?:و\s*نام\s*پدیدآور)?\s*[:：|]\s*(.*[\u0600-\u06ffA-Za-z].*)/],
    ['title', /(?:عن.ان\s*(?:و|او)?\s*)?نام\s*پدیدآور\s*[:：|]?\s*(.*[\u0600-\u06ffA-Za-z].*)/],
    ['author', /سرشناسه\s*[:：|]?\s*(.*[\u0600-\u06ffA-Za-z].*)/],
    ['publisher', /ناشر\s*[:：|]\s*(.+)/],
    ['subject', /موضوع\s*[:：|+]?\s*(.*[\u0600-\u06ffA-Za-z].*)/],
    ['contributors', /(?:مترجم|ترجمه)\s*[:：|]\s*(.+)/],
    ['pages', /(?:مشخصات\s*ظاهری)\s*[:：|]?\s*(\d+)/],
    ['pages', /(?:تعداد\s*صفحه|صفحات)\s*[:：]\s*(\d+)/],
    ['dimensions', /(?:اندازه(?:\s*کتاب)?|قطع)\s*[:：]\s*([\d.]+\s*(?:[×x*]\s*[\d.]+)?)\s*(?:سانتی.?متر|cm)/i],
    ['binding', /(?:نوع\s*جلد|جلد)\s*[:：]\s*(سخت|نرم|شومیز|گالینگور|hardcover|softcover)/i],
    ['volume', /(?:جلد|VOL)\s*[:：]\s*(\d+)/i],
  ];
  for (const line of lines) {
    for (const [key, expression] of labels) {
      const match = line.match(expression);
      if (match && !result[key]) result[key] = match[1].trim().replace(/^[\s_:：|\-–—.+]+/, '').trim();
    }
    const publication = line.match(/مشخصات\s*نشر\s*[:：|]?\s*(.+)/);
    const publicationYear = line.match(/(?<!\d)1[34]\d{2}(?!\d)/);
    if (publication && publicationYear && (!result.publicationYear || /[A-Za-z]/.test(result.publisher))) {
      const parts = publication[1].replace(/^[\s_:\-–—.|]+/, '').match(/^([^:：]+)[:：]\s*([^،,.»:：]+)/);
      if (parts) {
        result.place = parts[1].trim().replace(/^[\s_:\-–—.*؛;|]+/g, '');
        result.publisher = parts[2].replace(/\s*\d+\s*$/, '').trim();
        result.publicationYear = publicationYear[0];
      }
    }
    if (/چاپ\s*(?:اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم|یازدهم|دوازدهم|سیزدهم|چهاردهم|پانزدهم|شانزدهم|هفدهم|هجدهم|نوزدهم|بیستم|\d+)/.test(line)) {
      result.edition = line.slice(line.indexOf('چاپ'));
      const years = line.match(/\b1[34]\d{2}\b/g);
      if (years) result.printingYear = years.at(-1);
    }
    const price = line.match(/(\d[\d,٬]*)\s*(ریال|تومان)/);
    if (price) result.price = `${price[1]} ${price[2]}`;
    const labeledPrice = line.match(/قیمت\s*(?:[（(]\s*(ریال|تومان)\s*[）)])?\s*[:：]\s*(\d[\d,٬]*)\s*(ریال|تومان)?/);
    if (labeledPrice) result.price = `${labeledPrice[2]} ${labeledPrice[3] || labeledPrice[1] || 'ریال'}`;
    if (!result.pages) {
      const pages = line.match(/(?:^|\s)(\d+)\s*(?:ص[.،]?(?:\s|$)|صفحه)/);
      if (pages) result.pages = pages[1];
    }
    const dimensions = line.match(/(\d+(?:[./]\d+)?(?:\s*[×x*]\s*\d+(?:[./]\d+)?)?)\s*سانتی[\u200c -]?متر/);
    if (dimensions && !result.dimensions) result.dimensions = dimensions[1];
    const setIsbn = line.match(/(?:شابک\s*(?:دوره|مجموعه)|ISBN\s*\(Set\))\s*[:：]\s*([\dX -]+)/i);
    if (setIsbn && validIsbn(setIsbn[1])) result.isbnSet = setIsbn[1].trim();
    const barcode = line.match(/(?:HARVARD\s*BARCODE|بارکد\s*کتابخانه)\s*[:：]\s*(\d+)/i);
    if (barcode) result.barcode = barcode[1];
  }
  if (/[/|]/.test(result.title)) {
    const [title, responsibility] = result.title.split(/[/|]/);
    result.title = title.trim();
    if (responsibility) {
      result.author = responsibility.split(/[.؛!;]|\s+به\s+(?:اهتمام|کوشش)|\s+ترجمه/)[0]
        .replace(/^\s*(?:نویسنده|نوشته|سروده|تالیف|تألیف|گردآورنده)\s*/, '').trim();
    }
  }
  result.title = result.title.split(/\s*؛\s*(?=به\s+(?:کوشش|اهتمام)|ترجمه|گردآوری|تصحیح)/)[0].replace(/^[\s_:：|\-–—.]+/, '').trim();
  const candidates = lines.flatMap(line => line.match(/(?<!\d)97[89](?:[\s-]*\d){10}(?!\d)/g) || []);
  const tenDigit = lines.filter(line => /شاب[کك]|ISBN/i.test(line))
    .flatMap(line => line.match(/(?<!\d)(?:\d[-\s]*){9}[\dX](?!\d)/g) || []);
  const isbn = [...candidates, ...tenDigit].map(s => s.trim()).find(validIsbn);
  if (isbn) result.isbn = isbn.replace(/\s/g, '');
  const catalog = lines.map(line => line.match(/سرشناسه\s*[:：|]?\s*(.*[\u0600-\u06ff].*)/)).find(Boolean);
  Object.assign(result, authorNames(result.author, catalog?.[1]));
  if (catalog && result.author === catalog[1].trim().replace(/^[\s_:：|\-–—.+]+/, '').trim()
    && result.firstName && result.lastName) {
    result.author = `${result.firstName} ${result.lastName}`;
  }
  result.priceRials = priceInRials(result.price) || '';
  return result;
}

function warningsFor(record, records = []) {
  const warnings = [...(record.warnings || [])];
  if (!record.title.trim()) warnings.push('Title is missing. Review the image and enter it manually.');
  if (record.isbn && !validIsbn(record.isbn)) warnings.push('ISBN checksum is invalid. Check the image.');
  if (!record.firstName?.trim() || !record.lastName?.trim()) warnings.push('Author first/last name is incomplete. Enter the catalog name parts manually; the app does not guess name boundaries.');
  if (record.priceRials && priceInRials(record.priceRials) === null) warnings.push('Price in Rials is invalid. Enter a whole amount; no currency conversion is guessed.');
  if (record.pages && !/^\d+$/.test(digits(record.pages).trim())) warnings.push('Page count is not a whole number. Review the source image.');
  const isbn = digits(record.isbn).replace(/[\s-]/g, '');
  const duplicate = records.find(other => other.id !== record.id && (
    (isbn && digits(other.isbn).replace(/[\s-]/g, '') === isbn) ||
    (record.title.trim() && record.author.trim() &&
      normalized(other.title).trim() === normalized(record.title).trim() &&
      normalized(other.author).trim() === normalized(record.author).trim())
  ));
  if (duplicate) warnings.push('Possible duplicate book. Check title, author, ISBN and printing before saving.');
  return [...new Set(warnings)];
}

module.exports = {
  FIELDS, COLUMNS, TEMPLATE_COLUMNS, TRANSLITERATION_FIELDS, TRANSLITERATION_COLUMNS, digits, normalized, validIsbn, blankRecord,
  extractFields, warningsFor, priceInRials, authorNames, completeRecord,
};

