'use strict';

const $ = id => document.getElementById(id);
const SUMMARY_FIELDS = [
  ['lastName', 'Last name'], ['firstName', 'First name'], ['title', 'Title'], ['publisher', 'Publisher'],
  ['publicationYear', 'Publication year'], ['pages', 'Pages'], ['priceRials', 'Price (Rials)'],
];
let config;
let project;
let savedWorkbooks = [];
let inspection;
let inspectedPath;
let inspectedRow;
let dirty = false;
let working = false;
let polling = false;
let cameraStream;
let cameraRequest = 0;
let capturing = false;
let barcodeInterval = null;
let detectedBarcode = null;
let barcodeDetector = null;
if (typeof BarcodeDetector !== 'undefined') {
  try {
    barcodeDetector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128'] });
  } catch (_) {}
}

function message(text, error = false) {
  $('message').textContent = text;
  $('message').className = error ? 'error' : '';
  $('message').setAttribute('role', error ? 'alert' : 'status');
  $('message').hidden = false;
}

async function api(url, options = {}) {
  const headers = { 'X-App-Token': config?.token, ...options.headers };
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  const response = await fetch(url, { ...options, headers });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
  return result;
}

function busy(value) {
  working = value;
  document.querySelectorAll('button, input, textarea, select').forEach(control => { control.disabled = value; });
  updateCameraControls();
}

function action(id, handler, eventName = 'click') {
  const el = $(id);
  if (!el) return;
  el.addEventListener(eventName, async event => {
    event.preventDefault();
    try { await handler(event); }
    catch (error) { console.error(error); message(error.message, true); }
  });
}

async function operation(handler) {
  if (working) throw new Error('Please wait until the current upload, OCR or save finishes.');
  busy(true);
  try { return await handler(); }
  finally { busy(false); }
}

function show(id) {
  closeCamera();
  for (const section of ['newWorkbook', 'openWorkbook', 'workspace']) $(section).hidden = section !== id;
}

const TABS = ['ocr', 'search', 'results', 'trans'];

function switchTab(id) {
  for (const tab of TABS) {
    const active = tab === id;
    const panel = $(`${tab}Panel`);
    const btn = $(`${tab}Tab`);
    if (panel) panel.hidden = !active;
    if (btn) {
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    }
  }
}

async function saveEdits() {
  if (!project || !dirty) return;
  project = await api(`/api/projects/${project.id}/records`, {
    method: 'PUT', body: { records: project.records },
  });
  dirty = false;
  $('saveState').textContent = 'Edits saved locally. Choose Save Excel to update the workbook.';
}

async function listWorkbooks() {
  savedWorkbooks = await api('/api/projects');
  renderWorkbooks();
}

async function showOpenWorkbook() {
  $('openPath').value = '';
  inspection = null;
  $('mappingForm').hidden = true;
  show('openWorkbook');
  await listWorkbooks();
}

function renderWorkbooks() {
  const query = $('openPath').value.trim().toLocaleLowerCase();
  const matches = savedWorkbooks.filter(item => `${item.name} ${item.workbookPath}`.toLocaleLowerCase().includes(query));
  $('workbookList').replaceChildren();
  if (!matches.length) $('workbookList').textContent = 'No matching saved workbooks. Browse to an existing .xlsx file or create a new workbook.';
  for (const item of matches) {
    const button = document.createElement('button');
    button.textContent = `${item.name} — ${item.recordCount} records — ${item.workbookPath}`;
    button.addEventListener('click', () => {
      resumeOrInspect(item.workbookPath).catch(error => message(error.message, true));
    });
    $('workbookList').append(button);
  }
}

async function openProject(value) {
  project = value;
  dirty = false;
  renderProject();
  show('workspace');
  switchTab(project.images.some(image => image.status !== 'done') || !project.records.length ? 'ocr' : 'results');
  const job = await api(`/api/projects/${project.id}/job`);
  if (job.status === 'running') {
    setTimeout(() => { watchJob().catch(error => message(error.message, true)); }, 0);
  }
}

async function resumeOrInspect(file, headerRow = 1) {
  await operation(async () => {
    await saveEdits();
    const result = await api('/api/workbooks/resume', { method: 'POST', body: { path: file } });
    if (result.project) {
      await openProject(result.project);
      message('Workbook reopened with its saved images, OCR and edits.');
      return;
    }
    inspection = await api('/api/workbooks/inspect', { method: 'POST', body: { path: file, headerRow } });
    inspectedPath = file;
    inspectedRow = inspection.headerRow;
    $('sheet').replaceChildren(...inspection.sheets.map(sheet => new Option(sheet.name, sheet.name)));
    renderMapping();
    $('mappingForm').hidden = false;
    message('Review the worksheet and column mapping to open this workbook.');
  });
}

