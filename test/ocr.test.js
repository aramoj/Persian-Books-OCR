'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const tesseract = require('tesseract.js');

const modelDirectory = path.resolve(__dirname, '..', 'models');
const ocrModule = require.resolve('../src/invoices/ocr');

function loadOcr(t, languages, createWorker) {
  const existsSync = fs.existsSync;
  t.mock.method(fs, 'existsSync', file => {
    if (path.dirname(file) === modelDirectory) {
      return languages.includes(path.basename(file, '.traineddata'));
    }
    return existsSync(file);
  });
  if (createWorker) t.mock.method(tesseract, 'createWorker', createWorker);
  delete require.cache[ocrModule];
  t.after(() => { delete require.cache[ocrModule]; });
  return require(ocrModule);
}

test('OCR readiness requires both local language models', t => {
  const languages = [];
  const ocr = loadOcr(t, languages);
  assert.equal(ocr.ready(), false);
  languages.push('fas');
  assert.equal(ocr.ready(), false);
  languages.push('eng');
  assert.equal(ocr.ready(), true);
});

test('missing models reject before creating an OCR worker', async t => {
  const createWorker = t.mock.fn();
  const ocr = loadOcr(t, [], createWorker);
  await assert.rejects(ocr.recognize(Buffer.alloc(0)), /Run npm run setup:ocr/);
  assert.equal(createWorker.mock.callCount(), 0);
});

test('OCR uses local uncompressed models, runs both passes and terminates', async t => {
  const images = [];
  const progress = [];
  let options;
  const worker = {
    recognize: t.mock.fn(async image => {
      images.push(await sharp(image).metadata());
      options.logger({ status: 'recognizing text', progress: 1 });
      return { data: { text: 'OCR TEST', confidence: 90 } };
    }),
    terminate: t.mock.fn(async () => {}),
  };
  const ocr = loadOcr(t, ['fas', 'eng'], async (languages, mode, config) => {
    assert.deepEqual(languages, ['fas', 'eng']);
    assert.equal(mode, 1);
    options = config;
    return worker;
  });
  const image = await sharp({
    create: { width: 80, height: 60, channels: 3, background: 'white' },
  }).png().toBuffer();
  const result = await ocr.recognize(image, (status, value) => progress.push([status, value]));
  assert.equal(options.langPath, modelDirectory);
  assert.equal(options.gzip, false);
  assert.equal(options.cacheMethod, 'none');
  assert.equal(worker.recognize.mock.callCount(), 2);
  assert.equal(worker.terminate.mock.callCount(), 1);
  assert.ok(images.every(metadata => metadata.format === 'png' && metadata.width === 2400 && metadata.height === 1800));
  assert.deepEqual(progress, [
    ['Pass 1/2: recognizing text', 0.5],
    ['Pass 2/2: recognizing text', 1],
  ]);
  assert.equal(result.text, '=== Adaptive threshold ===\nOCR TEST\n=== Global threshold ===\nOCR TEST');
  assert.equal(result.confidence, 90);
  assert.deepEqual(result.warnings, []);
});

test('OCR recognition failures propagate and terminate the worker', async t => {
  const failure = new Error('Recognition failed');
  const worker = {
    recognize: t.mock.fn(async () => { throw failure; }),
    terminate: t.mock.fn(async () => {}),
  };
  const ocr = loadOcr(t, ['fas', 'eng'], async () => worker);
  const image = await sharp({
    create: { width: 80, height: 60, channels: 3, background: 'white' },
  }).png().toBuffer();
  await assert.rejects(ocr.recognize(image), error => error === failure);
  assert.equal(worker.recognize.mock.callCount(), 1);
  assert.equal(worker.terminate.mock.callCount(), 1);
});

test('OCR pass merge keeps truncated page counts and prefers Persian over Latin noise', async t => {
  const texts = [
    'مشخصات ظاهری : 723ص.\nمشخصات نشر : تهران: سنگلج cold 1404.',
    'مشخصات ظاهری : 3ص.\nمشخصات نشر : تهران: سنگلج قلم، 1404.',
  ];
  let call = 0;
  const worker = {
    recognize: t.mock.fn(async () => ({ data: { text: texts[call++ % 2], confidence: 90 } })),
    terminate: t.mock.fn(async () => {}),
  };
  const ocr = loadOcr(t, ['fas', 'eng'], async () => worker);
  const image = await sharp({ create: { width: 80, height: 60, channels: 3, background: 'white' } }).png().toBuffer();
  const result = await ocr.recognize(image);
  assert.equal(result.fields.pages, '723');
  assert.equal(result.fields.publisher, 'سنگلج قلم');
  assert.ok(result.warnings.some(w => /dropped leading digits/.test(w)));
});

test('OCR automatically detects orientation when initial pass has low confidence', async t => {
  let callIndex = 0;
  const worker = {
    recognize: t.mock.fn(async () => {
      callIndex++;
      // Initial passes at 0 deg: low confidence and no fields
      if (callIndex <= 2) {
        return { data: { text: 'noisy text', confidence: 40 } };
      }
      // Preview calls (270, 90, 180)
      if (callIndex === 3) {
        return { data: { text: 'عنوان : کتاب تست\nشابک : 9789641910190', confidence: 80 } };
      }
      if (callIndex <= 5) {
        return { data: { text: 'noise', confidence: 30 } };
      }
      // Re-run passes at 270 deg
      return { data: { text: 'عنوان : کتاب تست\nشابک : 9789641910190', confidence: 80 } };
    }),
    terminate: t.mock.fn(async () => {}),
  };
  const ocr = loadOcr(t, ['fas', 'eng'], async () => worker);
  const image = await sharp({
    create: { width: 80, height: 60, channels: 3, background: 'white' },
  }).png().toBuffer();
  const result = await ocr.recognize(image);
  assert.equal(result.confidence, 80);
  assert.equal(result.fields.title, 'کتاب تست');
  assert.match(result.warnings[0], /Image automatically rotated by 270°/);
  assert.equal(worker.terminate.mock.callCount(), 1);
});

