'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { completeRecord } = require('./schema');

const DATA_DIR = process.env.INVOICES_DATA_DIR || path.join(
  process.env.LOCALAPPDATA || require('node:os').homedir(), 'PersianBooksInvoices', 'data',
);
const PROJECT_DIR = path.join(DATA_DIR, 'projects');
const IMAGE_DIR = path.join(DATA_DIR, 'images');

function initialize() {
  fs.mkdirSync(PROJECT_DIR, { recursive: true });
  fs.mkdirSync(IMAGE_DIR, { recursive: true });
}

function projectFile(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw Object.assign(new Error('Invalid project ID.'), { status: 400 });
  return path.join(PROJECT_DIR, `${id}.json`);
}

function load(id) {
  const file = projectFile(id);
  if (!fs.existsSync(file)) throw Object.assign(new Error('Project not found.'), { status: 404 });
  const project = JSON.parse(fs.readFileSync(file, 'utf8'));
  project.records = project.records.map(completeRecord);
  return project;
}

function save(project) {
  project.updatedAt = new Date().toISOString();
  const target = projectFile(project.id);
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(project, null, 2), { flag: 'wx' });
    fs.renameSync(temp, target);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
  return project;
}

function list() {
  return fs.readdirSync(PROJECT_DIR).filter(name => name.endsWith('.json')).map(name => {
    const project = load(name.slice(0, -5));
    return {
      id: project.id, name: project.name, workbookPath: project.workbookPath,
      updatedAt: project.updatedAt, recordCount: project.records.length,
    };
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

module.exports = { DATA_DIR, IMAGE_DIR, initialize, load, save, list };