async function queueFiles(files, group = $('groupImages').checked) {
  const incoming = [...files];
  if (!incoming.length) return;
  if (!project) throw new Error('Create or open a workbook before adding images.');
  if (incoming.length > 20) throw new Error('Choose at most 20 images at a time. You can add another batch afterward.');
  if (incoming.some(file => !/\.(jpe?g|png|webp)$/i.test(file.name) || file.size > 20 * 1024 * 1024)) {
    throw new Error('Use JPG, PNG or WebP images under 20 MB each. No images from this selection were added.');
  }
  await operation(async () => {
    message(`Adding ${incoming.length} image(s) to the OCR queue…`);
    await saveEdits();
    const body = new FormData();
    for (const file of incoming) body.append('files', file);
    body.append('group', String(group));
    project = await api(`/api/projects/${project.id}/images`, { method: 'POST', body });
    $('groupImages').checked = false;
    renderProject();
    switchTab('ocr');
    message(`${incoming.length} image(s) automatically added and saved in the OCR queue. Choose Process OCR queue when ready.`);
  });
}

function updateCameraControls() {
  $('capturePhoto').disabled = working || capturing || !cameraStream || !$('cameraPreview').videoWidth;
  $('cameraDevice').disabled = working || capturing || !cameraStream;
  $('closeCamera').disabled = capturing;
}

function stopCamera() {
  if (barcodeInterval) { clearInterval(barcodeInterval); barcodeInterval = null; }
  detectedBarcode = null;
  const banner = $('barcodeBanner');
  if (banner) banner.hidden = true;
  cameraRequest++;
  if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
  cameraStream = null;
  $('cameraPreview').srcObject = null;
  updateCameraControls();
}

function closeCamera() {
  stopCamera();
  if ($('cameraDialog').open) $('cameraDialog').close();
}

async function startCamera(deviceId) {
  stopCamera();
  const request = cameraRequest;
  $('cameraStatus').textContent = 'Waiting for camera access…';
  $('retryCamera').hidden = true;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is unavailable. Open the app at http://127.0.0.1:3001 in a browser with camera support.');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
        width: { ideal: 2560 }, height: { ideal: 1920 },
      },
    });
    if (request !== cameraRequest || !$('cameraDialog').open) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    cameraStream = stream;
    const preview = $('cameraPreview');
    preview.srcObject = stream;
    await preview.play();
    if (request !== cameraRequest) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (request !== cameraRequest) return;
    $('cameraDevice').replaceChildren(...devices.filter(device => device.kind === 'videoinput')
      .map((device, index) => new Option(device.label || `Camera ${index + 1}`, device.deviceId)));
    $('cameraDevice').value = stream.getVideoTracks()[0].getSettings().deviceId || '';
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (cameraStream !== stream) return;
      stopCamera();
      $('cameraStatus').textContent = 'Camera disconnected. Reconnect it and choose Retry camera.';
      $('retryCamera').hidden = false;
      message('Camera disconnected. Reconnect it and try again.', true);
    });
    $('cameraStatus').textContent = 'Camera ready. Capture each page to add it to the OCR queue.';
    if (barcodeDetector) {
      barcodeInterval = setInterval(async () => {
        if (!cameraStream || !$('barcodeMode')?.checked || capturing) return;
        try {
          const preview = $('cameraPreview');
          if (!preview || !preview.videoWidth) return;
          const barcodes = await barcodeDetector.detect(preview);
          if (barcodes.length) {
            const raw = barcodes[0].rawValue;
            if (/^97[89]d{10}$/.test(raw) || barcodes[0].format === 'ean_13') {
              detectedBarcode = raw;
              $('barcodeText').textContent = `ISBN Barcode Detected: ${raw}`;
              $('barcodeBanner').hidden = false;
            }
          }
        } catch (_) {}
      }, 500);
    }
    updateCameraControls();
  } catch (error) {
    if (request !== cameraRequest) return;
    stopCamera();
    const explanations = {
      NotAllowedError: 'Camera permission was denied. Allow camera access in your browser or Windows privacy settings, then retry.',
      NotFoundError: 'No camera was found. Connect a camera, then retry.',
      NotReadableError: 'The camera could not be started. Close other apps using it and check Windows camera privacy settings.',
      OverconstrainedError: 'The selected camera is unavailable. Choose Retry camera to use the default camera.',
    };
    const detail = explanations[error.name] || `Camera failed: ${error.message}`;
    $('cameraStatus').textContent = detail;
    $('retryCamera').hidden = false;
    throw new Error(detail, { cause: error });
  }
}

