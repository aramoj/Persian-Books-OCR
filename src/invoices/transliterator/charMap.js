// ALA-LC Persian Romanization — Character Mapping Table
// Based on the Library of Congress ALA-LC (1997) romanization table for Persian
// https://en.wikipedia.org/wiki/Romanization_of_Persian
// https://www.loc.gov/catdir/cpso/roman.html

'use strict';

// Single-character consonant mappings (applied after digraphs are handled)
// Key = Persian Unicode code point, Value = ALA-LC romanization
const CONSONANT_MAP = {
  // ب
  '\u0628': 'b',
  // پ
  '\u067E': 'p',
  // ت
  '\u062A': 't',
  // ث
  '\u062B': 's',
  // ج
  '\u062C': 'j',
  // ح
  '\u062D': '\u1E25', // ḥ (h + dot below U+0323)
  // د
  '\u062F': 'd',
  // ذ
  '\u0630': 'z',
  // ر
  '\u0631': 'r',
  // ز
  '\u0632': 'z',
  // ژ
  '\u0698': 'zh', // handled as digraph in rules, but keep here for completeness
  // س
  '\u0633': 's',
  // ص
  '\u0635': '\u1E63', // ṣ (s + dot below)
  // ض
  '\u0636': 'z\u0323', // z̤ (z + dot below) — CONSISTENT (fixes reference-file inconsistency)
  // ط
  '\u0637': '\u1E6D', // ṭ (t + dot below)
  // ظ
  '\u0638': '\u1E93', // ẓ (z + dot below)
  // ع
  '\u0639': '\u02BB', // ʻ (left half ring — ʻayn)
  // ف
  '\u0641': 'f',
  // ق
  '\u0642': 'q',
  // ک
  '\u06A9': 'k',
  // ك (Arabic kaf, sometimes appears)
  '\u0643': 'k',
  // گ
  '\u06AF': 'g',
  // ل
  '\u0644': 'l',
  // م
  '\u0645': 'm',
  // ن
  '\u0646': 'n',
  // ه
  '\u0647': 'h',
  // ء (hamza)
  '\u0621': '\u02BC', // ʼ (right half ring)
  // ی
  '\u06CC': 'y', // Persian yeh — default consonant; vowel handling in rules
  // ي (Arabic yeh, sometimes appears)
  '\u064A': 'y',
};

// Digraphs: two Persian characters that map to a single Latin digraph
// These are checked BEFORE single-character mapping
const DIGRAPHS = {
  // چ → ch
  '\u0686': 'ch',
  // خ → kh
  '\u062E': 'kh',
  // ش → sh
  '\u0634': 'sh',
  // غ → gh
  '\u063A': 'gh',
};

// Vowel carriers and vowel signs
// ا (alif) — vowel carrier, handled contextually in rules.js
// و (vav) — v / ū / aw / u — handled contextually
// ی (yeh) — y / ī / ay / i — handled contextually

// Vowel diacritics (harakat) — usually not written in Persian but may appear
const VOWEL_DIACRITICS = {
  '\u064E': 'a',  // fatha
  '\u0650': 'i',  // kasra
  '\u064F': 'u',  // damma
  '\u064B': '',   // tanwin fath (nunation) — ignored in ALA-LC
  '\u064C': '',   // tanwin damm
  '\u064D': '',   // tanwin kasr
  '\u0651': '',   // shadda — gemination (handled in rules: double the consonant)
  '\u0652': '',   // sukun — no vowel
  '\u0670': '',   // superscript alif
};

// Special characters
const SPECIAL = {
  '\u0640': '',   // tatweel/kashida — elongation, remove
  '\u200C': '-',  // ZWNJ (zero-width non-joiner) — used in Persian compounds; render as hyphen or space
  '\u200D': '',   // ZWJ — remove
  '\u200E': '',   // LRM mark
  '\u200F': '',   // RLM mark
  '\u00A0': ' ',  // non-breaking space → regular space
};

// Persian/Arabic digits
const DIGITS = {
  '\u06F0': '0', '\u06F1': '1', '\u06F2': '2', '\u06F3': '3',
  '\u06F4': '4', '\u06F5': '5', '\u06F6': '6', '\u06F7': '7',
  '\u06F8': '8', '\u06F9': '9',
  // Arabic-Indic digits (may appear)
  '\u0660': '0', '\u0661': '1', '\u0662': '2', '\u0663': '3',
  '\u0664': '4', '\u0665': '5', '\u0666': '6', '\u0667': '7',
  '\u0668': '8', '\u0669': '9',
};

module.exports = {
  CONSONANT_MAP,
  DIGRAPHS,
  VOWEL_DIACRITICS,
  SPECIAL,
  DIGITS,
};