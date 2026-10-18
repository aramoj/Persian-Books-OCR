'use strict';

const childProcess = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

let picking = false;

async function pickPath(mode, initialPath = '') {
  if (!['folder', 'file'].includes(mode)) throw Object.assign(new Error('Choose folder or file browsing.'), { status: 400 });
  if (typeof initialPath !== 'string' || (initialPath && !path.isAbsolute(initialPath))) {
    throw Object.assign(new Error('Enter a full folder/workbook path, or clear the address before browsing.'), { status: 400 });
  }
  if (process.platform !== 'win32') throw new Error('Native file browsing requires the app to run on Windows.');
  if (picking) throw Object.assign(new Error('A Windows selection dialog is already open. Finish or cancel it first.'), { status: 409 });
  picking = true;
  try {
    const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const args = [
      '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(__dirname, '..', '..', 'scripts', 'pick-path.ps1'),
    ];
    const options = {
      windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024,
      env: { ...process.env, PERSIAN_OCR_PICKER_MODE: mode, PERSIAN_OCR_PICKER_PATH: initialPath },
    };
    const stdout = await new Promise((resolve, reject) => {
      childProcess.execFile(executable, args, options, (error, output, stderr) => {
        if (error) {
          reject(new Error(`Windows selection failed: ${stderr.trim() || error.message}`));
          return;
        }
        resolve(output);
      });
    });
    const result = JSON.parse(stdout.replace(/^\uFEFF/, '').trim());
    if (result.cancelled === true && result.path === null) return result;
    if (result.cancelled !== false || typeof result.path !== 'string' || !path.isAbsolute(result.path)) {
      throw new Error('Windows picker returned an invalid selection.');
    }
    const stat = await fs.promises.stat(result.path);
    if (mode === 'folder' ? !stat.isDirectory() : !stat.isFile() || !/\.xlsx$/i.test(result.path)) {
      throw new Error('Choose an existing folder or .xlsx workbook as requested.');
    }
    return result;
  } finally { picking = false; }
}

module.exports = { pickPath };