async function capturePhoto() {
  if (working || capturing || !cameraStream) throw new Error('Wait until the camera is ready and the current upload finishes.');
  const preview = $('cameraPreview');
  if (!preview.videoWidth || !preview.videoHeight) throw new Error('The camera has not produced an image yet. Wait a moment and try again.');
  capturing = true;
  updateCameraControls();
  try {
    const canvas = document.createElement('canvas');
    canvas.width = preview.videoWidth;
    canvas.height = preview.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot capture camera images.');
    context.drawImage(preview, 0, 0);
    const blob = await new Promise((resolve, reject) => canvas.toBlob(
      image => image ? resolve(image) : reject(new Error('Camera image could not be encoded. Try again.')), 'image/jpeg', 0.95));
    const file = new File([blob], `camera-${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`, { type: 'image/jpeg' });
    await queueFiles([file], false);
    $('cameraStatus').textContent = `Photo saved to OCR queue (${project.images.filter(image => image.status !== 'done').length} pending). Ready for the next photo.`;
  } catch (error) {
    $('cameraStatus').textContent = `Photo was not added: ${error.message}`;
    throw error;
  } finally {
    capturing = false;
    updateCameraControls();
  }
}

function externalLink(url, text, icon) {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.title = text;
  link.setAttribute('aria-label', text);
  link.className = 'source-icon';
  const image = document.createElement('img');
  image.src = `/icons/${icon}.png`;
  image.alt = '';
  image.width = 28;
  image.height = 28;
  link.append(image);
  return link;
}

function fieldInput(record, key, name) {
  const input = document.createElement(key === 'notes' || key === 'edition' ? 'textarea' : 'input');
  input.value = record[key];
  input.dir = 'auto';
  input.maxLength = 20000;
  if (key === 'priceRials') {
    input.placeholder = 'Rials or amount تومان';
    input.title = 'Numbers alone are Rials. Include تومان to convert the entered amount × 10 when saving.';
  }
  input.setAttribute('aria-label', `${name} — book ${project.records.indexOf(record) + 1}`);
  input.addEventListener('input', () => {
    record[key] = input.value;
    dirty = true;
    $('saveState').textContent = 'Unsaved edits. Save edits or Save Excel to keep them.';
  });
  return input;
}

function editMore(record) {
  $('editorTitle').textContent = `More fields — ${record.title || 'Untitled book'}`;
  $('editorFields').replaceChildren();
  for (const [key, name] of config.fields.filter(([key]) => !SUMMARY_FIELDS.some(([field]) => field === key))) {
    const label = document.createElement('label');
    label.append(document.createTextNode(name), fieldInput(record, key, name));
    if (project.workbookHash && !project.mapping[key]) {
      const note = document.createElement('small');
      note.textContent = 'Saved OCR data only — not mapped to Excel';
      label.append(note);
    }
    $('editorFields').append(label);
  }
  $('recordEditor').showModal();
}


async function lookupAllIsbns() {
  if (!project || !project.records.length) return;
  await operation(async () => {
    await saveEdits();
    const records = [...project.records];
    const failed = [];
    for (const [index, record] of records.entries()) {
      message(`Looking up book ${index + 1} of ${records.length}…`);
      try {
        project = await api(`/api/projects/${project.id}/records/${encodeURIComponent(record.id)}/lookup`, { method: 'POST' });
        renderProject();
      } catch (error) {
        console.error(error);
        failed.push(index + 1);
      }
    }
    message(failed.length
      ? `Looked up ${records.length - failed.length} of ${records.length} books. Lookup failed for book ${failed.join(', ')}; try those rows again.`
      : `Looked up all ${records.length} books.`, failed.length > 0);
  });
}

