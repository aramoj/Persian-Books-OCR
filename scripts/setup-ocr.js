'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const MODEL_DIR = path.join(__dirname, '..', 'models');
const REVISION = 'main';
const HASHES = {
  fas: 'db1c0a91208aff00d3cf1ed2c1d23f76419afd5f024688b4f71adc3f2ce4a505',
  eng: '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
};

function verify(language, buffer) {
  const hash = createHash('sha256').update(buffer).digest('hex');
  if (hash !== HASHES[language]) throw new Error(`Unexpected ${language} model checksum. No model was installed; check the upstream model version.`);
  return hash;
}

async function main() {
  fs.mkdirSync(MODEL_DIR, { recursive: true });
  for (const language of ['fas', 'eng']) {
    const target = path.join(MODEL_DIR, `${language}.traineddata`);
    if (fs.existsSync(target)) {
      verify(language, fs.readFileSync(target));
      console.log(`Already installed: ${language}`);
      continue;
    }
    const url = `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${REVISION}/${language}.traineddata`;
    console.log(`Downloading public OCR model: ${url}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Model download failed: HTTP ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 100000) throw new Error('Downloaded model is unexpectedly small.');
    const hash = verify(language, buffer);
    fs.writeFileSync(target, buffer, { flag: 'wx' });
    console.log(`${language}: ${buffer.length} bytes, SHA-256 ${hash}`);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
