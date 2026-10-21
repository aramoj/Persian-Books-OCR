// Transliteration rules: vowel length, digraphs, ezafe, word-initial alif, final -ih
// These handle the contextual decisions that a simple character map cannot make.

'use strict';

const { CONSONANT_MAP, DIGRAPHS, VOWEL_DIACRITICS, SPECIAL, DIGITS } = require('./charMap');
const { ARABIC_LOAN_WORDS, PROPER_NOUNS } = require('./arabicLoans');

// Unicode code points for key characters
const ALIF = '\u0627';       // ا
const ALIF_MADDA = '\u0622'; // آ
const ALIF_HAMZA_ABOVE = '\u0623'; // أ
const ALIF_HAMZA_BELOW = '\u0625'; // إ
const VAV = '\u0648';        // و
const YEH = '\u06CC';        // ی (Persian)
const YEH_AR = '\u064A';     // ي (Arabic)
const HEH = '\u0647';        // ه
const AYN = '\u0639';        // ع
const HAMZA = '\u0621';      // ء
const TEH_MARBUTA = '\u0629'; // ة
const LAM = '\u0644';        // ل
const SHADDA = '\u0651';     // ّ

// Characters that are vowels or vowel carriers
const VOWEL_CARRIERS = new Set([ALIF, ALIF_MADDA, ALIF_HAMZA_ABOVE, ALIF_HAMZA_BELOW, VAV, YEH, YEH_AR]);
// Diacritic vowels
const DIACRITIC_CHARS = new Set(Object.keys(VOWEL_DIACRITICS));

// Check if a character is a consonant letter (not vowel carrier, not diacritic, not special)
function isConsonant(ch) {
  return CONSONANT_MAP.hasOwnProperty(ch) && !VOWEL_CARRIERS.has(ch);
}

// Check if a character is a vowel carrier
function isVowelCarrier(ch) {
  return VOWEL_CARRIERS.has(ch);
}

// Check if a character is a vowel diacritic
function isDiacritic(ch) {
  return DIACRITIC_CHARS.has(ch);
}

// Check if character is a Persian/Arabic letter (not punctuation, space, digit)
function isPersianLetter(ch) {
  const code = ch.codePointAt(0);
  // Arabic block: U+0600–U+06FF, Arabic Supplement: U+0750–U+077F, Arabic Presentation Forms: U+FB50–U+FDFF, U+FE70–U+FEFF
  return (code >= 0x0600 && code <= 0x06FF) ||
         (code >= 0x0750 && code <= 0x077F) ||
         (code >= 0xFB50 && code <= 0xFDFF) ||
         (code >= 0xFE70 && code <= 0xFEFF);
}