async function useScannedBarcode() {
  if (!detectedBarcode || !project) return;
  const isbn = detectedBarcode;
  await operation(async () => {
    message(`Looking up ISBN ${isbn} from scanned barcode…`);
    const enriched = await api('/api/barcode/lookup', {
      method: 'POST',
      body: JSON.stringify({ isbn }),
      headers: { 'Content-Type': 'application/json' },
    });
    const newRecord = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'rec-' + Date.now(),
      title: enriched.title || '',
      author: enriched.author || '',
      lastName: enriched.lastName || '',
      firstName: enriched.firstName || '',
      publisher: enriched.publisher || '',
      place: enriched.place || '',
      isbn: isbn,
      barcode: isbn,
      pages: enriched.pages || '',
      titleEn: enriched.titleEn || '',
      lastNameEn: enriched.lastNameEn || '',
      firstNameEn: enriched.firstNameEn || '',
      authorEn: enriched.authorEn || '',
      publisherEn: enriched.publisherEn || '',
      placeEn: enriched.placeEn || '',
      transliterationSource: enriched.transliterationSource || 'Barcode Scan',
      openLibraryUrl: enriched.openLibraryUrl || '',
      imageIds: [],
      warnings: [],
      rawText: `Scanned via camera barcode: ${isbn}`,
    };
    project = await api(`/api/projects/${encodeURIComponent(project.id)}/records`, { method: 'POST', body: JSON.stringify(newRecord), headers: { 'Content-Type': 'application/json' } });
    renderProject();
    $('barcodeBanner').hidden = true;
    message(`Added book from barcode ${isbn}.`);
    switchTab('trans');
    closeCamera();
  });
}

function sourceClass(src) {
  return src.includes('Open Library') ? 'openlibrary' : src.includes('Google Books') ? 'googlebooks' : src.includes('ketab') ? 'ketab' : 'alalc';
}

let searchSequence = 0;
let searchTimer = null;
const SEARCH_IDLE_DELAY_MS = 10000;

function searchStatus(text, error = false, loading = false) {
  $('bookSearchStatus').textContent = text;
  $('bookSearchStatus').classList.toggle('error', error);
  $('bookSearchStatus').classList.toggle('loading', loading);
}

function selectSearchQuery() {
  $('bookQuery').focus();
  $('bookQuery').select();
}

function scheduleBookSearch() {
  clearTimeout(searchTimer);
  searchSequence++;
  $('bookResults').replaceChildren();
  $('bookResults').hidden = true;
  $('searchBadge').textContent = 0;
  if ($('bookQuery').value.trim().length < 2) {
    searchStatus('Type at least 2 characters of a title, author or ISBN.');
    return;
  }
  searchStatus('Search starts after 10 seconds without changes. Press Enter or Search to run now.');
  searchTimer = setTimeout(() => { void searchBooks(); }, SEARCH_IDLE_DELAY_MS);
}

async function searchBooks() {
  clearTimeout(searchTimer);
  const query = $('bookQuery').value.trim();
  const type = $('bookSearchType').value;
  const sequence = ++searchSequence;
  $('bookResults').replaceChildren();
  $('bookResults').hidden = true;
  $('searchBadge').textContent = 0;
  if (query.length < 2) {
    searchStatus('Type at least 2 characters of a title, author or ISBN.');
    return;
  }
  searchStatus(`Searching Open Library, Google Books and ketab.ir for “${query}”…`, false, true);
  try {
    const response = await api(`/api/books/search?q=${encodeURIComponent(query)}&type=${encodeURIComponent(type)}`);
    if (sequence !== searchSequence) return;
    renderSearchResults(response);
    selectSearchQuery();
  } catch (error) {
    if (sequence !== searchSequence) return;
    $('bookResults').hidden = true;
    $('searchBadge').textContent = 0;
    searchStatus(`Search failed: ${error.message}`, true);
  }
}

