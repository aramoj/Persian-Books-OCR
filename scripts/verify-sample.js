'use strict';

const assert = require('node:assert/strict');
const { recognize, engine } = require('../src/invoices/ocr');

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('Usage: node scripts\\verify-sample.js "full path to Book 1.jpg"');
  const result = await recognize(file);
  const expected = {
    title: 'کارت پستال', author: 'روح‌انگیز شریفیان',
    firstName: 'روح‌انگیز', lastName: 'شریفیان',
    place: 'تهران', publisher: 'مروارید',
    publicationYear: '1387', printingYear: '1390', isbn: '978-964-191-019-0',
  };
  for (const [field, value] of Object.entries(expected)) assert.equal(result.fields[field], value, field);
  console.log(JSON.stringify({
    engine, verifiedFields: expected, engineConfidence: result.confidence,
    warnings: result.warnings,
    note: 'Page count, price and other unverified fields still require human review.',
  }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