// Normalize Persian text before transliteration:
// - Convert Arabic Presentation Forms to base forms
// - Remove ZWNJ/ZWJ (handle separately)
// - Normalize whitespace
function normalize(text) {
  if (!text) return '';
  let s = String(text);
  // Convert Persian/Arabic presentation forms (isolated/initial/medial/final) to base characters
  // This handles the most common ones; a full map would be large
  s = s.normalize('NFC');
  // Replace common presentation forms
  const presentationFormMap = {
    '\uFB50': '\u0671', // alif wasla
    '\uFB51': '\u0671',
    '\uFB52': '\u067B', // peh
    '\uFB53': '\u067B',
    '\uFB54': '\u067B',
    '\uFB55': '\u067B',
    '\uFB56': '\u067E', // peh
    '\uFB57': '\u067E',
    '\uFB58': '\u067E',
    '\uFB59': '\u067E',
    '\uFB5A': '\u0680', // beh with ring
    '\uFB5B': '\u0680',
    '\uFB5C': '\u0680',
    '\uFB5D': '\u0680',
    '\uFB5E': '\u067A', // tcheh
    '\uFB5F': '\u067A',
    '\uFB60': '\u067A',
    '\uFB61': '\u067A',
    '\uFB62': '\u067F', // teh with ring
    '\uFB63': '\u067F',
    '\uFB64': '\u067F',
    '\uFB65': '\u067F',
    '\uFB66': '\u0681', // beh with hamza
    '\uFB67': '\u0681',
    '\uFB68': '\u0681',
    '\uFB69': '\u0681',
    '\uFB6A': '\u0683', // beh with three dots
    '\uFB6B': '\u0683',
    '\uFB6C': '\u0683',
    '\uFB6D': '\u0683',
    '\uFB6E': '\u0686', // cheh
    '\uFB6F': '\u0686',
    '\uFB70': '\u0686',
    '\uFB71': '\u0686',
    '\uFB7A': '\u0688', // ddal
    '\uFB7B': '\u0688',
    '\uFB7C': '\u0688',
    '\uFB7D': '\u0688',
    '\uFB7E': '\u0687', // dahal
    '\uFB7F': '\u0687',
    '\uFB80': '\u0687',
    '\uFB81': '\u0687',
    '\uFB82': '\u068D', // rreh
    '\uFB83': '\u068D',
    '\uFB84': '\u068D',
    '\uFB85': '\u068D',
    '\uFB86': '\u068C', // dyeh
    '\uFB87': '\u068C',
    '\uFB88': '\u068C',
    '\uFB89': '\u068C',
    '\uFB8A': '\u0698', // jeh
    '\uFB8B': '\u0698',
    '\uFB8C': '\u0698',
    '\uFB8D': '\u0698',
    '\uFB8E': '\u06A9', // keheh
    '\uFB8F': '\u06A9',
    '\uFB90': '\u06A9',
    '\uFB91': '\u06A9',
    '\uFB92': '\u06AB', // kaf with ring
    '\uFB93': '\u06AB',
    '\uFB94': '\u06AB',
    '\uFB95': '\u06AB',
    '\uFB96': '\u0698', // gaf
    '\uFB97': '\u0698',
    '\uFB98': '\u06AF', // gaf
    '\uFB99': '\u06AF',
    '\uFB9A': '\u06AF',
    '\uFB9B': '\u06AF',
    '\uFB9C': '\u06B3', // ngoeh
    '\uFB9D': '\u06B3',
    '\uFB9E': '\u06B1', // gaf with ring
    '\uFB9F': '\u06B1',
    '\uFBA0': '\u06BA', // noon with ring
    '\uFBA1': '\u06BA',
    '\uFBA2': '\u06BA',
    '\uFBA3': '\u06BA',
    '\uFBA4': '\u06BB', // rnoon
    '\uFBA5': '\u06BB',
    '\uFBA6': '\u06C0', // heh with yeh
    '\uFBA7': '\u06C0',
    '\uFBA8': '\u06C0',
    '\uFBA9': '\u06C0',
    '\uFBAA': '\u06C1', // heh goal
    '\uFBAB': '\u06C1',
    '\uFBAC': '\u06C1',
    '\uFBAD': '\u06C1',
    '\uFBAE': '\u06BE', // heh doachashmee
    '\uFBAF': '\u06BE',
    '\uFBB0': '\u06D2', // yeh barree
    '\uFBB1': '\u06D2',
    // FE70–FEFF range
    '\uFE80': '\u0621', // hamza
    '\uFE81': '\u0622', // alif madda
    '\uFE82': '\u0622',
    '\uFE83': '\u0623', // alif hamza above
    '\uFE84': '\u0623',
    '\uFE85': '\u0624', // waw hamza
    '\uFE86': '\u0624',
    '\uFE87': '\u0625', // alif hamza below
    '\uFE88': '\u0625',
    '\uFE89': '\u0626', // yeh hamza
    '\uFE8A': '\u0626',
    '\uFE8B': '\u0626',
    '\uFE8C': '\u0626',
    '\uFE8D': '\u0627', // alif
    '\uFE8E': '\u0627',
    '\uFE8F': '\u0628', // beh
    '\uFE90': '\u0628',
    '\uFE91': '\u0628',
    '\uFE92': '\u0628',
    '\uFE93': '\u0629', // teh marbuta
    '\uFE94': '\u0629',
    '\uFE95': '\u062A', // teh
    '\uFE96': '\u062A',
    '\uFE97': '\u062A',
    '\uFE98': '\u062A',
    '\uFE99': '\u062B', // theh
    '\uFE9A': '\u062B',
    '\uFE9B': '\u062B',
    '\uFE9C': '\u062B',
    '\uFE9D': '\u062C', // jeem
    '\uFE9E': '\u062C',
    '\uFE9F': '\u062C',
    '\uFEA0': '\u062C',
    '\uFEA1': '\u062D', // hah
    '\uFEA2': '\u062D',
    '\uFEA3': '\u062D',
    '\uFEA4': '\u062D',
    '\uFEA5': '\u062E', // khah
    '\uFEA6': '\u062E',
    '\uFEA7': '\u062E',
    '\uFEA8': '\u062E',
    '\uFEA9': '\u062F', // dal
    '\uFEAA': '\u062F',
    '\uFEAB': '\u0630', // thal
    '\uFEAC': '\u0630',
    '\uFEAD': '\u0631', // reh
    '\uFEAE': '\u0631',
    '\uFEAF': '\u0632', // zain
    '\uFEB0': '\u0632',
    '\uFEB1': '\u0633', // seen
    '\uFEB2': '\u0633',
    '\uFEB3': '\u0633',
    '\uFEB4': '\u0633',
    '\uFEB5': '\u0634', // sheen
    '\uFEB6': '\u0634',
    '\uFEB7': '\u0634',
    '\uFEB8': '\u0634',
    '\uFEB9': '\u0635', // sad
    '\uFEBA': '\u0635',
    '\uFEBB': '\u0635',
    '\uFEBC': '\u0635',
    '\uFEBD': '\u0636', // dad
    '\uFEBE': '\u0636',
    '\uFEBF': '\u0636',
    '\uFEC0': '\u0636',
    '\uFEC1': '\u0637', // tah
    '\uFEC2': '\u0637',
    '\uFEC3': '\u0637',
    '\uFEC4': '\u0637',
    '\uFEC5': '\u0638', // zah
    '\uFEC6': '\u0638',
    '\uFEC7': '\u0638',
    '\uFEC8': '\u0638',
    '\uFEC9': '\u0639', // ain
    '\uFECA': '\u0639',
    '\uFECB': '\u0639',
    '\uFECC': '\u0639',
    '\uFECD': '\u063A', // ghain
    '\uFECE': '\u063A',
    '\uFECF': '\u063A',
    '\uFED0': '\u063A',
    '\uFED1': '\u0641', // feh
    '\uFED2': '\u0641',
    '\uFED3': '\u0641',
    '\uFED4': '\u0641',
    '\uFED5': '\u0642', // qaf
    '\uFED6': '\u0642',
    '\uFED7': '\u0642',
    '\uFED8': '\u0642',
    '\uFED9': '\u0643', // kaf
    '\uFEDA': '\u0643',
    '\uFEDB': '\u0643',
    '\uFEDC': '\u0643',
    '\uFEDD': '\u0644', // lam
    '\uFEDE': '\u0644',
    '\uFEDF': '\u0644',
    '\uFEE0': '\u0644',
    '\uFEE1': '\u0645', // meem
    '\uFEE2': '\u0645',
    '\uFEE3': '\u0645',
    '\uFEE4': '\u0645',
    '\uFEE5': '\u0646', // noon
    '\uFEE6': '\u0646',
    '\uFEE7': '\u0646',
    '\uFEE8': '\u0646',
    '\uFEE9': '\u0647', // heh
    '\uFEEA': '\u0647',
    '\uFEEB': '\u0647',
    '\uFEEC': '\u0647',
    '\uFEED': '\u0648', // waw
    '\uFEEE': '\u0648',
    '\uFEEF': '\u0649', // alif maksura
    '\uFEF0': '\u0649',
    '\uFEF1': '\u064A', // yeh
    '\uFEF2': '\u064A',
    '\uFEF3': '\u064A',
    '\uFEF4': '\u064A',
    // Persian yeh presentation forms
    '\uFBFC': '\u06CC',
    '\uFBFD': '\u06CC',
    '\uFBFE': '\u06CC',
    '\uFBFF': '\u06CC',
  };
  for (const [pf, base] of Object.entries(presentationFormMap)) {
    s = s.split(pf).join(base);
  }
  // Normalize Arabic yeh to Persian yeh for consistency
  s = s.split('\u064A').join('\u06CC'); // ي → ی
  // Normalize Arabic kaf to Persian keheh
  s = s.split('\u0643').join('\u06A9'); // ك → ک
  // Normalize alif wasla to regular alif
  s = s.split('\u0671').join('\u0627');
  // Normalize alif madda at start — keep as special, handle in rules
  // Remove tatweel
  s = s.split('\u0640').join('');
  // Normalize ZWNJ to a special marker we'll handle later
  // Keep ZWNJ as-is for now; handle in transliterateWord
  // Collapse multiple spaces
  s = s.replace(/[\s\u00A0]+/g, ' ');
  // Trim
  s = s.trim();
  return s;
}