function renderSearchResults({ results, sources, type }) {
  const summary = sources.map(source => source.ok ? `${source.name}: ${source.count}` : `${source.name}: unavailable (${source.error})`).join(' · ');
  searchStatus(results.length
    ? `${results.length} suggestion(s)${type === 'isbn' ? ' for ISBN' : ''} — ${summary}. Choose where to add a book.`
    : `No books found — ${summary}. Try another spelling, the Persian title, or search by ISBN.`, !sources.some(source => source.ok));
  $('bookResults').replaceChildren();
  for (const result of results) {
    const li = document.createElement('li');
    const info = document.createElement('div');
    info.className = 'result-info';
    const title = document.createElement('div');
    title.className = 'result-title';
    title.dir = 'auto';
    title.textContent = [result.title, result.subtitle].filter(Boolean).join(': ');
    const meta = document.createElement('div');
    meta.className = 'result-meta';
    meta.dir = 'auto';
    const badge = document.createElement('span');
    badge.className = `source-badge ${sourceClass(result.source)}`;
    badge.textContent = result.source;
    const details = [
      result.author || (result.source === 'ketab.ir' ? 'Author added from ketab.ir on selection' : ''),
      result.publisher, result.place, result.edition, result.year,
      result.pages && `${result.pages} pages`, result.isbn && `ISBN ${result.isbn}`,
    ].filter(Boolean).join(' · ');
    meta.append(badge, document.createTextNode(` ${details}`));
    if (result.url) {
      const link = document.createElement('a');
      link.href = result.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'View ↗';
      link.title = `Open this book on ${result.source}`;
      meta.append(link);
    }
    info.append(title, meta);
    const actions = document.createElement('div');
    actions.className = 'result-actions';
    for (const [target, label] of [['book', 'Add to Book table'], ['trans', 'Add to Transliteration']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn-small';
      button.textContent = label;
      button.addEventListener('click', () => {
        addSearchResult(result, target, actions)
          .catch(error => { console.error(error); message(error.message, true); })
          .finally(selectSearchQuery);
      });
      actions.append(button);
    }
    li.append(info, actions);
    $('bookResults').append(li);
  }
  $('bookResults').hidden = !results.length;
  $('searchBadge').textContent = results.length;
}

async function addSearchResult(result, target, actions) {
  if (!project) throw new Error('Create or open a workbook before adding books.');
  await operation(async () => {
    message(`Adding “${result.title}” from ${result.source}…`);
    await saveEdits();
    project = await api(`/api/projects/${project.id}/search-records`, { method: 'POST', body: { result, target } });
    renderProject();
    const tab = target === 'book' ? 'results' : 'trans';
    const tableName = target === 'book' ? 'Book table' : 'Transliteration';
    const added = document.createElement('span');
    added.className = 'result-added';
    added.textContent = `✓ Added as book ${project.records.length} `;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'link-button';
    open.textContent = `Open ${tableName}`;
    open.addEventListener('click', () => {
      switchTab(tab);
      $(`${tab}Tab`).focus();
      const rows = $(tab === 'results' ? 'records' : 'transRecords').rows;
      rows[rows.length - 1]?.scrollIntoView({ block: 'nearest' });
    });
    added.append(open);
    actions.querySelector('.result-added')?.remove();
    actions.prepend(added);
    message(`Added “${result.title}” from ${result.source} as book ${project.records.length} in the ${tableName} tab. Review the fields there, then save.`);
  });
}

async function deleteRecord(record) {
  const confirmed = window.confirm('Are you sure you want to delete this row? This deletion is permanent.');
  if (!confirmed) return;
  await operation(async () => {
    message('Deleting record…');
    if (dirty) {
      await saveEdits();
    }
    project = await api(`/api/projects/${project.id}/records/${encodeURIComponent(record.id)}`, {
      method: 'DELETE'
    });
    dirty = false;
    renderProject();
    message('Row deleted successfully.');
  });
}

function renderTransliteration() {
  $('transBadge').textContent = project.records.length;
  $('transCount').textContent = `Transliteration records (${project.records.length})`;
  $('transRecords').replaceChildren();
  for (const [index, record] of project.records.entries()) {
    const row = document.createElement('tr');

    const numCell = document.createElement('td');
    numCell.textContent = record.number || String(index + 1);

    const authorCell = document.createElement('td');
    authorCell.append(fieldInput(record, 'authorEn', 'Author (EN)'));

    const titleCell = document.createElement('td');
    titleCell.append(fieldInput(record, 'titleEn', 'Title (EN)'));

    const pubCell = document.createElement('td');
    pubCell.append(fieldInput(record, 'publisherEn', 'Publisher (EN)'));

    const yearCell = document.createElement('td');
    yearCell.textContent = record.printingYear || record.publicationYear || '—';

    const pageCell = document.createElement('td');
    pageCell.textContent = record.pages || '—';

    const isbnCell = document.createElement('td');
    isbnCell.textContent = record.isbn || '—';

    const srcCell = document.createElement('td');
    const badge = document.createElement('span');
    const src = record.transliterationSource || 'ALA-LC Rule Engine';
    badge.className = `source-badge ${sourceClass(src)}`;
    badge.textContent = src;
    srcCell.append(badge);
    if (record.openLibraryUrl) {
      const olLink = document.createElement('a');
      olLink.href = record.openLibraryUrl;
      olLink.target = '_blank';
      olLink.rel = 'noopener';
      olLink.textContent = ' ↗ OL';
      olLink.title = 'View on Open Library';
      srcCell.append(olLink);
    }

    const actCell = document.createElement('td');
    const lookupBtn = document.createElement('button');
    lookupBtn.type = 'button';
    lookupBtn.className = 'btn-small';
    lookupBtn.textContent = 'Lookup';
    lookupBtn.title = 'Cross-reference this book with Open Library';
    lookupBtn.addEventListener('click', async () => {
      await operation(async () => {
        message(`Looking up book ${index + 1}…`);
        await saveEdits();
        project = await api(`/api/projects/${project.id}/records/${encodeURIComponent(record.id)}/lookup`, { method: 'POST' });
        renderProject();
        message(`Book ${index + 1} cross-referenced with Open Library.`);
      });
    });
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn-small btn-danger';
    deleteBtn.textContent = 'Delete';
    deleteBtn.title = 'Delete this row permanently';
    deleteBtn.addEventListener('click', () => deleteRecord(record));
    actCell.append(lookupBtn, deleteBtn);

    row.append(numCell, authorCell, titleCell, pubCell, yearCell, pageCell, isbnCell, srcCell, actCell);
    $('transRecords').append(row);
  }
}

function renderProject() {
  $('workbookNameHeading').textContent = project.name;
  $('workbookPath').textContent = project.workbookPath;
  $('saveState').textContent = project.savedAt
    ? `Excel last saved: ${new Date(project.savedAt).toLocaleString()}. Images and OCR data are saved separately.`
    : 'Workbook OCR data is saved locally. Choose Save Excel to create the .xlsx file.';
  const pending = project.images.filter(image => image.status !== 'done');
  $('queueBadge').textContent = pending.length;
  $('queueBadge').setAttribute('aria-label', `${pending.length} images waiting for OCR or retry`);
  $('resultsBadge').textContent = project.records.length;
  $('recordCount').textContent = `Book records (${project.records.length})`;
  $('imageQueue').replaceChildren();
  for (const source of pending) {
    const li = document.createElement('li');
    li.textContent = `${source.name} — ${source.status}${source.error ? `: ${source.error} (process again to retry)` : ''}`;
    if (source.error) li.className = 'image-error';
    $('imageQueue').append(li);
  }
  if (!pending.length) $('imageQueue').textContent = 'No pending images. Select or drop photos to add them automatically.';
  $('records').replaceChildren();
  for (const record of project.records) {
    const row = document.createElement('tr');
    for (const [key, name] of SUMMARY_FIELDS) {
      const cell = document.createElement('td');
      cell.append(fieldInput(record, key, name));
      if (project.workbookHash && !project.mapping[key]) {
        const note = document.createElement('small');
        note.textContent = project.templateVersion && key === 'publicationYear'
          ? 'Retained in Notes when different from printing year'
          : 'Not mapped to Excel';
        cell.append(note);
      }
      row.append(cell);
    }
    const images = document.createElement('td');
    for (const imageId of record.imageIds) {
      const source = project.images.find(image => image.id === imageId);
      if (!source) continue;
      images.append(externalLink(`/api/projects/${project.id}/images/${source.id}`,
        `${source.name} — ${source.status}${source.confidence !== undefined ? ` — ${source.confidence}%` : ''}`, 'book'));
    }
    if (!record.imageIds.length) images.textContent = 'No saved image';
    const original = document.createElement('td');
    original.append(externalLink(`/api/projects/${project.id}/records/${encodeURIComponent(record.id)}/ocr`, 'Original OCR', 'ocr'));
    const review = document.createElement('td');
    const more = document.createElement('button');
    more.textContent = 'More fields';
    more.addEventListener('click', () => editMore(record));
    review.append(more);
    const warnings = record.displayWarnings || [];
    if (warnings.length) {
      const details = document.createElement('details');
      details.className = 'warning';
      const summary = document.createElement('summary');
      summary.textContent = `${warnings.length} review warning(s)`;
      details.append(summary);
      for (const warning of warnings) {
        const p = document.createElement('p');
        p.textContent = warning;
        details.append(p);
      }
      review.append(details);
    }
    const actionCell = document.createElement('td');
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn-small btn-danger';
    deleteBtn.textContent = 'Delete';
    deleteBtn.title = 'Delete this row permanently';
    deleteBtn.addEventListener('click', () => deleteRecord(record));
    actionCell.append(deleteBtn);
    row.append(images, original, review, actionCell);
    $('records').append(row);
  }
  renderTransliteration();
}

function renderMapping() {
  const sheet = inspection.sheets.find(sheet => sheet.name === $('sheet').value);
  $('mapping').replaceChildren();
  if (!sheet) throw new Error('No visible worksheets found.');
  for (const [key, name] of config.columns) {
    const label = document.createElement('label');
    label.textContent = name;
    const select = document.createElement('select');
    select.dataset.field = key;
    select.add(new Option('Not mapped', ''));
    for (const column of sheet.columns) {
      select.add(new Option(`${column.column}: ${column.header} — ${column.sample.slice(0, 65)}`, String(column.column)));
      const templateHeader = config.templateColumns.find(([field]) => field === key)?.[1];
      if (column.header.trim() === name || (templateHeader && column.header.trim() === templateHeader)) select.value = String(column.column);
    }
    label.append(select);
    $('mapping').append(label);
  }
  $('plainWorkbook').checked = false;
}

async function saveExcel(close) {
  if (project.images.some(image => image.status !== 'done') &&
      !confirm('Some images are pending or failed OCR. Save the current manually reviewed fields anyway?')) return;
  if (!confirm('Have you reviewed the book fields, dates, ISBN and duplicate warnings? Save the current values to Excel?')) return;
  await operation(async () => {
    await saveEdits();
    const result = await api(`/api/projects/${project.id}/save`, { method: 'POST', body: { close } });
    project = result.project;
    renderProject();
    message(`Excel saved: ${project.workbookPath}${result.backupPath ? `\nBackup: ${result.backupPath}` : ''}${close ? '\nWorkbook closed. Reopen it anytime to add or edit records.' : ''}`);
    if (close) {
      project = null;
      await showOpenWorkbook();
    }
  });
}

async function watchJob() {
  if (polling) return;
  polling = true;
  busy(true);
  switchTab('ocr');
  $('progressArea').hidden = false;
  try {
    let job;
    do {
      job = await api(`/api/projects/${project.id}/job`);
      $('progress').value = job.total ? ((job.completed + (job.progress || 0)) / job.total) * 100 : 0;
      $('progressText').textContent = `${job.completed || 0}/${job.total || 0} images — ${job.file || ''} — ${job.stage || job.status}`;
      if (job.status === 'running') await new Promise(resolve => setTimeout(resolve, 800));
    } while (job.status === 'running');
    project = await api(`/api/projects/${project.id}`);
    renderProject();
    switchTab('results');
    if (job.status === 'error') throw new Error(job.errors.join('\n'));
    if (job.errors?.length) message(job.errors.join('\n'), true);
    else message('OCR finished. Review the book table and source links before saving.');
    $('processingSummary').textContent = `${job.completed || 0} images processed; ${job.errors?.length || 0} failed. Failed images remain queued for retry.`;
    $('afterProcessing').showModal();
  } finally {
    polling = false;
    busy(false);
    $('progressArea').hidden = true;
  }
}

async function openBrowser(mode) {
  let initial = mode === 'folder' ? $('folderPath').value.trim() : $('openPath').value.trim();
  if (!/^(?:[a-z]:\\|\\\\)/i.test(initial)) initial = config.homeDirectory;
  await operation(async () => {
    message('Choose a location in the Windows dialog. It may appear in front of or behind VS Code.');
    const result = await api('/api/pick-path', { method: 'POST', body: { mode, path: initial } });
    if (result.cancelled) { message('Windows selection cancelled. The current address was kept.'); return; }
    if (mode === 'folder') $('folderPath').value = result.path;
    else {
      $('openPath').value = result.path;
      $('mappingForm').hidden = true;
      inspection = null;
      renderWorkbooks();
    }
    message(`Selected: ${result.path}`);
  });
  (mode === 'folder' ? $('folderPath') : $('openPath')).focus();
}

action('showNew', () => operation(async () => { await saveEdits(); show('newWorkbook'); }));
action('showOpen', () => operation(async () => { await saveEdits(); await showOpenWorkbook(); }));
action('newForm', () => {
  const body = Object.fromEntries(new FormData($('newForm')));
  if (!/\.xlsx$/i.test(body.fileName)) body.fileName += '.xlsx';
  return operation(async () => {
    await saveEdits();
    await openProject(await api('/api/projects', { method: 'POST', body }));
    message('Workbook created. Select or drop images to automatically add them to the OCR queue.');
  });
}, 'submit');
action('inspectForm', () => {
  const body = Object.fromEntries(new FormData($('inspectForm')));
  const matches = savedWorkbooks.filter(item => `${item.name} ${item.workbookPath}`.toLocaleLowerCase().includes(body.path.toLocaleLowerCase()));
  const file = /^(?:[a-z]:\\|\\\\)/i.test(body.path) ? body.path : matches.length === 1 ? matches[0].workbookPath : body.path;
  return resumeOrInspect(file.trim(), Number(body.headerRow));
}, 'submit');
action('sheet', renderMapping, 'change');
$('inspectForm').addEventListener('input', () => {
  inspection = null;
  $('mappingForm').hidden = true;
  renderWorkbooks();
});
action('mappingForm', () => operation(async () => {
  if (!inspection) throw new Error('Open the workbook again to inspect its columns.');
  const mapping = {};
  $('mapping').querySelectorAll('select').forEach(select => {
    if (select.value) mapping[select.dataset.field] = Number(select.value);
  });
  await saveEdits();
  await openProject(await api('/api/workbooks/open', {
    method: 'POST', body: {
      path: inspectedPath, headerRow: inspectedRow, sheetName: $('sheet').value,
      hash: inspection.hash, mapping,
    },
  }));
  message('Workbook opened. Edit the table or add more book images.');
}), 'submit');
action('chooseFiles', event => { event.stopPropagation(); $('imageFiles').click(); });
action('dropZone', event => { if (!working && event.target.id !== 'chooseFiles') $('imageFiles').click(); });
action('imageFiles', event => {
  const files = [...event.target.files];
  event.target.value = '';
  return queueFiles(files);
}, 'change');
$('dropZone').addEventListener('keydown', event => {
  if (event.target === $('dropZone') && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    if (!working) $('imageFiles').click();
  }
});
for (const type of ['dragenter', 'dragover']) $('dropZone').addEventListener(type, event => {
  event.preventDefault();
  if (!working) $('dropZone').classList.add('over');
});
for (const type of ['dragleave', 'drop']) $('dropZone').addEventListener(type, event => {
  event.preventDefault();
  $('dropZone').classList.remove('over');
});
action('dropZone', event => queueFiles(event.dataTransfer.files), 'drop');
action('process', async () => {
  await operation(async () => {
    await saveEdits();
    await api(`/api/projects/${project.id}/process`, { method: 'POST', body: {} });
  });
  await watchJob();
});
action('saveDraft', () => operation(async () => { await saveEdits(); message('Workbook edits saved locally.'); renderProject(); }));
action('saveExcel', () => saveExcel(false));
action('saveClose', () => saveExcel(true));
action('ocrTab', () => switchTab('ocr'));
action('searchTab', () => { switchTab('search'); $('bookQuery').focus(); });
action('resultsTab', () => switchTab('results'));
action('transTab', () => switchTab('trans'));
action('lookupAllBtn', lookupAllIsbns);
action('lookupAllTransBtn', lookupAllIsbns);
action('useScannedBarcode', useScannedBarcode);
action('bookSearchForm', searchBooks, 'submit');
$('bookQuery').addEventListener('input', scheduleBookSearch);
action('bookSearchType', scheduleBookSearch, 'change');
for (const [index, tab] of TABS.entries()) {
  const el = $(`${tab}Tab`);
  if (!el) continue;
  el.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? TABS[0]
      : event.key === 'End' ? TABS[TABS.length - 1]
        : TABS[(index + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    switchTab(next);
    const target = $(`${next}Tab`);
    if (target) target.focus();
  });
}
action('editorDone', () => $('recordEditor').close());
action('reviewResults', () => { $('afterProcessing').close(); switchTab('results'); $('resultsTab').focus(); });
action('addMore', () => { $('afterProcessing').close(); switchTab('ocr'); $('imageFiles').click(); });
action('finish', async () => { $('afterProcessing').close(); await saveExcel(true); });
action('browseFolder', () => openBrowser('folder'));
action('browseWorkbook', () => openBrowser('file'));
action('openCamera', async () => {
  if (working || !project) throw new Error('Create or open a workbook and finish the current operation before using the camera.');
  $('cameraDialog').showModal();
  await startCamera();
});
action('cameraDevice', () => startCamera($('cameraDevice').value), 'change');
action('retryCamera', () => startCamera());
action('capturePhoto', capturePhoto);
action('closeCamera', closeCamera);
$('cameraDialog').addEventListener('cancel', event => {
  if (capturing) event.preventDefault();
});
$('cameraDialog').addEventListener('close', stopCamera);
$('cameraPreview').addEventListener('loadeddata', updateCameraControls);
window.addEventListener('pagehide', stopCamera);
window.addEventListener('beforeunload', event => {
  if (dirty || working) { event.preventDefault(); event.returnValue = ''; }
});

(async () => {
  config = await api('/api/config');
  $('appVersion').textContent = `V${config.version}`;
  document.title = `Persian Books-OCR V${config.version}`;
  $('engine').textContent = `${config.engine.name} ${config.engine.version} · Persian (fas) + English (eng) · fully local · ${config.engine.ready ? 'models ready' : 'models missing — run npm run setup:ocr'}`;
  $('dataLocation').textContent = `Saved workbook OCR data and source images: ${config.dataDirectory}`;
  await listWorkbooks();
})().catch(error => { console.error(error); message(error.message, true); });
