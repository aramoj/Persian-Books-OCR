'use strict';

const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');

async function cleanTemplate(file) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  for (const sheet of [...workbook.worksheets]) {
    if (sheet.name !== 'INVOICE') workbook.removeWorksheet(sheet.id);
  }
  const sheet = workbook.getWorksheet('INVOICE');
  if (!sheet) throw new Error('Release template must have an INVOICE worksheet.');
  sheet.eachRow({ includeEmpty: true }, (row, index) => {
    if (index > 2) row.eachCell({ includeEmpty: true }, cell => { cell.value = null; cell.note = undefined; });
  });
  workbook.creator = 'Persian Books-OCR';
  workbook.lastModifiedBy = 'Persian Books-OCR';
  workbook.company = '';
  workbook.created = new Date('2026-01-01T00:00:00Z');
  workbook.modified = workbook.created;
  await workbook.xlsx.writeFile(file);
}

function collectLicenses(root) {
  const destination = path.join(root, 'licenses');
  fs.mkdirSync(destination, { recursive: true });
  const inventory = [];
  function visitModules(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const folder = path.join(directory, entry.name);
      if (entry.name.startsWith('@')) { visitModules(folder); continue; }
      const manifest = path.join(folder, 'package.json');
      if (!fs.existsSync(manifest)) continue;
      const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      const relative = path.relative(root, folder);
      inventory.push({ name: pkg.name, version: pkg.version, license: pkg.license || 'SEE PACKAGE NOTICES', path: relative });
      const target = path.join(destination, 'npm', relative.slice('node_modules'.length + 1));
      fs.mkdirSync(target, { recursive: true });
      for (const filename of fs.readdirSync(folder)) {
        if (/^(licen[cs]e|copying|notice|authors|copyright|third.party)/i.test(filename) &&
            fs.statSync(path.join(folder, filename)).isFile()) {
          fs.copyFileSync(path.join(folder, filename), path.join(target, filename));
        }
      }
      if (pkg.name === '@img/sharp-win32-x64') {
        fs.copyFileSync(path.join(folder, 'README.md'), path.join(target, 'README.md'));
        fs.copyFileSync(path.join(folder, 'versions.json'), path.join(target, 'versions.json'));
      }
      const nested = path.join(folder, 'node_modules');
      if (fs.existsSync(nested)) visitModules(nested);
    }
  }
  visitModules(path.join(root, 'node_modules'));
  fs.writeFileSync(path.join(destination, 'npm-inventory.json'), JSON.stringify(inventory, null, 2) + '\n');
}

async function main() {
  const [mode, target] = process.argv.slice(2);
  if (!target) throw new Error('Provide template or payload path.');
  if (mode === 'template') await cleanTemplate(path.resolve(target));
  else if (mode === 'licenses') collectLicenses(path.resolve(target));
  else throw new Error('Choose template or licenses mode.');
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { cleanTemplate, collectLicenses };
