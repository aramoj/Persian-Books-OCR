'use strict';

const { transliterate, transliterateTitle, transliterateName } = require('./transliterator');
const { lookupOpenLibrary } = require('./sources/openlibrary');
const { lookupGoogleBooks } = require('./sources/googlebooks');
const { lookupKetab } = require('./sources/ketab');
const { validIsbn, digits, priceInRials } = require('./schema');

function isLatin(str) {
  return Boolean(str && /[a-zA-Z]/.test(str) && !/[\u0600-\u06ff]/.test(str));
}

function parseLatinAuthor(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return { lastNameEn: '', firstNameEn: '' };
  if (trimmed.includes(',')) {
    const parts = trimmed.split(',').map(s => s.trim());
    return { lastNameEn: parts[0], firstNameEn: parts.slice(1).join(' ') };
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return { lastNameEn: parts[0], firstNameEn: parts[0] };
  return { lastNameEn: parts.at(-1), firstNameEn: parts.slice(0, -1).join(' ') };
}

function transliterateRecord(record = {}) {
  const title = String(record.title || '').trim();
  let lastName = String(record.lastName || '').trim();
  let firstName = String(record.firstName || '').trim();
  const author = String(record.author || '').trim();
  const contributors = String(record.contributors || '').trim();
  const place = String(record.place || '').trim();
  const publisher = String(record.publisher || '').trim();
  const edition = String(record.edition || '').trim();

  if ((!lastName || !firstName) && author) {
    if (author.includes('،') || author.includes(',')) {
      const parts = author.split(/[،,]/).map(s => s.trim());
      lastName = parts[0];
      firstName = parts.slice(1).join(' ');
    } else {
      const words = author.split(/\s+/);
      if (words.length > 1) {
        firstName = words[0];
        lastName = words.slice(1).join(' ');
      } else {
        lastName = author;
      }
    }
  }

  const titleEn = title ? transliterateTitle(title) : '';
  const lastNameEn = lastName ? transliterateName(lastName) : '';
  const firstNameEn = firstName ? transliterateName(firstName) : '';
  const authorEn = [firstNameEn, lastNameEn].filter(Boolean).join(' ') || (author ? transliterateName(author) : '');
  const contributorsEn = contributors ? transliterateName(contributors) : '';
  const placeEn = place ? transliterateName(place) : '';
  const publisherEn = publisher ? transliterateName(publisher) : '';
  const editionEn = edition ? transliterate(edition, 'edition') : '';

  return {
    titleEn,
    lastNameEn,
    firstNameEn,
    authorEn,
    contributorsEn,
    placeEn,
    publisherEn,
    editionEn,
    transliterationSource: 'ALA-LC Rule Engine',
  };
}

async function crossReferenceRecord(record = {}) {
  const baseTrans = transliterateRecord(record);
  const rawIsbn = record.isbn || '';
  const cleanIsbn = digits(rawIsbn).replace(/[\s-]/g, '').toUpperCase();

  if (!cleanIsbn || !validIsbn(cleanIsbn)) {
    return { ...record, ...baseTrans };
  }

  let enriched = { ...record };
  let primarySource = null;

  // 1. Check Open Library
  const ol = await lookupOpenLibrary(cleanIsbn);
  if (ol && ol.found) {
    const titleIsLatin = isLatin(ol.title);
    const authorIsLatin = isLatin(ol.author);

    let titleEn = baseTrans.titleEn;
    if (titleIsLatin) {
      titleEn = ol.title + (ol.subtitle ? `: ${ol.subtitle}` : '');
    }

    let lastNameEn = baseTrans.lastNameEn;
    let firstNameEn = baseTrans.firstNameEn;
    let authorEn = baseTrans.authorEn;

    if (authorIsLatin) {
      const parsed = parseLatinAuthor(ol.author);
      lastNameEn = parsed.lastNameEn || lastNameEn;
      firstNameEn = parsed.firstNameEn || firstNameEn;
      authorEn = ol.author;
    }

    const publisherEn = isLatin(ol.publisher) ? ol.publisher : baseTrans.publisherEn;

    if (titleIsLatin || authorIsLatin) {
      primarySource = 'Open Library';
      baseTrans.titleEn = titleEn;
      baseTrans.lastNameEn = lastNameEn;
      baseTrans.firstNameEn = firstNameEn;
      baseTrans.authorEn = authorEn;
      baseTrans.publisherEn = publisherEn;
    }

    if (!enriched.pages && ol.pages) enriched.pages = ol.pages;
    if (!enriched.title && ol.title && !titleIsLatin) enriched.title = ol.title;
    if (!enriched.author && ol.author && !authorIsLatin) enriched.author = ol.author;
    if (!enriched.publisher && ol.publisher && !isLatin(ol.publisher)) enriched.publisher = ol.publisher;
  }

  // 2. Check Google Books API as fallback if Open Library didn't provide Romanized catalog
  let gb = null;
  if (!primarySource) {
    gb = await lookupGoogleBooks(cleanIsbn);
    if (gb && gb.found) {
      const titleIsLatin = isLatin(gb.title);
      const authorIsLatin = isLatin(gb.author);

      if (titleIsLatin || authorIsLatin) {
        primarySource = 'Google Books';
        if (titleIsLatin) baseTrans.titleEn = gb.title + (gb.subtitle ? `: ${gb.subtitle}` : '');
        if (authorIsLatin) {
          const parsed = parseLatinAuthor(gb.author);
          baseTrans.lastNameEn = parsed.lastNameEn || baseTrans.lastNameEn;
          baseTrans.firstNameEn = parsed.firstNameEn || baseTrans.firstNameEn;
          baseTrans.authorEn = gb.author;
        }
        if (isLatin(gb.publisher)) baseTrans.publisherEn = gb.publisher;
      }

      if (!enriched.pages && gb.pages) enriched.pages = gb.pages;
      if (!enriched.publisher && gb.publisher && !isLatin(gb.publisher)) enriched.publisher = gb.publisher;
    }
  }

  // 3. Automated Ketab.ir Scraper
  const ketab = await lookupKetab(cleanIsbn);
  if (ketab && ketab.found) {
    if (!enriched.title && ketab.title) enriched.title = ketab.title;
    if (!enriched.author && ketab.author) enriched.author = ketab.author;
    if (!enriched.publisher && ketab.publisher) enriched.publisher = ketab.publisher;
    if (!enriched.place && ketab.place) enriched.place = ketab.place;
    if (!enriched.price && ketab.price) {
      enriched.price = ketab.price;
      enriched.priceRials = priceInRials(ketab.price) || '';
    }
    if (!enriched.pages && ketab.pages) enriched.pages = ketab.pages;
    if (!enriched.publicationYear && ketab.publicationYear) enriched.publicationYear = ketab.publicationYear;
    if (!enriched.edition && ketab.edition) enriched.edition = ketab.edition;
    if (!enriched.volume && ketab.volume) enriched.volume = ketab.volume;

    if (!primarySource) {
      primarySource = 'ketab.ir + ALA-LC';
    }
  }

  // Re-run transliteration on enriched Persian fields
  const updatedTrans = transliterateRecord(enriched);
  return {
    ...enriched,
    titleEn: baseTrans.titleEn || updatedTrans.titleEn,
    lastNameEn: baseTrans.lastNameEn || updatedTrans.lastNameEn,
    firstNameEn: baseTrans.firstNameEn || updatedTrans.firstNameEn,
    authorEn: baseTrans.authorEn || updatedTrans.authorEn,
    contributorsEn: baseTrans.contributorsEn || updatedTrans.contributorsEn,
    placeEn: baseTrans.placeEn || updatedTrans.placeEn,
    publisherEn: baseTrans.publisherEn || updatedTrans.publisherEn,
    editionEn: baseTrans.editionEn || updatedTrans.editionEn,
    transliterationSource: primarySource || 'ALA-LC Rule Engine',
    openLibrary: ol,
    googleBooks: gb,
    ketab,
  };
}

module.exports = {
  transliterateRecord,
  crossReferenceRecord,
  parseLatinAuthor,
};