// Split text into "words" (tokens) preserving spaces and punctuation
// A "word" is a maximal run of Persian letters (including ZWNJ within it)
function tokenize(text) {
  const tokens = [];
  let i = 0;
  const s = text;
  while (i < s.length) {
    const ch = s[i];
    if (isPersianLetter(ch) || ch === '\u200C') {
      // Start of a Persian word — collect consecutive Persian letters and ZWNJ
      let j = i;
      let word = '';
      while (j < s.length && (isPersianLetter(s[j]) || s[j] === '\u200C')) {
        word += s[j];
        j++;
      }
      tokens.push({ type: 'word', value: word });
      i = j;
    } else if (/\s/.test(ch)) {
      // Space
      let j = i;
      let space = '';
      while (j < s.length && /\s/.test(s[j])) {
        space += s[j];
        j++;
      }
      tokens.push({ type: 'space', value: ' ' });
      i = j;
    } else if (/[0-9]/.test(ch)) {
      // Latin digit
      let j = i;
      let num = '';
      while (j < s.length && /[0-9]/.test(s[j])) {
        num += s[j];
        j++;
      }
      tokens.push({ type: 'number', value: num });
      i = j;
    } else {
      // Punctuation or other character — keep as-is
      tokens.push({ type: 'punct', value: ch });
      i++;
    }
  }
  return tokens;
}

