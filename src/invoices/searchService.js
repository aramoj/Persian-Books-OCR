'use strict';

const { searchOpenLibrary } = require('./sources/openlibrary');
const { searchGoogleBooks } = require('./sources/googlebooks');
const { searchKetab, fetchKetabBook } = require('./sources/ketab');
const { transliterateRecord, parseLatinAuthor } = require('./metadataService');
const { digits, validIsbn } = require('./schema');

const SEARCH_TYPES = ['any', 'title', 'author', 'isbn'];
const TARGETS = ['book', 'trans'];
const SOURCES = {
  'Open Library': { search: searchOpenLibrary, hosts: ['openlibrary.org'] },
  'Google Books': { search: searchGoogleBooks, hosts: ['books.google.com', 'play.google.com', 'www.google.com', 'books.googleapis.com', 'www.googleapis.com'] },
  'ketab.ir': { search: searchKetab, hosts: ['ketab.ir'] },
};
const CACHE_TTL = 10 * 60 * 1000;
const cache = new Map();

const hasPersian = value => /[\u0600-\u06ff]/.test(String(value || ''));
const clean = (value, max = 1000) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function problem(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function resolveType(query, type) {
  if (type !== 'any') return type;
  const compact = digits(query).replace(/[\s-]/g, '').toUpperCase();
  return /^(\d{13}|\d{9}[\dX])$/.test(compact) ? 'isbn' : 'any';
}

function authorList(result) {
  if (Array.isArray(result.authors) && result.authors.length) return result.authors;
  return result.author ? [result.author] : [];
}

function normalizeResult(result) {
  const authors = authorList(result).map(name => clean(name, 300)).filter(Boolean);
  return {
    source: result.source,
    title: clean(result.title, 1000),
    subtitle: clean(result.subtitle, 1000),
    authors,
    author: authors.join('; '),
    publisher: clean(result.publisher, 500),
    place: clean(result.place, 300),
    year: clean(result.year || result.publicationYear, 20),
    edition: clean(result.edition, 200),
    pages: clean(result.pages, 20),
    isbn: clean(result.isbn, 30),
    url: clean(result.url, 1000),
  };
}

async function searchBooks(rawQuery, rawType = 'any', limit = 8) {
  const query = clean(rawQuery, 200);
  if (query.length < 2) throw problem('Type at least 2 characters to search.');
  if (!SEARCH_TYPES.includes(rawType)) throw problem('Search type must be any, title, author or ISBN.');
  const type = resolveType(query, rawType);
  const searchText = type === 'isbn' ? digits(query).replace(/[\s-]/g, '').toUpperCase() : query;
  const key = `${type}\u0000${searchText.toLocaleLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.time < CACHE_TTL) return hit.value;

  const names = Object.keys(SOURCES);
  const settled = await Promise.allSettled(names.map(name => SOURCES[name].search(searchText, type, limit)));
  const sources = [];
  const results = [];
  settled.forEach((outcome, index) => {
    const name = names[index];
    if (outcome.status === 'fulfilled') {
      const items = outcome.value.slice(0, limit).map(normalizeResult).filter(item => item.title);
      sources.push({ name, ok: true, count: items.length });
      results.push(...items);
    } else {
      sources.push({ name, ok: false, count: 0, error: outcome.reason?.message || 'Unavailable' });
    }
  });
  const value = { query, type, results, sources };
  if (sources.some(source => source.ok)) {
    cache.set(key, { time: Date.now(), value });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
  }
  return value;
}

function trustedUrl(source, url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && SOURCES[source].hosts.includes(parsed.hostname) ? parsed.href : '';
  } catch (_) {
    return '';
  }
}

function sanitizeSelection(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw problem('Choose a search result to add.');
  if (!Object.hasOwn(SOURCES, input.source)) throw problem('Unknown search result source.');
  const authors = Array.isArray(input.authors) ? input.authors.slice(0, 20).filter(name => typeof name === 'string') : [];
  const result = normalizeResult({ ...input, authors });
  if (!result.title) throw problem('The selected search result has no title.');
  result.url = trustedUrl(result.source, result.url);
  return result;
}

function splitPersianName(name) {
  const text = clean(name, 300);
  if (/[،,]/.test(text)) {
    const [last, ...rest] = text.split(/[،,]/).map(part => part.trim());
    return { lastName: last, firstName: rest.join(' ').trim() };
  }
  const words = text.split(/\s+/);
  if (words.length < 2) return { lastName: text, firstName: '' };
  return { firstName: words[0], lastName: words.slice(1).join(' ') };
}

const fullName = ({ firstName, lastName }) => [firstName, lastName].filter(Boolean).join(' ');

async function recordFromSearchResult(input, target = 'book') {
  if (!TARGETS.includes(target)) throw problem('Target must be the book table or the transliteration table.');
  const result = sanitizeSelection(input);
  let creators = result.authors.map(name => ({ role: '', name }));
  let price = '';
  let volume = '';

  if (result.source === 'ketab.ir' && result.url) {
    const detail = await fetchKetabBook(result.url);
    if (detail?.found) {
      for (const field of ['title', 'publisher', 'place', 'pages', 'edition']) result[field] = clean(detail[field]) || result[field];
      result.year = clean(detail.publicationYear) || result.year;
      result.isbn = clean(detail.isbn) || result.isbn;
      price = clean(detail.price);
      volume = clean(detail.volume);
      if (detail.creators?.length) creators = detail.creators;
      else if (detail.author) creators = [{ role: '', name: detail.author }];
    }
  }

  const record = {};
  const latin = {};
  const useLatinInBook = target === 'book';
  const put = (field, enField, value) => {
    if (!value) return;
    if (hasPersian(value)) record[field] = value;
    else {
      latin[enField] = value;
      if (useLatinInBook) record[field] = value;
    }
  };

  put('title', 'titleEn', [result.title, result.subtitle].filter(Boolean).join(': '));
  put('publisher', 'publisherEn', result.publisher);
  put('place', 'placeEn', result.place);
  put('edition', 'editionEn', result.edition);

  const primaryIndex = Math.max(0, creators.findIndex(creator => /نويسنده|نویسنده|پدیدآور|گردآورنده|مؤلف|مولف/.test(creator.role)));
  const primary = creators[primaryIndex];
  const others = creators.filter((_, index) => index !== primaryIndex);
  if (primary) {
    if (hasPersian(primary.name)) {
      Object.assign(record, splitPersianName(primary.name));
      record.author = fullName(record);
    } else {
      const parsed = parseLatinAuthor(primary.name);
      Object.assign(latin, { ...parsed, authorEn: primary.name.includes(',') ? fullName({ firstName: parsed.firstNameEn, lastName: parsed.lastNameEn }) : primary.name });
      if (useLatinInBook) Object.assign(record, { lastName: parsed.lastNameEn, firstName: parsed.firstNameEn, author: latin.authorEn });
    }
  }
  if (others.length) {
    const persian = others.filter(creator => hasPersian(creator.name))
      .map(creator => [creator.role, fullName(splitPersianName(creator.name))].filter(Boolean).join(': '));
    const english = others.filter(creator => !hasPersian(creator.name)).map(creator => creator.name);
    if (persian.length) record.contributors = persian.join('؛ ');
    if (english.length) {
      latin.contributorsEn = english.join('; ');
      if (useLatinInBook && !record.contributors) record.contributors = latin.contributorsEn;
    }
  }

  const notes = [`Added from ${result.source} search${result.url ? `: ${result.url}` : '.'}`];
  if (/^1[34]\d{2}$/.test(result.year)) record.publicationYear = result.year;
  else if (/^\d{4}$/.test(result.year)) notes.push(`Published ${result.year} (Gregorian, per ${result.source}).`);
  if (/^\d+$/.test(digits(result.pages))) record.pages = digits(result.pages);
  if (result.isbn) record.isbn = digits(result.isbn);
  if (price) record.price = price;
  if (volume) record.volume = volume;
  record.notes = notes.join('\n');

  const usedCatalogLatin = ['titleEn', 'authorEn', 'publisherEn'].some(field => latin[field]);
  for (const [field, value] of Object.entries(transliterateRecord(record))) {
    if (field !== 'transliterationSource' && value && !latin[field]) latin[field] = value;
  }
  const sourceLabel = usedCatalogLatin ? result.source : result.source === 'ketab.ir' ? 'ketab.ir + ALA-LC' : 'ALA-LC Rule Engine';

  return {
    ...record,
    ...latin,
    transliterationSource: sourceLabel,
    openLibraryUrl: result.source === 'Open Library' ? result.url : '',
    rawText: `Added from ${result.source} book search.\n${result.url || ''}`.trim(),
    warnings: record.isbn && !validIsbn(record.isbn) ? [`ISBN ${record.isbn} from ${result.source} failed checksum validation. Review it.`] : [],
  };
}

module.exports = { searchBooks, recordFromSearchResult, resolveType, SEARCH_TYPES, TARGETS };
