'use strict';

// Starter exceptions; the original dictionary is missing from this project.
const ARABIC_LOAN_WORDS = new Map([
  ['\u062a\u0647\u0631\u0627\u0646', 'Tihr\u0101n'],
  ['\u0631\u0636\u0627', 'Riz\u0324\u0101'],
  ['\u062a\u0627\u0631\u06cc\u062e', 't\u0101r\u012bkh'],
  ['\u062e\u0646\u062f\u0647', 'khandih'],
  ['\u0646\u06af\u0627\u0647', 'Nig\u0101h'],
]);

const PROPER_NOUNS = new Set([
  'Tihr\u0101n',
  'Riz\u0324\u0101',
  'Nig\u0101h',
]);

module.exports = { ARABIC_LOAN_WORDS, PROPER_NOUNS };