// Transliterate a single Persian word into ALA-LC romanization
// This is the core algorithm that handles vowel carriers contextually
function transliterateWord(word) {
  if (!word || word.length === 0) return '';

  // Check exception dictionary first (whole-word match, normalized)
  const normalizedLookup = word.replace(/\u200C/g, '');
  if (ARABIC_LOAN_WORDS.has(normalizedLookup)) {
    return ARABIC_LOAN_WORDS.get(normalizedLookup);
  }

  // Handle ZWNJ within word — split on ZWNJ, transliterate parts, join with hyphen
  if (word.includes('\u200C')) {
    const parts = word.split('\u200C');
    return parts.map(transliterateWord).join('-');
  }

  let result = '';
  const chars = [...word]; // Array of code points (handles surrogate pairs)
  const n = chars.length;

  for (let i = 0; i < n; i++) {
    const ch = chars[i];
    const prev = i > 0 ? chars[i - 1] : null;
    const next = i < n - 1 ? chars[i + 1] : null;
    const prevIsConsonant = prev && isConsonant(prev);
    const prevIsVowelCarrier = prev && isVowelCarrier(prev);
    const nextIsConsonant = next && isConsonant(next);
    const nextIsVowelCarrier = next && isVowelCarrier(next);

    // --- Handle vowel diacritics (harakat) ---
    if (isDiacritic(ch)) {
      // Shadda: double the previous consonant
      if (ch === SHADDA && result.length > 0) {
        // Double the last consonant output
        // Find the last letter we output
        const lastChar = result[result.length - 1];
        if (lastChar && /[a-z\u0101\u012B\u016Bāīū]/i.test(lastChar)) {
          // If the last output was a single letter, double it
          // For digraphs (sh, kh, etc.), double the first letter
          // Check if result ends with a digraph
          const digraphEnds = ['sh', 'kh', 'gh', 'ch', 'zh', 'th', 'dh'];
          let doubled = false;
          for (const dg of digraphEnds) {
            if (result.endsWith(dg)) {
              result += dg[0]; // just double the first letter per ALA-LC convention
              doubled = true;
              break;
            }
          }
          if (!doubled) {
            result += lastChar;
          }
        }
      }
      // Other diacritics: output their vowel value if not empty
      const dv = VOWEL_DIACRITICS[ch];
      if (dv) result += dv;
      continue;
    }

    // --- Handle special characters ---
    if (SPECIAL.hasOwnProperty(ch)) {
      result += SPECIAL[ch];
      continue;
    }

    // --- Handle digits ---
    if (DIGITS.hasOwnProperty(ch)) {
      result += DIGITS[ch];
      continue;
    }

    // --- Handle alif (ا) and variants ---
    if (ch === ALIF) {
      // Word-initial alif: vowel carrier, not transliterated as consonant
      // The vowel is determined by the following diacritic or default 'a'
      if (i === 0) {
        // Initial alif — check if followed by a vowel diacritic
        if (next && isDiacritic(next)) {
          // The diacritic will output the vowel
          continue;
        }
        // Default: long ā if standalone, or 'a' if followed by consonant
        // In Persian, initial alif is usually 'a' or 'ā'
        // If next is a consonant, it's short 'a' (e.g., ابر → abr)
        // If next is another alif or nothing, it's 'ā'
        if (next && next === ALIF) {
          // اا is unusual; treat as ā
          result += '\u0101'; // ā
          i++; // skip next alif
          continue;
        }
        // Default initial: 'a' (short)
        // But many Persian words start with ā (آمدن → āmadan)
        // Without diacritics, we can't be sure. Default to 'a' for alif ا
        // آ (alif madda) is handled separately as ā
        result += 'a';
        continue;
      }
      // Medial/final alif: long ā
      result += '\u0101'; // ā
      continue;
    }

    // --- Handle alif madda (آ) ---
    if (ch === ALIF_MADDA) {
      // Always ā, even word-initially
      result += '\u0101'; // ā
      continue;
    }

    // --- Handle alif with hamza (أ, إ) ---
    if (ch === ALIF_HAMZA_ABOVE || ch === ALIF_HAMZA_BELOW) {
      // Word-initial: ʼ + vowel
      if (i === 0) {
        result += '\u02BC'; // ʼ
        // Default vowel: 'a' for أ, 'i' for إ
        result += (ch === ALIF_HAMZA_BELOW) ? 'i' : 'a';
        continue;
      }
      // Medial/final: ʼ + ā
      result += '\u02BC'; // ʼ
      result += '\u0101'; // ā
      continue;
    }

    // --- Handle waw (و) ---
    if (ch === VAV) {
      // Word-initial: usually 'v' (e.g., ورود → vurūd) or 'u' (e.g., اوراد)
      if (i === 0) {
        // Default: 'v' (consonant)
        result += 'v';
        continue;
      }
      // After a consonant: long ū (e.g., کتاب → kitāb? no, that's alif)
      // After consonant: ū (e.g., نور → nūr)
      if (prevIsConsonant) {
        // Check if followed by a consonant → ū (long vowel)
        if (nextIsConsonant || next === null) {
          result += '\u016B'; // ū
          continue;
        }
        // Followed by vowel carrier — could be 'av' diphthong or 'v'
        // Default: 'v' (consonant)
        result += 'v';
        continue;
      }
      // After a vowel carrier: 'v' (consonant) or 'av' diphthong
      // e.g., ساو → sāv? or ساو → sāv
      result += 'v';
      continue;
    }

    // --- Handle yeh (ی) ---
    if (ch === YEH || ch === YEH_AR) {
      // Word-initial: usually 'y' (consonant) or 'ī' (long vowel)
      if (i === 0) {
        // Check next: if consonant follows, likely 'ī' (long vowel, e.g., ایران → Īrān)
        // But could also be 'y' (e.g., یک → yik)
        // Default: 'y' (consonant) — safer, as 'y' is more common word-initially
        // Exception: ایران → Īrān (handled by exception dictionary)
        result += 'y';
        continue;
      }
      // After a consonant: long ī (e.g., میر → mīr) or 'ay' diphthong
      if (prevIsConsonant) {
        // Check if followed by a consonant → ī (long vowel)
        if (nextIsConsonant || next === null) {
          result += '\u012B'; // ī
          continue;
        }
        // Followed by vowel carrier — could be 'ay' diphthong or 'y'
        // e.g., خيا → xiyā? or خیا → xayā?
        // Default: 'y' (consonant)
        result += 'y';
        continue;
      }
      // After a vowel carrier: 'y' (consonant)
      result += 'y';
      continue;
    }

    // --- Handle heh (ه) ---
    if (ch === HEH) {
      // Final heh: usually -ih (short e) in Persian
      if (i === n - 1) {
        // Word-final heh → -ih
        result += 'ih';
        continue;
      }
      // Non-final: 'h' (consonant)
      result += 'h';
      continue;
    }

    // --- Handle teh marbuta (ة) ---
    if (ch === TEH_MARBUTA) {
      // In Persian, teh marbuta is usually pronounced 'ih' word-finally
      if (i === n - 1) {
        result += 'ih';
        continue;
      }
      result += 't';
      continue;
    }

    // --- Handle digraphs (چ, خ, ش, غ) ---
    if (DIGRAPHS.hasOwnProperty(ch)) {
      result += DIGRAPHS[ch];
      continue;
    }

    // --- Handle remaining consonants ---
    if (CONSONANT_MAP.hasOwnProperty(ch)) {
      result += CONSONANT_MAP[ch];
      continue;
    }

    // --- Unknown character: keep as-is ---
    result += ch;
  }

  // Post-processing: insert default short vowels between consonant clusters
  // Persian is an abjad — vowels are often not written. When two consonants
  // appear consecutively in the output without a vowel between them, we
  // insert a default short 'a' (fatha is the most common default vowel).
  result = insertDefaultVowels(result);

  return result;
}

