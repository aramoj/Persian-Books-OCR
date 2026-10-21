'use strict';

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function lookupOpenLibrary(isbn) {
  const clean = String(isbn || '').replace(/[\s-]/g, '').toUpperCase();
  if (!clean) return null;

  try {
    // 1. Try bibliographic data endpoint (jscmd=data)
    const bibUrl = `https://openlibrary.org/api/books?bibkeys=ISBN:${clean}&format=json&jscmd=data`;
    const bibRes = await fetchWithTimeout(bibUrl, {
      headers: { 'User-Agent': 'PersianBooksOCR/1.0 (bibliographic-lookup)' },
    }, 7000);

    if (bibRes.ok) {
      const data = await bibRes.json();
      const item = data[`ISBN:${clean}`];
      if (item && item.title) {
        const authors = (item.authors || []).map(a => a.name).filter(Boolean);
        const publishers = (item.publishers || []).map(p => p.name).filter(Boolean);
        return {
          source: 'Open Library',
          found: true,
          isbn: clean,
          title: item.title || '',
          subtitle: item.subtitle || '',
          authors,
          author: authors.join(', '),
          publishers,
          publisher: publishers.join(', '),
          publishDate: item.publish_date || '',
          pages: item.number_of_pages ? String(item.number_of_pages) : '',
          coverUrl: item.cover?.medium || item.cover?.small || '',
          url: item.url || `https://openlibrary.org/isbn/${clean}`,
        };
      }
    }

    // 2. Fallback to direct /isbn/{clean}.json
    const isbnUrl = `https://openlibrary.org/isbn/${clean}.json`;
    const isbnRes = await fetchWithTimeout(isbnUrl, {
      headers: { 'User-Agent': 'PersianBooksOCR/1.0 (bibliographic-lookup)' },
    }, 6000);

    if (isbnRes.ok) {
      const item = await isbnRes.json();
      if (item && item.title) {
        let authors = [];
        if (Array.isArray(item.authors)) {
          for (const aRef of item.authors.slice(0, 3)) {
            if (aRef.key) {
              try {
                const aRes = await fetchWithTimeout(`https://openlibrary.org${aRef.key}.json`, {}, 3000);
                if (aRes.ok) {
                  const aData = await aRes.json();
                  if (aData.name) authors.push(aData.name);
                }
              } catch (_) {}
            }
          }
        }
        const publishers = Array.isArray(item.publishers) ? item.publishers : [];
        return {
          source: 'Open Library',
          found: true,
          isbn: clean,
          title: item.title || '',
          subtitle: item.subtitle || '',
          authors,
          author: authors.join(', '),
          publishers,
          publisher: publishers.join(', '),
          publishDate: item.publish_date || '',
          pages: item.number_of_pages ? String(item.number_of_pages) : '',
          url: `https://openlibrary.org/isbn/${clean}`,
        };
      }
    }
  } catch (err) {
    // Network or timeout warning
  }
  return {
    source: 'Open Library',
    found: false,
    isbn: clean,
    url: `https://openlibrary.org/isbn/${clean}`,
  };
}

async function searchOpenLibrary(query, type = 'any', limit = 10) {
  const text = String(query || '').trim();
  if (!text) return [];
  const param = { title: 'title', author: 'author', isbn: 'isbn' }[type] || 'q';
  const value = type === 'isbn' ? text.replace(/[\s-]/g, '') : text;
  const fields = [
    'key,title,subtitle,author_name,publisher,first_publish_year,isbn,number_of_pages_median',
    'editions,editions.key,editions.title,editions.subtitle,editions.publisher,editions.publish_place,editions.publish_date,editions.isbn,editions.number_of_pages',
  ].join(',');
  const url = `https://openlibrary.org/search.json?${param}=${encodeURIComponent(value)}&fields=${fields}&limit=${limit}`;
  const res = await fetchWithTimeout(url, {
    headers: { 'User-Agent': 'PersianBooksOCR/1.0 (bibliographic-search)', Accept: 'application/json' },
  }, 9000);
  if (!res.ok) throw new Error(`Open Library returned HTTP ${res.status}`);
  const data = await res.json();
  return (data.docs || []).map(doc => {
    // Prefer the best-matching edition so title, publisher, year and ISBN describe the same book.
    const edition = doc.editions?.docs?.[0];
    const source = edition || doc;
    const isbns = Array.isArray(source.isbn) ? source.isbn : [];
    const isbn = isbns.find(value => /^97[89]\d{10}$/.test(value)) || isbns[0] || '';
    const year = edition
      ? String(edition.publish_date?.[0] || '').match(/\d{4}/)?.[0] || ''
      : String(doc.first_publish_year || '');
    const pages = edition ? edition.number_of_pages : doc.number_of_pages_median;
    return {
      source: 'Open Library',
      title: source.title || doc.title || '',
      subtitle: source.subtitle || '',
      authors: doc.author_name || [],
      publisher: source.publisher?.[0] || '',
      place: edition?.publish_place?.[0] || '',
      year,
      pages: pages ? String(pages) : '',
      isbn,
      url: `https://openlibrary.org${source.key || doc.key}`,
    };
  }).filter(item => item.title);
}

module.exports = { lookupOpenLibrary, searchOpenLibrary };
