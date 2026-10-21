'use strict';

const https = require('node:https');

let cachedCookies = null;
let cookieTimestamp = 0;

function decodeHtmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function requestWithCookies(url, cookie = '', timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname,
      port: 443,
      path: u.pathname + u.search,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Cookie': cookie,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'fa,en;q=0.9',
      },
      timeout: timeoutMs,
    }, res => {
      let data = '';
      const setCookies = (res.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
      const combined = [cookie, setCookies].filter(Boolean).join('; ');
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({
        statusCode: res.statusCode,
        headers: res.headers,
        body: data,
        cookies: combined,
      }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timed out')); });
    req.end();
  });
}

async function getCookies() {
  const now = Date.now();
  if (cachedCookies && (now - cookieTimestamp < 3600000)) {
    return cachedCookies;
  }
  try {
    const r1 = await requestWithCookies('https://ketab.ir', '', 6000);
    const loc = r1.headers.location || 'https://ketab.ir';
    const r2 = await requestWithCookies(loc, r1.cookies, 6000);
    cachedCookies = r2.cookies || r1.cookies;
    cookieTimestamp = now;
    return cachedCookies;
  } catch (_) {
    return '';
  }
}

const KETAB_BOOK_URL = /^https:\/\/ketab\.ir\/book\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function stripTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function parseKetabSearch(html, limit = 10) {
  const results = [];
  const seen = new Set();
  for (const card of String(html || '').split('<div class="card mt-4"').slice(1)) {
    const link = card.match(/<a[^>]+class="text-dark"[^>]+href="\/book\/([a-f0-9-]{36})"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link || seen.has(link[1])) continue;
    seen.add(link[1]);
    const lines = [...card.matchAll(/<div class="my-1[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)]
      .filter(match => !/d-none/.test(match[0]))
      .map(match => stripTags(match[1]));
    const text = lines.join(' ');
    const publisherLine = lines.find(line => line.startsWith('ناشر'));
    results.push({
      source: 'ketab.ir',
      title: stripTags(link[2]),
      publisher: publisherLine ? publisherLine.replace(/^ناشر\s*:\s*/, '').trim() : '',
      edition: text.match(/چاپ\s*\d+/)?.[0] || '',
      publicationYear: text.match(/سال\s*(1[34]\d{2})/)?.[1] || '',
      pages: text.match(/(\d+)\s*صفحه/)?.[1] || '',
      url: `https://ketab.ir/book/${link[1]}`,
    });
    if (results.length >= limit) break;
  }
  return results;
}

function parseKetabBook(html, bookUrl) {
  const row = label => {
  const match = html.match(new RegExp(`<div class="[^"]*col-[^"]*">${label}<\\/div>\\s*<div class="[^"]*col-[^"]*boldTr[^"]*">([\\s\\S]*?)<\\/div>`, 'i'));
  return match ? match[1] : '';
  };

  // 1. Title from <h1>
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = decodeHtmlEntities(h1Match ? h1Match[1].replace(/<[^>]+>/g, '') : '');

  // 2. Author from author link <a ... href="/search/author/...>
  let author = '';
  const authorLinkMatch = html.match(/<a[^>]+href="\/search\/author\/[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
  if (authorLinkMatch) {
    author = decodeHtmlEntities(authorLinkMatch[1].replace(/<[^>]+>/g, ''));
  }

  // 3. Publisher from Publisher link <a ... href="/Publisher/...>
  let publisher = '';
  const pubLinkMatch = html.match(/<a[^>]+href="\/Publisher\/[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
  if (pubLinkMatch) {
    publisher = decodeHtmlEntities(pubLinkMatch[1].replace(/<[^>]+>/g, ''));
  }

  // 4. Place of publication
  let place = '';
  const placeMatch = html.match(/<div class="[^"]*col-[^"]*">محل نشر<\/div>\s*<div class="[^"]*col-[^"]*boldTr[^"]*">([\s\S]*?)<\/div>/i);
  if (placeMatch) {
    place = decodeHtmlEntities(placeMatch[1].replace(/<[^>]+>/g, ''));
    // Clean up repeat province if e.g. "شیراز-فارس - فارس" -> "شیراز"
    place = place.split('-')[0].trim();
  }

  // 5. Price
  let price = '';
  const priceMatch = html.match(/<div class="[^"]*col-[^"]*">قیمت<\/div>\s*<div class="[^"]*col-[^"]*boldTr[^"]*">([\s\S]*?)<\/div>/i);
  if (priceMatch) {
    const pDigits = decodeHtmlEntities(priceMatch[1].replace(/<[^>]+>/g, '')).replace(/[^\d,]/g, '').trim();
    if (pDigits) price = `${pDigits} ریال`;
  }

  // 6. Specifications (pages, edition, volume)
  let pages = '';
  let edition = '';
  let volume = '';
  const specMatch = html.match(/<div class="[^"]*col-[^"]*">مشخصات<\/div>\s*<div class="[^"]*col-[^"]*boldTr[^"]*">([\s\S]*?)<\/div>/i);
  if (specMatch) {
    const specText = decodeHtmlEntities(specMatch[1].replace(/<[^>]+>/g, ''));
    const pMatch = specText.match(/(\d+)\s*صفحه/i);
    if (pMatch) pages = pMatch[1];
    const edMatch = specText.match(/چاپ\s*(\d+|[^\s-]+)/i);
    if (edMatch) edition = edMatch[0];
    const volMatch = specText.match(/جلد\s*(\d+|[^\s-]+)/i);
    if (volMatch) volume = volMatch[1];
  }

  // 7. Publication year (Solar Hijri)
  let publicationYear = '';
  const yearMatch = html.match(/(?:تاریخ نشر|سال چاپ)[\s\S]{0,150}?(1[34]\d{2})/i);
  if (yearMatch) {
    publicationYear = yearMatch[1];
  }

  // 8. All creators with roles, e.g. "نويسنده : شریفیان ، روح‌انگیز"
  const creators = [...html.matchAll(/<span[^>]*>\s*([^<:]*?)\s*:\s*<a[^>]+href="\/search\/author\/[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)]
    .map(match => ({ role: stripTags(match[1]), name: stripTags(match[2]) }))
    .filter(creator => creator.name);

  const isbn = stripTags(row('شابک')).replace(/[^\dXx-]/g, '');

  return {
    source: 'ketab.ir',
    found: true,
    isbn,
    title,
    author,
    creators,
    publisher,
    place,
    price,
    publicationYear,
    pages,
    edition,
    volume,
    url: bookUrl,
  };
}

async function fetchKetabBook(bookUrl) {
  if (!KETAB_BOOK_URL.test(String(bookUrl || ''))) return null;
  try {
    const cookies = await getCookies();
    const bookRes = await requestWithCookies(bookUrl, cookies, 8000);
    if (bookRes.statusCode !== 200 || !bookRes.body) return null;
    return parseKetabBook(bookRes.body, bookUrl);
  } catch (_) {
    return null;
  }
}

async function searchKetab(query, type = 'any', limit = 10) {
  const text = String(query || '').trim();
  if (!text) return [];
  const searchUrl = type === 'author'
    ? `https://ketab.ir/search/author/${encodeURIComponent(text)}`
    : `https://ketab.ir/search/${encodeURIComponent(text)}`;
  const cookies = await getCookies();
  const searchRes = await requestWithCookies(searchUrl, cookies, 10000);
  if (searchRes.statusCode !== 200) throw new Error(`ketab.ir returned HTTP ${searchRes.statusCode}`);
  return parseKetabSearch(searchRes.body, limit);
}

async function lookupKetab(isbn) {
  const clean = String(isbn || '').replace(/[\s-]/g, '').toUpperCase();
  if (!clean) return null;
  const searchUrl = `https://ketab.ir/search/${encodeURIComponent(clean)}`;

  try {
    const cookies = await getCookies();
    const searchRes = await requestWithCookies(searchUrl, cookies, 8000);
    if (!searchRes.body) throw new Error('Empty search body');

    // Look for book links /book/{uuid}
    const bookMatch = searchRes.body.match(/\/book\/([a-fA-F0-9-]+)/i);
    if (!bookMatch) {
      return { source: 'ketab.ir', found: false, isbn: clean, url: searchUrl };
    }

    const bookUrl = `https://ketab.ir/book/${bookMatch[1]}`;
    const bookRes = await requestWithCookies(bookUrl, cookies, 8000);
    return { ...parseKetabBook(bookRes.body, bookUrl), isbn: clean };
  } catch (err) {
    return {
      source: 'ketab.ir',
      found: false,
      isbn: clean,
      url: searchUrl,
    };
  }
}

module.exports = { lookupKetab, searchKetab, fetchKetabBook, parseKetabSearch, parseKetabBook };
