'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { createWorker } = require('tesseract.js');
const { FIELDS, extractFields } = require('./schema');

const MODEL_DIR = path.join(__dirname, '..', '..', 'models');
const engine = {
  name: 'Tesseract.js', version: require('tesseract.js/package.json').version,
  languages: ['fas', 'eng'], models: 'tessdata_fast', local: true,
};

function ready() {
  return ['fas', 'eng'].every(language => fs.existsSync(path.join(MODEL_DIR, `${language}.traineddata`)));
}

async function recognize(file, onProgress = () => {}) {
  if (!ready()) throw new Error('Local OCR models are missing. Run npm run setup:ocr and retry.');
  let worker;
  try {
    const base = sharp(file, { limitInputPixels: 40000000 })
      .rotate().resize({ width: 2400, height: 3600, fit: 'inside' }).grayscale();
    const { data: pixels, info } = await base.clone().raw().toBuffer({ resolveWithObject: true });
    const localMean = await base.clone().blur(20).raw().toBuffer();
    const thresholded = Buffer.alloc(pixels.length);
    // Local illumination correction suppresses show-through and curved-page shadows.
    for (let i = 0; i < pixels.length; i++) thresholded[i] = pixels[i] < localMean[i] - 18 ? 0 : 255;
    const adaptive = await sharp(thresholded, {
      raw: { width: info.width, height: info.height, channels: 1 },
    }).png().toBuffer();
    const global = await base.clone().threshold(140).png().toBuffer();
    let pass = 0;
    worker = await createWorker(['fas', 'eng'], 1, {
      langPath: MODEL_DIR, gzip: false, cacheMethod: 'none',
      logger: event => onProgress(`Pass ${pass + 1}/2: ${event.status}`, (pass + (event.progress || 0)) / 2),
    });
    const first = (await worker.recognize(adaptive)).data;
    pass = 1;
    const second = (await worker.recognize(global)).data;
    const fields = extractFields(first.text);
    const alternative = extractFields(second.text);
    const warnings = [];
    for (const [key] of FIELDS) {
      if (!fields[key]) fields[key] = alternative[key];
      else if (alternative[key] && alternative[key] !== fields[key]) {
        warnings.push(`OCR passes disagree on ${key}: "${fields[key]}" / "${alternative[key]}". Review the image.`);
        if (key === 'pages') {
          fields[key] = '';
          warnings.push(`${key} was left blank because the OCR passes disagree. Enter the correct value from the image.`);
        }
      }
    }
    return {
      text: `=== Adaptive threshold ===\n${first.text}\n=== Global threshold ===\n${second.text}`,
      confidence: Math.round((first.confidence + second.confidence) / 2), fields, warnings,
    };
  } finally {
    if (worker) await worker.terminate();
  }
}

module.exports = { engine, ready, recognize };
