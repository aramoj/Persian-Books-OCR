// Main transliteration pipeline
// Combines: normalize → tokenize → transliterateWord → capitalize

'use strict';

const { normalize, tokenize, transliterateWord } = require('./rules');
const { capitalizeName, capitalizeTitle, capitalizeFirst } = require('./capitalizer');

// Transliterate a single text string (no capitalization applied)
function transliterateRaw(text) {
  if (!text) return '';
  const normed = normalize(text);
  const tokens = tokenize(normed);
  let result = '';
  for (const token of tokens) {
    if (token.type === 'word') {
      result += transliterateWord(token.value);
    } else if (token.type === 'space') {
      result += ' ';
    } else if (token.type === 'number') {
      result += token.value;
    } else if (token.type === 'punct') {
      result += token.value;
    }
  }
  // Clean up: remove any remaining ZWNJ markers, collapse multiple spaces
  result = result.replace(/\s+/g, ' ').trim();
  // Fix hyphen-spacing: "word - word" → "word-word" (for ZWNJ compounds)
  result = result.replace(/\s*-\s*/g, '-');
  return result;
}

// Transliterate a name field (last name, first name, place, publisher)
// Applies Title Case capitalization
function transliterateName(text) {
  const raw = transliterateRaw(text);
  return capitalizeName(raw);
}

// Transliterate a title field
// Applies Sentence case with proper noun capitalization
function transliterateTitle(text) {
  const raw = transliterateRaw(text);
  return capitalizeTitle(raw);
}

// Transliterate a generic field (auto-detect: if it looks like a name, use name rules)
function transliterate(text, fieldType) {
  switch (fieldType) {
    case 'lastName':
    case 'firstName':
    case 'place':
    case 'publisher':
    case 'contributors':
      return transliterateName(text);
    case 'title':
      return transliterateTitle(text);
    default:
      return capitalizeFirst(transliterateRaw(text));
  }
}

module.exports = {
  transliterateRaw,
  transliterateName,
  transliterateTitle,
  transliterate,
};