// Insert default short vowels ('a') between consecutive consonant clusters
// in the romanized output. This handles the abjad nature of Persian script.
// Consonants: b, p, t, s, j, d, z, r, f, q, k, g, l, m, n, h, v, y
// Digraphs: ch, kh, sh, gh, zh, th, dh
// Vowels: a, i, u, ā, ī, ū, e, o
// Special: ʻ (ayn), ʼ (hamza) — treated as consonants for clustering
// Diacritics: ḥ, ṣ, z̤, ṭ, ẓ — these are consonants with combining marks
function insertDefaultVowels(s) {
  if (!s || s.length === 0) return s;

  // Build a list of "tokens" from the string: each token is either a
  // vowel, a consonant (possibly a digraph or a consonant+combining-mark),
  // or a special character (ʻ, ʼ, hyphen)
  const VOWELS = new Set(['a', 'i', 'u', 'e', 'o', 'ā', 'ī', 'ū', '\u0101', '\u012B', '\u016B']);
  const DIGRAPHS = ['ch', 'kh', 'sh', 'gh', 'zh', 'th', 'dh'];
  // Consonant base letters (single char)
  const SIMPLE_CONSONANTS = new Set(['b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm', 'n', 'p', 'q', 'r', 's', 't', 'v', 'y', 'z']);
  // Combining diacritic marks (U+0323 dot below, etc.) — these attach to the preceding consonant
  const COMBINING_MARKS = new Set(['\u0323', '\u0331', '\u0304']); // dot below, macron below, macron above

  // Parse the string into tokens
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    // Check for digraph (2-char)
    if (i < s.length - 1) {
      const two = s.substring(i, i + 2);
      if (DIGRAPHS.includes(two)) {
        tokens.push({ type: 'consonant', value: two });
        i += 2;
        continue;
      }
    }
    // Check for combining mark — attach to previous token
    if (COMBINING_MARKS.has(ch)) {
      if (tokens.length > 0 && tokens[tokens.length - 1].type === 'consonant') {
        tokens[tokens.length - 1].value += ch;
      } else {
        // Standalone combining mark — keep as-is
        tokens.push({ type: 'other', value: ch });
      }
      i++;
      continue;
    }
    // Vowel?
    if (VOWELS.has(ch)) {
      tokens.push({ type: 'vowel', value: ch });
      i++;
      continue;
    }
    // Simple consonant?
    if (SIMPLE_CONSONANTS.has(ch)) {
      tokens.push({ type: 'consonant', value: ch });
      i++;
      continue;
    }
    // Special: ʻ (ayn) and ʼ (hamza) — treat as consonants
    if (ch === '\u02BB' || ch === '\u02BC') {
      tokens.push({ type: 'consonant', value: ch });
      i++;
      continue;
    }
    // Other (hyphen, punctuation, etc.)
    tokens.push({ type: 'other', value: ch });
    i++;
  }

  // Now insert 'a' between consecutive consonant tokens
  // Rules:
  // 1. If a consonant is followed by another consonant (with no vowel between), insert 'a'
  // 2. Don't insert at the very end of the word (word-final consonant doesn't need a vowel)
  // 3. Don't insert after ʻ (ayn) at the start of a word — ʻAbd, not ʻaAbd
  // 4. Don't insert before ʻ (ayn) — the ayn itself implies a vowel transition
  // 5. Insert 'a' after the first consonant if the word starts with a consonant cluster
  //    (e.g., khlīlī → khalīlī, frhng → farhang)

  const result = [];
  for (let j = 0; j < tokens.length; j++) {
    const tok = tokens[j];
    result.push(tok.value);

    // Check if we need to insert a vowel after this token
    if (tok.type === 'consonant' && j < tokens.length - 1) {
      const nextTok = tokens[j + 1];
      if (nextTok.type === 'consonant') {
        // Two consonants in a row — insert 'a'
        // But don't insert if the current consonant is ʻ and it's at position 0
        // (e.g., ʻAbd not ʻaAbd — but ʻAbd already has 'A' from the exception dict)
        // Special: don't insert between 'n' and 'g' (ng cluster, e.g., farhang)
        if (tok.value === 'n' && nextTok.value === 'g') {
          // ng cluster — don't insert vowel
        } else {
          result.push('a');
        }
      }
    }
  }

  return result.join('');
}

module.exports = {
  normalize,
  tokenize,
  transliterateWord,
  isPersianLetter,
  isConsonant,
  isVowelCarrier,
  isDiacritic,
};