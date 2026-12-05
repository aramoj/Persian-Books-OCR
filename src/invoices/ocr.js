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
    let pass = 0;
    worker = await createWorker(['fas', 'eng'], 1, {
      langPath: MODEL_DIR, gzip: false, cacheMethod: 'none',
      logger: event => onProgress(`Pass ${pass + 1}/2: ${event.status}`, (pass + (event.progress || 0)) / 2),
    });

    async function processAtAngle(angle) {
      let basePipeline = sharp(file, { limitInputPixels: 40000000 }).rotate();
      if (angle) basePipeline = basePipeline.rotate(angle);
      const base = basePipeline.resize({ width: 2400, height: 3600, fit: 'inside' }).grayscale();
      const { data: pixels, info } = await base.clone().raw().toBuffer({ resolveWithObject: true });
      const localMean = await base.clone().blur(20).raw().toBuffer();
      const thresholded = Buffer.alloc(pixels.length);
      // Local illumination correction suppresses show-through and curved-page shadows.
      for (let i = 0; i < pixels.length; i++) thresholded[i] = pixels[i] < localMean[i] - 18 ? 0 : 255;
      const adaptive = await sharp(thresholded, {
        raw: { width: info.width, height: info.height, channels: 1 },
      }).withMetadata({ density: 300 }).png().toBuffer();
      const global = await base.clone().threshold(140).withMetadata({ density: 300 }).png().toBuffer();

      pass = 0;
      const first = (await worker.recognize(adaptive)).data;
      pass = 1;
      const second = (await worker.recognize(global)).data;
      const fields = extractFields(first.text);
      const alternative = extractFields(second.text);
      const warnings = [];
      for (const [key] of FIELDS) {
        if (!fields[key]) fields[key] = alternative[key];
        else if (alternative[key] && alternative[key] !== fields[key]) {
          if (key !== 'isbn' && /[A-Za-z]/.test(fields[key]) && /[\u0600-\u06ff]/.test(alternative[key]) && !/[A-Za-z]/.test(alternative[key])) {
            [fields[key], alternative[key]] = [alternative[key], fields[key]];
          }
          warnings.push(`OCR passes disagree on ${key}: "${fields[key]}" / "${alternative[key]}". Review the image.`);
          if (key === 'pages') {
            const [a, b] = [fields[key], alternative[key]].sort((x, y) => y.length - x.length);
            if (a.endsWith(b)) {
              fields[key] = a;
              warnings.push(`pages: one OCR pass dropped leading digits; using ${a}. Confirm from the image.`);
            } else {
              fields[key] = '';
              warnings.push(`${key} was left blank because the OCR passes disagree. Enter the correct value from the image.`);
            }
          }
        }
      }
      const fieldCount = Object.values(fields).filter(v => v && v.trim()).length;
      const confidence = Math.round((first.confidence + second.confidence) / 2);
      const persianChars = ((first.text + second.text).match(/[\u0600-\u06FF]/g) || []).length;
      return {
        text: `=== Adaptive threshold ===\n${first.text}\n=== Global threshold ===\n${second.text}`,
        confidence, fields, warnings, fieldCount, persianChars,
        score: fieldCount * 100 + persianChars + confidence,
      };
    }

    let result = await processAtAngle(0);
    // Auto-detect orientation if upright pass yielded no fields or low confidence
    const needsRotation = !(result.confidence >= 75 || (result.fieldCount >= 2 && result.confidence >= 55));
    if (needsRotation) {
      let bestAngle = 0;
      let maxScore = result.score;
      for (const angle of [270, 90, 180]) {
        let thumbPipeline = sharp(file, { limitInputPixels: 40000000 }).rotate();
        if (angle) thumbPipeline = thumbPipeline.rotate(angle);
        const thumb = await thumbPipeline.resize({ width: 800, height: 1200, fit: 'inside' }).withMetadata({ density: 300 }).png().toBuffer();
        const res = (await worker.recognize(thumb)).data;
        const f = extractFields(res.text);
        const fc = Object.values(f).filter(v => v && v.trim()).length;
        const pc = (res.text.match(/[\u0600-\u06FF]/g) || []).length;
        const s = fc * 100 + pc + (res.confidence || 0);
        if (s > maxScore) {
          maxScore = s;
          bestAngle = angle;
        }
      }
      if (bestAngle !== 0) {
        result = await processAtAngle(bestAngle);
        result.warnings.unshift(`Image automatically rotated by ${bestAngle}° for optimal Persian OCR alignment.`);
      }
    }

    return {
      text: result.text,
      confidence: result.confidence,
      fields: result.fields,
      warnings: result.warnings,
    };
  } finally {
    if (worker) await worker.terminate();
  }
}

module.exports = { engine, ready, recognize };
