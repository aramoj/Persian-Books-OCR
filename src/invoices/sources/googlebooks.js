'use strict';

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function lookupGoogleBooks(isbn, apiKey = process.env.GOOGLE_BOOKS_API_KEY) {
  const clean = String(isbn || '').replace(/[\s-]/g, '').toUpperCase();
  if (!clean) return null;

  try {
    let url = `https://www.googleapis.com/books/v1/volumes?q=isbn:${clean}`;
    if (apiKey) url += `&key=${encodeURIComponent(apiKey)}`;

    const res = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
        'Accept': 'application/json',
      },
    }, 6000);

    if (res.ok) {
      const data = await res.json();
      if (data && data.totalItems > 0 && data.items?.[0]?.volumeInfo) {
        const v = data.items[0].volumeInfo;
        const authors = Array.isArray(v.authors) ? v.authors : [];
        return {
          source: 'Google Books',
          found: true,
          isbn: clean,
          title: v.title || '',
          subtitle: v.subtitle || '',
          authors,
          author: authors.join(', '),
          publisher: v.publisher || '',
          publishDate: v.publishedDate || '',
          pages: v.pageCount ? String(v.pageCount) : '',
          coverUrl: v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail || '',
          url: v.infoLink || `https://books.google.com/books?isbn=${clean}`,
        };
      }
    }
  } catch (err) {
    // Graceful fallback
  }

  return {
    source: 'Google Books',
    found: false,
    isbn: clean,
    url: `https://books.google.com/books?isbn=${clean}`,
  };
}

async function searchGoogleBooks(query, type = 'any', limit = 10, apiKey = process.env.GOOGLE_BOOKS_API_KEY) {
  const text = String(query || '').trim();
  if (!text) return [];
  const prefix = { title: 'intitle:', author: 'inauthor:', isbn: 'isbn:' }[type] || '';
  const value = type === 'isbn' ? text.replace(/[\s-]/g, '') : text;
  let url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(prefix + value)}&maxResults=${limit}&printType=books`;
  if (apiKey) url += `&key=${encodeURIComponent(apiKey)}`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 9000);
  if (!res.ok) throw new Error(`Google Books returned HTTP ${res.status}`);
  const data = await res.json();
  return (data.items || []).map(item => {
    const v = item.volumeInfo || {};
    const ids = v.industryIdentifiers || [];
    const isbn = ids.find(id => id.type === 'ISBN_13')?.identifier || ids.find(id => id.type === 'ISBN_10')?.identifier || '';
    return {
      source: 'Google Books',
      title: v.title || '',
      subtitle: v.subtitle || '',
      authors: Array.isArray(v.authors) ? v.authors : [],
      publisher: v.publisher || '',
      year: String(v.publishedDate || '').slice(0, 4),
      pages: v.pageCount ? String(v.pageCount) : '',
      isbn,
      url: v.infoLink || (item.id ? `https://books.google.com/books?id=${encodeURIComponent(item.id)}` : ''),
    };
  }).filter(item => item.title);
}

module.exports = { lookupGoogleBooks, searchGoogleBooks };
