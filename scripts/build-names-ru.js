import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import gedcom from 'gedcom';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OLD_TOKENS = path.join(__dirname, '../data/name-tokens-ru.json');
const GEDCOM_FILE = path.join(__dirname, '../data/TrubetskoyFamilyTree.ged');
const OUTPUT = path.join(__dirname, '../data/names-ru.json');

// Load old token dictionary
const oldTokens = JSON.parse(fs.readFileSync(OLD_TOKENS, 'utf-8'));

// Strip leading/trailing punctuation (parens, quotes, commas, etc.) from a string
function stripPunctuation(s) {
  return s.replace(/^[^a-zA-Z\u0400-\u04FF\u00C0-\u024F'-]+|[^a-zA-Z\u0400-\u04FF\u00C0-\u024F'-]+$/g, '');
}

// Step 1: Extract clean translations from old dictionary
const cleanMap = new Map();
let nullCount = 0;
let translatedCount = 0;
let skippedCount = 0;

for (const [key, value] of Object.entries(oldTokens)) {
  const bareKey = stripPunctuation(key);
  if (!bareKey) {
    skippedCount++;
    continue;
  }

  if (value === null) {
    nullCount++;
    // Don't overwrite a real translation with null
    if (!cleanMap.has(bareKey)) {
      cleanMap.set(bareKey, null);
    }
    continue;
  }

  const bareValue = stripPunctuation(value);
  if (bareValue) {
    // Real translation — always prefer over null
    cleanMap.set(bareKey, bareValue);
    translatedCount++;
  }
}

console.log(`Old dictionary: ${Object.keys(oldTokens).length} entries`);
console.log(`  ${translatedCount} with translations, ${nullCount} null, ${skippedCount} skipped`);

// Step 2: Parse all names from the GEDCOM to find every bare word we need
const gedcomData = fs.readFileSync(GEDCOM_FILE, 'utf-8');
const parsed = gedcom.parse(gedcomData);
const tree = parsed.children;

const allNames = [];
tree.forEach(record => {
  if (record.type === 'INDI') {
    record.children.forEach(item => {
      if (item.type === 'NAME') {
        const name = (item.value || '').replace(/\//g, '').trim();
        if (name) allNames.push(name);
      }
    });
  }
});

console.log(`\nFound ${allNames.length} names in GEDCOM`);

// Step 3: Parse names into segments, extract bare words
function parseNameSegments(name) {
  const segments = [];
  const regex = /(\([^)]*\))|("[^"]*")|([^("]+)/g;
  let m;
  while ((m = regex.exec(name)) !== null) {
    if (m[1]) segments.push({ type: 'paren', raw: m[1] });
    else if (m[2]) segments.push({ type: 'quoted', raw: m[2] });
    else if (m[3] && m[3].trim()) segments.push({ type: 'regular', raw: m[3] });
  }
  return segments;
}

const allBareWords = new Set();
for (const name of allNames) {
  const segments = parseNameSegments(name);
  for (const seg of segments) {
    let inner = seg.raw;
    if (seg.type === 'paren') inner = inner.slice(1, -1);
    else if (seg.type === 'quoted') inner = inner.slice(1, -1);
    const words = inner.split(/\s+/).filter(w => w);
    for (const w of words) {
      const bare = stripPunctuation(w);
      if (bare) allBareWords.add(bare);
    }
  }
}

console.log(`Found ${allBareWords.size} unique bare words across all names`);

// Step 4: Build the final dictionary
// Only include words that actually appear in the GEDCOM names AND have translations
const finalDict = {};
let withTranslation = 0;
let untranslated = 0;
const untranslatedList = [];

// Sort words alphabetically for the output
const sortedWords = [...allBareWords].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));

for (const word of sortedWords) {
  if (cleanMap.has(word)) {
    const value = cleanMap.get(word);
    if (value !== null) {
      finalDict[word] = value;
      withTranslation++;
    } else {
      // null = untranslated, omit from dict (word stays as-is in output)
      untranslated++;
      untranslatedList.push(word);
    }
  } else {
    // Not in old dictionary at all
    untranslated++;
    untranslatedList.push(word);
  }
}

// "of", "the" etc. are linkers — they are part of SURNAME_PARTICLES in convert-gedcom.js
// and trigger multi-word lookup (e.g. "of Polotsk" → "Полоцкая"). They should NOT be
// added as null (which would drop them). If no multi-word match exists, they are preserved as-is.

console.log(`\nFinal dictionary: ${Object.keys(finalDict).length} entries`);
console.log(`  ${withTranslation} with translations`);
console.log(`  ${untranslated} words with no translation (omitted — will keep English form)`);

// Write output
fs.writeFileSync(OUTPUT, JSON.stringify(finalDict, null, 2) + '\n');
console.log(`\nWritten to ${OUTPUT}`);

// Show sample untranslated words
console.log(`\nSample untranslated words (first 50):`);
for (const w of untranslatedList.slice(0, 50)) {
  console.log(`  ${w}`);
}
