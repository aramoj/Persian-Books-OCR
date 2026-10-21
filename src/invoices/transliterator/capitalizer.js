// Capitalization rules: clean, consistent capitalization
// - First letter of each field capitalized
// - "al-" article always lowercase
// - Proper nouns capitalized (from exception dictionary)
// - No random mid-word capitalization

'use strict';

const { PROPER_NOUNS } = require('./arabicLoans');

// Capitalize the first letter of a string, leaving the rest as-is
// Only capitalizes the first LOWERCASE letter found; does NOT change already-uppercase letters
// Treats diacritic letters (Ḥ, ṣ, ṭ, ẓ, Ā, Ī, Ū) as already-capitalized
function capitalizeFirst(s) {
  if (!s || s.length === 0) return s;
  // Uppercase letters including diacritic uppercase (Ḥ Ṣ Ṭ ẓ Ā Ī Ū etc.)
  // These are Latin letters with combining marks — check the base letter
  const upperBase = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z']);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    // Check for combining marks (U+0300-U+036F) — skip them, look at the base letter
    if (ch.charCodeAt(0) >= 0x0300 && ch.charCodeAt(0) <= 0x036F) {
      continue;
    }
    if (/[a-z]/.test(ch)) {
      // Only capitalize if no uppercase letter has been seen yet
      const before = s.substring(0, i);
      // Check if there's already an uppercase base letter before this position
      let hasUpper = false;
      for (let j = 0; j < before.length; j++) {
        const bch = before[j];
        if (bch.charCodeAt(0) >= 0x0300 && bch.charCodeAt(0) <= 0x036F) continue;
        if (/[A-Z]/.test(bch)) { hasUpper = true; break; }
      }
      if (!hasUpper) {
        return before + ch.toUpperCase() + s.substring(i + 1);
      }
      return s;
    }
    // If it's already uppercase (including diacritic uppercase like Ḥ), stop
    if (/[A-Z]/.test(ch)) {
      return s;
    }
  }
  return s;
}

// Apply clean capitalization to a name field (last name, first name, place, publisher)
// Names use Title Case: first letter of each word capitalized
function capitalizeName(s) {
  if (!s) return s;
  return s.split(' ').map(word => {
    if (!word) return word;
    // Don't capitalize "al-", "va", "dar", "az", "bā", "bih", "kih"
    const lowerWords = ['al-', 'va', 'dar', 'az', 'bā', 'bih', 'kih', 'ast', 'al-dīn', 'al-rasūl', 'al-ḥusayn', 'al-vahāb'];
    if (lowerWords.includes(word.toLowerCase())) {
      return word.toLowerCase();
    }
    return capitalizeFirst(word);
  }).join(' ');
}

// Apply clean capitalization to a title field
// Titles use Sentence case: first word capitalized, rest lowercase
// except proper nouns which are always capitalized
function capitalizeTitle(s) {
  if (!s) return s;
  // Split into words
  const words = s.split(' ');
  const result = words.map((word, idx) => {
    if (!word) return word;
    // Check if this word (or multi-word phrase) is a proper noun
    // For multi-word proper nouns like "Sīb surkh", check the full remaining string
    const remaining = words.slice(idx).join(' ');
    for (const pn of PROPER_NOUNS) {
      if (remaining.toLowerCase().startsWith(pn.toLowerCase())) {
        // Found a proper noun — return it as-is (already capitalized in dictionary)
        return pn + remaining.substring(pn.length);
      }
    }
    // First word of title: capitalize
    if (idx === 0) {
      return capitalizeFirst(word);
    }
    // "al-" always lowercase
    if (word.toLowerCase() === 'al-') {
      return 'al-';
    }
    // Lowercase words in titles
    const lowerWords = ['va', 'dar', 'az', 'bā', 'bih', 'kih', 'ast', 'al-', 'yah', 'hā', 'hāy'];
    if (lowerWords.includes(word.toLowerCase())) {
      return word.toLowerCase();
    }
    // Default: lowercase
    return word.toLowerCase();
  });
  // Rejoin, but we need to handle the proper-noun replacement carefully
  // The above approach is flawed for multi-word proper nouns. Let's do it differently.
  return applyProperNouns(s);
}

// Apply proper noun capitalization to a title
// First, lowercase everything, then capitalize the first word and any proper nouns
function applyProperNouns(s) {
  if (!s) return s;
  // Start with all lowercase
  let result = s.toLowerCase();
  // Capitalize first letter
  result = capitalizeFirst(result);
  // Find and replace proper nouns (case-insensitive)
  // Sort by length descending so longer matches take priority
  const sortedNouns = [...PROPER_NOUNS].sort((a, b) => b.length - a.length);
  for (const pn of sortedNouns) {
    // Case-insensitive replace, but only whole words
    const pnLower = pn.toLowerCase();
    // Use a regex with word boundaries (but ʻ and ʼ are not word chars, so be careful)
    // Simple approach: split and rejoin
    const parts = result.split(' ');
    for (let i = 0; i < parts.length; i++) {
      // Check single-word match
      if (parts[i].toLowerCase() === pnLower) {
        parts[i] = pn;
      }
      // Check multi-word match
      const phrase = parts.slice(i, i + pn.split(' ').length).join(' ');
      if (phrase.toLowerCase() === pnLower) {
        for (let j = 0; j < pn.split(' ').length; j++) {
          parts[i + j] = pn.split(' ')[j];
        }
      }
    }
    result = parts.join(' ');
  }
  return result;
}

module.exports = {
  capitalizeFirst,
  capitalizeName,
  capitalizeTitle,
};