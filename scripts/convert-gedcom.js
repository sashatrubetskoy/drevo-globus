import gedcom from 'gedcom';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Accept GEDCOM file as CLI argument, or look for any .ged file in data/
const cliArg = process.argv[2];
let INPUT_FILE;
if (cliArg) {
  INPUT_FILE = path.resolve(cliArg);
} else {
  // Auto-detect: find the first .ged file in data/
  const dataDir = path.join(__dirname, '../data');
  const gedFiles = fs.readdirSync(dataDir).filter(f => f.endsWith('.ged'));
  if (gedFiles.length === 0) {
    console.error('No .ged file found in data/ directory.');
    console.error('Usage: npm run convert -- path/to/your-file.ged');
    console.error('   or: place a .ged file in the data/ folder and run npm run convert');
    process.exit(1);
  }
  if (gedFiles.length > 1) {
    console.warn(`Multiple .ged files found: ${gedFiles.join(', ')}. Using ${gedFiles[0]}.`);
    console.warn('To specify one: npm run convert -- data/your-file.ged');
  }
  INPUT_FILE = path.join(dataDir, gedFiles[0]);
}
console.log(`Input GEDCOM: ${INPUT_FILE}`);
const OUTPUT_FILE = path.join(__dirname, '../data/processed/family-data.json');
const GEOCODE_CACHE_FILE = path.join(__dirname, '../data/processed/geocode-cache.json');
const NAMES_RU_FILE = path.join(__dirname, '../data/names-ru.json');
const OVERRIDES_FILE = path.join(__dirname, '../data/overrides.json');
const OVERRIDES_DIR = path.join(__dirname, '../data/overrides');
const PLACE_NAMES_RU_FILE = path.join(__dirname, '../data/place-names-ru.json');

// Load Russian name mapping (clean bare-word dictionary) and alphabetize
let namesRu = {};
if (fs.existsSync(NAMES_RU_FILE)) {
  namesRu = JSON.parse(fs.readFileSync(NAMES_RU_FILE, 'utf-8'));
  const sorted = Object.keys(namesRu).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  const sortedObj = {};
  for (const k of sorted) sortedObj[k] = namesRu[k];
  namesRu = sortedObj;
  fs.writeFileSync(NAMES_RU_FILE, JSON.stringify(namesRu, null, 2) + '\n');
  console.log(`Loaded ${sorted.length} Russian name translations (alphabetized)`);
}

// Auto-generate feminine forms for all masculine surnames in dictionary
// e.g. "Trubetskoy" → "Трубецкой" generates "Trubetskaya" → "Трубецкая"
let femAdded = 0;
for (const [latin, cyrillic] of Object.entries(namesRu)) {
  if (!cyrillic || cyrillic === null) continue;
  // Handle hyphenated surnames: feminize each part
  if (latin.includes('-')) {
    const latinParts = latin.split('-');
    const cyrParts = cyrillic.split('-');
    if (latinParts.length === cyrParts.length) {
      const femLatin = latinParts.map(p => feminizeLatinSurname(p)).join('-');
      const femCyr = cyrParts.map(p => feminizeSurname(p)).join('-');
      if (femLatin !== latin && !(femLatin in namesRu)) {
        namesRu[femLatin] = femCyr;
        femAdded++;
      }
    }
    continue;
  }
  const femLatin = feminizeLatinSurname(latin);
  if (femLatin !== latin && !(femLatin in namesRu)) {
    const femCyr = feminizeSurname(cyrillic);
    namesRu[femLatin] = femCyr;
    femAdded++;
  }
}
if (femAdded > 0) console.log(`Generated ${femAdded} feminine name forms`);

function feminizeLatinSurname(s) {
  if (!s) return s;
  if (s.includes('-')) return s.split('-').map(feminizeLatinSurname).join('-');
  if (/sk[io]y$/i.test(s)) return s.replace(/sk[io]y$/i, 'skaya');
  if (/oy$/i.test(s)) return s.replace(/oy$/i, 'aya');
  if (/iy$/i.test(s)) return s.replace(/iy$/i, 'aya');
  if (/[oe]v$/i.test(s)) return s + 'a';
  if (/(?<![e])in$/i.test(s)) return s + 'a';
  if (/yn$/i.test(s)) return s + 'a';
  return s;
}

function feminizeSurname(surname) {
  if (!surname) return surname;
  if (surname.includes('-')) return surname.split('-').map(feminizeSurname).join('-');
  // Cyrillic
  if (surname.endsWith('ский')) return surname.slice(0, -4) + 'ская';
  if (surname.endsWith('ой')) return surname.slice(0, -2) + 'ая';
  if (surname.endsWith('ий')) return surname.slice(0, -2) + 'ая';
  if (surname.endsWith('ёв') || surname.endsWith('ев') ||
      surname.endsWith('ов') || surname.endsWith('ин') ||
      surname.endsWith('ын')) return surname + 'а';
  // Latin transliteration equivalents
  if (/sk[io]y$/i.test(surname)) return surname.replace(/sk[io]y$/i, 'skaya');
  if (/oy$/i.test(surname)) return surname.replace(/oy$/i, 'aya');
  if (/iy$/i.test(surname)) return surname.replace(/iy$/i, 'aya');
  if (/[oe]v$/i.test(surname)) return surname + 'a';
  if (/(?<![e])in$/i.test(surname)) return surname + 'a';
  if (/yn$/i.test(surname)) return surname + 'a';
  return surname;
}

// Particles that form part of a surname (von Meyendorff, de Montfort, etc.)
const SURNAME_PARTICLES = new Set(['von', 'de', 'van', 'der', 'di', 'du', 'la', 'le', 'und', 'of', 'the']);

// Synthesize display name from structured fields:
//   givenName middleName patronymic "nickname" (altName) surname surname2 suffix (née maidenName)
function synthesizeName(p) {
  const parts = [];
  if (p.givenName) parts.push(p.givenName);
  if (p.middleName) parts.push(p.middleName);
  if (p.patronymic) parts.push(p.patronymic);
  if (p.nickname) parts.push(`"${p.nickname}"`);
  if (p.altName) parts.push(`(${p.altName})`);
  if (p.surname) parts.push(p.surname);
  if (p.surname2) parts.push(p.surname2);
  if (p.suffix) parts.push(p.suffix);
  if (p.maidenName) parts.push(`(née ${p.maidenName})`);
  return parts.join(' ') || null;
}

function lookupWord(word) {
  // Try exact word first
  if (word in namesRu) return namesRu[word];
  // Strip trailing punctuation and try again
  const stripped = word.replace(/[,.:;!?]+$/, '');
  if (stripped !== word && stripped in namesRu) return namesRu[stripped];
  return undefined;
}

// keepNulls: if true, words mapped to null are kept (used inside parens/quotes
// where "of", "the" etc. are part of a title and should not be dropped)
function translateWords(words, keepNulls = false) {
  const result = [];
  let i = 0;
  while (i < words.length) {
    // If current word is a surname particle, try multi-word lookup
    if (SURNAME_PARTICLES.has(words[i].toLowerCase()) && i + 1 < words.length) {
      let matched = false;
      for (let j = words.length; j > i + 1; j--) {
        const multiWord = words.slice(i, j).join(' ');
        const translation = lookupWord(multiWord);
        if (translation !== undefined) {
          if (translation !== null) result.push(translation);
          else if (keepNulls) result.push(words.slice(i, j).join(' '));
          i = j;
          matched = true;
          break;
        }
      }
      if (!matched) {
        const translation = lookupWord(words[i]);
        if (translation === null && !keepNulls) { /* drop */ }
        else if (translation !== undefined && translation !== null) result.push(translation);
        else result.push(words[i]);
        i++;
      }
    } else {
      const translation = lookupWord(words[i]);
      if (translation === null && !keepNulls) { /* drop */ }
      else if (translation !== undefined && translation !== null) result.push(translation);
      else result.push(words[i]);
      i++;
    }
  }
  return result;
}

function translateName(name, sex) {
  if (!name) return name;

  // Parse name into segments: (parenthesized), "quoted", and regular text
  const segments = [];
  const regex = /(\([^)]*\))|("[^"]*")|([^("]+)/g;
  let m;
  while ((m = regex.exec(name)) !== null) {
    if (m[1]) segments.push({ type: 'paren', raw: m[1] });
    else if (m[2]) segments.push({ type: 'quoted', raw: m[2] });
    else if (m[3] && m[3].trim()) segments.push({ type: 'regular', raw: m[3] });
  }

  const translatedParts = [];

  for (const seg of segments) {
    if (seg.type === 'paren') {
      // Strip parens, translate inner words, re-wrap; drop "née" for Russian
      const inner = seg.raw.slice(1, -1).trim();
      if (!inner) continue;
      const words = inner.split(/\s+/).filter(w => w.toLowerCase() !== 'née');
      const translated = translateWords(words, true);
      if (translated.length > 0) {
        translatedParts.push('(' + translated.join(' ') + ')');
      }
    } else if (seg.type === 'quoted') {
      // Strip quotes, translate inner words, re-wrap (keep particles like "the")
      const inner = seg.raw.slice(1, -1).trim();
      if (!inner) continue;
      const words = inner.split(/\s+/);
      const translated = translateWords(words, true);
      if (translated.length > 0) {
        translatedParts.push('"' + translated.join(' ') + '"');
      }
    } else {
      // Regular text — split into words and translate
      const words = seg.raw.split(/\s+/).filter(w => w);
      const translated = translateWords(words);
      translatedParts.push(...translated);
    }
  }

  // Feminize the last word (surname) for females
  if (sex === 'F' && translatedParts.length > 1) {
    // Find the last non-parenthesized, non-quoted part to feminize
    for (let i = translatedParts.length - 1; i >= 0; i--) {
      const part = translatedParts[i];
      if (!part.startsWith('(') && !part.startsWith('"')) {
        translatedParts[i] = feminizeSurname(part);
        break;
      }
    }
  }

  return translatedParts.join(' ');
}

// Manual overrides for historical places that Nominatim gets wrong
const GEOCODE_OVERRIDES = {
  'Prussia':        { lat: 53.0, lng: 17.0 },
  'West Prussia':   { lat: 53.5, lng: 18.5 },
  'Livonia':        { lat: 57.5, lng: 25.0 },
  'Courland':       { lat: 56.8, lng: 23.0 },
  'Macedonia':      { lat: 41.5, lng: 21.7 },
  '1759':           null,  // date parsed as place
  'Lemberg, Amstetten, Niederösterreich, Austria': { lat: 49.8397, lng: 24.0297 },  // Lviv, not Austrian village
  'Akhtyrka, Moscow, Russia': { lat: 56.25, lng: 38.00 },   // Trubetskoy estate near Khotkovo
  'Menshovo, Podolsk, Russia': { lat: 55.38, lng: 37.50 },  // Lopukhin estate near Podolsk
  'Mikhailovskoye, Moscow Province, Russia': { lat: 55.73, lng: 37.26 },  // Meyendorff estate, Barvikha area
  'Estland Governorate, Russia': { lat: 59.44, lng: 24.75 },  // Tallinn area, Estonia
  'Vladimir Governorate, Russia': { lat: 56.13, lng: 40.41 },  // Vladimir city area
  'Serebryanka, Sverdlovsk Oblast, Russia': { lat: 57.9708, lng: 58.9378 },  // settlement near Nizhny Tagil
  'Nadezhdinsk, Russia': { lat: 59.5833, lng: 60.5667 },  // now Serov, Sverdlovsk Oblast
  'Kvareli, Kakheti, Georgian SSR': { lat: 41.9531, lng: 45.8156 },  // Kvareli, Kakheti, Georgia
  'Kirov District, South Kazakhstan Region, Kazakh SSR': { lat: 40.9167, lng: 68.1667 },  // Kirovsky Raion, South Kazakhstan
};

// Load or initialize geocode cache
let geocodeCache = {};
if (fs.existsSync(GEOCODE_CACHE_FILE)) {
  geocodeCache = JSON.parse(fs.readFileSync(GEOCODE_CACHE_FILE, 'utf-8'));
  console.log(`Loaded ${Object.keys(geocodeCache).length} cached geocodes`);
}

// Load Russian place name segments mapping
let placeNamesRu = {};
if (fs.existsSync(PLACE_NAMES_RU_FILE)) {
  placeNamesRu = JSON.parse(fs.readFileSync(PLACE_NAMES_RU_FILE, 'utf-8'));
  console.log(`Loaded ${Object.keys(placeNamesRu).length} Russian place name segments`);
}

function translatePlace(place) {
  if (!place) return place;
  const segments = place.split(', ');
  const translated = segments.map(seg => {
    const trimmed = seg.trim();
    // Normalize curly apostrophes (U+2019) to straight (U+0027) for lookup
    const normalized = trimmed.replace(/\u2019/g, "'");
    return placeNamesRu[trimmed] || placeNamesRu[normalized] || placeNamesRu[seg] || seg;
  });
  return translated.join(', ');
}

// Apply overrides (always take precedence)
for (const [place, coords] of Object.entries(GEOCODE_OVERRIDES)) {
  geocodeCache[place] = coords;
}

// Parse GEDCOM file
console.log('Parsing GEDCOM file...');
const gedcomData = fs.readFileSync(INPUT_FILE, 'utf-8');
const parsed = gedcom.parse(gedcomData);
const tree = parsed.children;

// Extract individuals
console.log('Extracting individuals...');
const familyMap = new Map();

// Parse all families first for generation calculation
tree.forEach(record => {
  if (record.type === 'FAM') {
    const family = {
      id: record.data.xref_id,
      husband: null,
      wife: null,
      children: []
    };

    record.children.forEach(item => {
      if (item.type === 'HUSB') family.husband = item.data.pointer;
      if (item.type === 'WIFE') family.wife = item.data.pointer;
      if (item.type === 'CHIL') family.children.push(item.data.pointer);
    });

    familyMap.set(family.id, family);
  }
});

// Parse ALL individuals into a map (full data including locations)
const allPeopleMap = new Map();
tree.forEach(record => {
  if (record.type === 'INDI') {
    const person = {
      id: record.data.xref_id,
      name: '',
      sex: null,
      locations: [],
      parentFamilyId: null,
      spouseFamilyIds: []
    };

    record.children.forEach(item => {
      if (item.type === 'NAME') {
        person.name = (item.value || '').replace(/\//g, '').trim();
        // Extract GIVN and SURN from child elements
        item.children?.forEach(sub => {
          if (sub.type === 'GIVN') person._givn = sub.value;
          if (sub.type === 'SURN') person._surn = sub.value;
        });
      }
      if (item.type === 'SEX') {
        person.sex = item.value;
      }
      if (item.type === 'FAMC') {
        person.parentFamilyId = item.data.pointer;
      }
      if (item.type === 'FAMS') {
        person.spouseFamilyIds.push(item.data.pointer);
      }

      if (item.type === 'BIRT') {
        let place = null;
        let date = null;
        item.children.forEach(sub => {
          if (sub.type === 'PLAC') place = sub.value;
          if (sub.type === 'DATE') date = sub.value;
        });
        if (place || date) {
          person.locations.push({
            type: 'birth',
            place: place,
            year: extractYear(date),
            date: date || null
          });
        }
      }

      if (item.type === 'DEAT') {
        let place = null;
        let date = null;
        item.children.forEach(sub => {
          if (sub.type === 'PLAC') place = sub.value;
          if (sub.type === 'DATE') date = sub.value;
        });
        if (place || date) {
          person.locations.push({
            type: 'death',
            place: place,
            year: extractYear(date),
            date: date || null
          });
        }
      }
    });

    allPeopleMap.set(person.id, person);
  }
});

// Derive structured name fields (givenName, patronymic, surname) from GEDCOM GIVN/SURN
const SLAVIC_PATRONYMIC = /^[A-Za-z\u00C0-\u024F]+(ovich|evich|ievich|ich|ovna|evna|ichna|inichna)$/i;

for (const person of allPeopleMap.values()) {
  if (!person._givn && !person._surn) continue;

  // Surname from SURN — but if it matches patronymic pattern, treat as patronymic instead
  if (person._surn) {
    const surnTrimmed = person._surn.trim();
    if (SLAVIC_PATRONYMIC.test(surnTrimmed)) {
      // Premodern Slavic: SURN is actually a patronymic (e.g., "Narimuntovich")
      if (!person.patronymic) person.patronymic = surnTrimmed;
    } else {
      person.surname = surnTrimmed;
    }
  }

  // Given name from GIVN — split into givenName + patronymic when patronymic detected
  if (person._givn) {
    const givnParts = person._givn.trim().split(/\s+/);
    if (givnParts.length >= 2) {
      // Check words after the first for patronymic pattern
      let patronymicIdx = -1;
      for (let i = 1; i < givnParts.length; i++) {
        if (SLAVIC_PATRONYMIC.test(givnParts[i])) {
          patronymicIdx = i;
          break;
        }
      }
      if (patronymicIdx > 0) {
        person.givenName = givnParts.slice(0, patronymicIdx).join(' ');
        person.patronymic = givnParts[patronymicIdx];
      } else {
        // No patronymic found — entire GIVN is givenName (Germanic, historical, etc.)
        person.givenName = person._givn.trim();
      }
    } else {
      person.givenName = person._givn.trim();
    }
  }

  // Clean up temp fields
  delete person._givn;
  delete person._surn;
}

// Merge overrides (supplementary locations not in GEDCOM)
// Supports either a single overrides.json file OR a directory of multiple JSON files
function loadOverrides() {
  const overrideFiles = [];

  // Check for overrides directory first (preferred)
  if (fs.existsSync(OVERRIDES_DIR) && fs.statSync(OVERRIDES_DIR).isDirectory()) {
    const files = fs.readdirSync(OVERRIDES_DIR)
      .filter(f => f.endsWith('.json') && f !== 'SCHEMA.json')
      .sort(); // Alphabetical order for deterministic merging
    for (const file of files) {
      overrideFiles.push({
        path: path.join(OVERRIDES_DIR, file),
        name: file
      });
    }
    if (overrideFiles.length > 0) {
      console.log(`Found ${overrideFiles.length} override files in ${OVERRIDES_DIR}:`);
      for (const f of overrideFiles) console.log(`  - ${f.name}`);
    }
  }

  // Fall back to single overrides.json if no directory or empty directory
  if (overrideFiles.length === 0 && fs.existsSync(OVERRIDES_FILE)) {
    overrideFiles.push({
      path: OVERRIDES_FILE,
      name: 'overrides.json'
    });
    console.log('Using single overrides.json file');
  }

  if (overrideFiles.length === 0) {
    return { locations: {} };
  }

  // Deep merge all override files
  const merged = { locations: {} };
  const sourceTracking = new Map(); // Track which file each person's birth/death came from

  for (const file of overrideFiles) {
    const data = JSON.parse(fs.readFileSync(file.path, 'utf-8'));
    if (!data.locations) continue;

    for (const [personId, entry] of Object.entries(data.locations)) {
      if (!merged.locations[personId]) {
        // New person - just copy
        merged.locations[personId] = JSON.parse(JSON.stringify(entry));
        sourceTracking.set(personId, { file: file.name });
      } else {
        // Existing person - deep merge
        const existing = merged.locations[personId];
        const tracking = sourceTracking.get(personId);

        // Merge scalar fields (last wins)
        if (entry.name) existing.name = entry.name;
        if (entry.sex) existing.sex = entry.sex;
        if (entry.photo) existing.photo = entry.photo;

        // Merge arrays (combine)
        if (entry.links) {
          existing.links = [...(existing.links || []), ...entry.links];
        }
        if (entry.relations) {
          existing.relations = [...(existing.relations || []), ...entry.relations];
        }

        // Merge locations with conflict detection for birth/death
        if (entry.locs || Array.isArray(entry)) {
          const newLocs = Array.isArray(entry) ? entry : (entry.locs || []);
          const existingLocs = Array.isArray(existing) ? existing : (existing.locs || []);

          // Convert to object format if needed
          if (Array.isArray(existing)) {
            merged.locations[personId] = { locs: existingLocs };
          }
          if (!merged.locations[personId].locs) {
            merged.locations[personId].locs = existingLocs;
          }

          for (const loc of newLocs) {
            if (loc.type === 'birth' || loc.type === 'death') {
              const existingIdx = merged.locations[personId].locs.findIndex(l => l.type === loc.type);
              if (existingIdx !== -1) {
                const existingLoc = merged.locations[personId].locs[existingIdx];
                console.warn(`  WARNING: ${loc.type} conflict for ${personId}:`);
                console.warn(`    Previous (${tracking.file}): ${existingLoc.place} (${existingLoc.year || '?'})`);
                console.warn(`    New (${file.name}): ${loc.place} (${loc.year || '?'}) <- using this`);
                merged.locations[personId].locs[existingIdx] = loc;
              } else {
                merged.locations[personId].locs.push(loc);
              }
              tracking[loc.type + 'File'] = file.name;
            } else {
              // Non-unique location types - just append
              merged.locations[personId].locs.push(loc);
            }
          }
        }

        tracking.file = file.name; // Update last-seen file
      }
    }
  }

  return merged;
}

const overrides = loadOverrides();
{
  let overrideCount = 0;
  let newPeopleCount = 0;
  // Counter for generated family IDs
  let nextFamNum = 1;
  for (const [, f] of familyMap) {
    const m = f.id.match(/\d+/);
    if (m) nextFamNum = Math.max(nextFamNum, parseInt(m[0]) + 1);
  }
  // Relations use "my X is Y" semantics:
  //   ["husband", id] = "my husband is id"  → I am female, spousal link
  //   ["wife", id]    = "my wife is id"     → I am male, spousal link
  //   ["father", id]  = "my father is id"   → I am child of id
  //   ["mother", id]  = "my mother is id"   → I am child of id
  //   ["son", id]     = "my son is id"      → id is child of me
  //   ["daughter", id]= "my daughter is id" → id is child of me

  // Helper: find existing family where two people are spouses
  function findSpouseFamily(personA, personB) {
    for (const famId of personA.spouseFamilyIds) {
      const fam = familyMap.get(famId);
      if (!fam) continue;
      const spouseId = fam.husband === personA.id ? fam.wife : fam.husband;
      if (spouseId === personB.id) return fam;
    }
    return null;
  }

  // Helper: find existing family where parent has child
  function findParentChildFamily(parentId, childId) {
    const parent = allPeopleMap.get(parentId);
    if (!parent) return null;
    for (const famId of parent.spouseFamilyIds) {
      const fam = familyMap.get(famId);
      if (fam && fam.children.includes(childId)) return fam;
    }
    return null;
  }

  if (overrides.locations) {
    // PASS 1: Create all new people first (without processing relations)
    // This ensures all people exist before we try to link them
    for (const [personId, entry] of Object.entries(overrides.locations)) {
      let person = allPeopleMap.get(personId);

      // New person not in GEDCOM — create stub
      if (!person && !Array.isArray(entry)) {
        // Infer sex from spousal relations or explicit sex field
        let inferredSex = entry.sex || null;
        if (!inferredSex && entry.relations) {
          for (const [role] of entry.relations) {
            const r = role.toLowerCase();
            if (r === 'wife') { inferredSex = 'M'; break; }    // I have a wife → male
            if (r === 'husband') { inferredSex = 'F'; break; } // I have a husband → female
          }
        }
        person = {
          id: personId,
          name: entry.name || synthesizeName(entry) || 'Unknown',
          sex: inferredSex,
          locations: [],
          parentFamilyId: null,
          spouseFamilyIds: [],
        };
        allPeopleMap.set(personId, person);
        newPeopleCount++;
        console.log(`  Created new person: ${person.name} (${personId})`);
      }
    }

    // PASS 2: Process relations (now all people exist)
    for (const [personId, entry] of Object.entries(overrides.locations)) {
      const person = allPeopleMap.get(personId);
      if (!person) {
        console.warn(`  Override: person ${personId} not found`);
        continue;
      }

      // Process relations
      if (!Array.isArray(entry) && entry.relations) {
        for (const [role, targetId] of entry.relations) {
          const target = allPeopleMap.get(targetId);
          if (!target) {
            console.warn(`  Relation target ${targetId} not found for ${personId}`);
            continue;
          }
          const r = role.toLowerCase();

          if (r === 'father' || r === 'mother') {
            // Target is my parent → I am child of target
            // First check if person already has a parent family that includes target
            let fam = person.parentFamilyId ? familyMap.get(person.parentFamilyId) : null;
            if (fam && (fam.husband === targetId || fam.wife === targetId)) {
              // Already linked, nothing to do
            } else if (fam) {
              // Person already has a parent family — add the second parent to it
              if (r === 'father' && !fam.husband) {
                fam.husband = targetId;
                if (!target.spouseFamilyIds.includes(fam.id)) target.spouseFamilyIds.push(fam.id);
              } else if (r === 'mother' && !fam.wife) {
                fam.wife = targetId;
                if (!target.spouseFamilyIds.includes(fam.id)) target.spouseFamilyIds.push(fam.id);
              }
              // If the slot is already occupied by someone else, we'd need a different family
              // but for now, just add to the existing one
            } else {
              // Check if target has a spouse family we can add this child to
              fam = null;
              for (const famId of target.spouseFamilyIds) {
                const candidate = familyMap.get(famId);
                if (candidate && !person.parentFamilyId) {
                  fam = candidate;
                  break;
                }
              }
              if (!fam) {
                const famId = `@F_OVR${nextFamNum++}@`;
                fam = { id: famId, husband: null, wife: null, children: [] };
                if (r === 'father') fam.husband = targetId;
                else fam.wife = targetId;
                familyMap.set(famId, fam);
                if (!target.spouseFamilyIds.includes(fam.id)) target.spouseFamilyIds.push(fam.id);
              }
              if (!fam.children.includes(personId)) fam.children.push(personId);
              person.parentFamilyId = fam.id;
            }

          } else if (r === 'son' || r === 'daughter') {
            // Target is my child → target is child of me
            // First check if this parent-child link already exists
            let fam = findParentChildFamily(personId, targetId);
            if (!fam) {
              // Check if target already has a parent family
              fam = target.parentFamilyId ? familyMap.get(target.parentFamilyId) : null;
              if (!fam) {
                const famId = `@F_OVR${nextFamNum++}@`;
                fam = { id: famId, husband: null, wife: null, children: [targetId] };
                familyMap.set(famId, fam);
                target.parentFamilyId = fam.id;
              }
              // Slot this person as husband or wife if not already set
              if (person.sex === 'M' && fam.husband !== personId) {
                if (!fam.husband) fam.husband = personId;
              } else if (person.sex === 'F' && fam.wife !== personId) {
                if (!fam.wife) fam.wife = personId;
              } else if (!fam.husband) {
                fam.husband = personId;
              } else if (!fam.wife) {
                fam.wife = personId;
              }
              if (!fam.children.includes(targetId)) fam.children.push(targetId);
              if (!person.spouseFamilyIds.includes(fam.id)) person.spouseFamilyIds.push(fam.id);
            }

          } else if (r === 'husband' || r === 'wife') {
            // Target is my spouse — check if family already exists
            let fam = findSpouseFamily(person, target);
            if (!fam) {
              // Also check if target has a family where the spouse slot is empty
              for (const famId of target.spouseFamilyIds) {
                const candidate = familyMap.get(famId);
                if (!candidate) continue;
                // If target is husband and wife slot is empty, or target is wife and husband slot is empty
                if (r === 'husband' && candidate.husband === targetId && !candidate.wife) {
                  fam = candidate;
                  fam.wife = personId;
                  break;
                } else if (r === 'wife' && candidate.wife === targetId && !candidate.husband) {
                  fam = candidate;
                  fam.husband = personId;
                  break;
                }
              }
            }
            if (!fam) {
              const famId = `@F_OVR${nextFamNum++}@`;
              fam = { id: famId, husband: null, wife: null, children: [] };
              if (r === 'husband') { fam.husband = targetId; fam.wife = personId; }
              else { fam.wife = targetId; fam.husband = personId; }
              familyMap.set(famId, fam);
            }
            if (!person.spouseFamilyIds.includes(fam.id)) person.spouseFamilyIds.push(fam.id);
            if (!target.spouseFamilyIds.includes(fam.id)) target.spouseFamilyIds.push(fam.id);
          }
        }
      }

      // Override name, sex, photo, links, and structured name fields if provided
      if (!Array.isArray(entry)) {
        if (entry.sex) person.sex = entry.sex;
        if (entry.photo) person.photo = entry.photo;
        if (entry.links) person.links = entry.links;
        if (entry.givenName) person.givenName = entry.givenName;
        if (entry.middleName) person.middleName = entry.middleName;
        if (entry.patronymic) person.patronymic = entry.patronymic;
        if (entry.nickname) person.nickname = entry.nickname;
        if (entry.altName) person.altName = entry.altName;
        if (entry.surname) person.surname = entry.surname;
        if (entry.surname2) person.surname2 = entry.surname2;
        if (entry.maidenName) person.maidenName = entry.maidenName;
        if (entry.suffix) person.suffix = entry.suffix;
        // Explicit name wins; otherwise re-synthesize from structured fields
        if (entry.name) {
          person.name = entry.name;
        } else {
          const synth = synthesizeName(person);
          if (synth) person.name = synth;
        }
      }
      const locs = Array.isArray(entry) ? entry : (entry.locs || []);
      for (const loc of locs) {
        // birth and death overwrite existing entries of the same type
        if (loc.type === 'birth' || loc.type === 'death') {
          const idx = person.locations.findIndex(l => l.type === loc.type);
          if (idx !== -1) {
            person.locations[idx] = loc;
          } else {
            person.locations.push(loc);
          }
        } else {
          // Skip if an identical entry already exists (same type, place, year)
          const dup = person.locations.some(l => l.type === loc.type && l.place === loc.place && l.year === loc.year);
          if (!dup) person.locations.push(loc);
        }
        overrideCount++;
      }
    }
  }
  if (newPeopleCount > 0) console.log(`Created ${newPeopleCount} new people from overrides`);
  console.log(`Merged ${overrideCount} override locations`);
}

// Derive married surnames for Russian women from husband's surname
// For women with Slavic patronymics whose GEDCOM SURN differs from husband's surname,
// set surname = feminized husband's surname, maidenName = original SURN
let marriedNameCount = 0;
for (const person of allPeopleMap.values()) {
  // Only process women with patronymics (Russian naming convention) who don't already have a maidenName
  if (person.sex !== 'F' || !person.patronymic || person.maidenName) continue;
  if (!person.surname) continue;

  // Find husband via spouse family
  let husbandSurname = null;
  for (const famId of (person.spouseFamilyIds || [])) {
    const fam = familyMap.get(famId);
    if (!fam || !fam.husband) continue;
    const husband = allPeopleMap.get(fam.husband);
    if (husband && husband.surname) {
      husbandSurname = husband.surname;
      break;
    }
  }
  if (!husbandSurname) continue;

  // Check if her surname already matches the husband's (possibly already feminized)
  const feminized = feminizeSurname(husbandSurname);
  if (person.surname === husbandSurname || person.surname === feminized) continue;

  // Her SURN is different from husband's → it's her maiden name
  person.maidenName = person.surname;
  person.surname = feminized;
  // Re-synthesize display name
  const synth = synthesizeName(person);
  if (synth) person.name = synth;
  marriedNameCount++;
}
if (marriedNameCount > 0) console.log(`Derived ${marriedNameCount} married surnames for Russian women`);

// Feminize surnames for all Russian women (unmarried daughters still have father's male-form surname)
let feminizedCount = 0;
for (const person of allPeopleMap.values()) {
  if (person.sex !== 'F' || !person.patronymic || !person.surname) continue;
  const fem = feminizeSurname(person.surname);
  if (fem !== person.surname) {
    person.surname = fem;
    const synth = synthesizeName(person);
    if (synth) person.name = synth;
    feminizedCount++;
  }
}
if (feminizedCount > 0) console.log(`Feminized ${feminizedCount} surnames for Russian women`);

// Enrich: infer mother's location from child's birthplace (runs after overrides so override births are included)
let enrichedCount = 0;
for (const person of allPeopleMap.values()) {
  const birth = person.locations.find(l => l.type === 'birth');
  if (!birth || !person.parentFamilyId) continue;

  const family = familyMap.get(person.parentFamilyId);
  if (!family || !family.wife) continue;

  const mother = allPeopleMap.get(family.wife);
  if (!mother) continue;

  // Skip if mother already has this place
  const alreadyHas = mother.locations.some(l => l.place === birth.place);
  if (alreadyHas) continue;

  mother.locations.push({
    type: 'child-birth',
    place: birth.place,
    year: birth.year
  });
  enrichedCount++;
}
console.log(`Enriched ${enrichedCount} mother locations from children's birthplaces`);

// Filter to individuals with at least one location
const individuals = [];
for (const person of allPeopleMap.values()) {
  if (person.locations.length > 0) {
    individuals.push(person);
  }
}

console.log(`Found ${individuals.length} individuals with locations`);

// Calculate generations (upward from Alexandr Trubetskoy)
console.log('Calculating generations...');
const generations = calculateGenerations(allPeopleMap, familyMap);

// Apply generations to individuals
individuals.forEach(person => {
  person.generation = generations.get(person.id) ?? null;
});

// Geocode locations
console.log('Geocoding locations...');
const uniquePlaces = new Set();
individuals.forEach(person => {
  person.locations.forEach(loc => {
    if (loc.place && loc.place !== 'undefined' && loc.place !== 'null') {
      uniquePlaces.add(loc.place);
    }
  });
});

console.log(`Found ${uniquePlaces.size} unique places to geocode`);

let geocodedCount = 0;
let cacheHits = 0;

for (const place of uniquePlaces) {
  if (!(place in geocodeCache)) {
    const coords = await geocodePlace(place);
    if (coords) {
      geocodeCache[place] = coords;
      geocodedCount++;
      // Add delay to respect Nominatim usage policy (max 1 req/sec)
      await delay(1100);
    } else {
      geocodeCache[place] = null;
    }
  } else {
    cacheHits++;
  }
}

console.log(`Geocoded ${geocodedCount} new places, ${cacheHits} cache hits`);

// Save geocode cache
fs.writeFileSync(GEOCODE_CACHE_FILE, JSON.stringify(geocodeCache, null, 2));
console.log('Geocode cache saved');

// Log untranslated place segments for reference
const untranslatedSegments = new Set();
for (const place of uniquePlaces) {
  for (const seg of place.split(', ')) {
    const trimmed = seg.trim();
    const normalized = trimmed.replace(/\u2019/g, "'");
    if (!(trimmed in placeNamesRu) && !(normalized in placeNamesRu) && !(seg in placeNamesRu)) {
      untranslatedSegments.add(trimmed);
    }
  }
}
if (untranslatedSegments.size > 0) {
  console.log(`${untranslatedSegments.size} untranslated place segments:`);
  for (const seg of [...untranslatedSegments].sort()) {
    console.log(`  "${seg}"`);
  }
}

// Log untranslated name words for reference
const untranslatedNames = new Set();
for (const person of allPeopleMap.values()) {
  if (!person.name) continue;
  // Extract words from name, handling parens and quotes
  const words = person.name
    .replace(/[()"\u201C\u201D]/g, ' ')  // Remove parens and quotes
    .split(/\s+/)
    .filter(w => w.length > 0);
  for (const word of words) {
    const stripped = word.replace(/[,.:;!?]+$/, '');
    if (!stripped) continue;
    // Skip surname particles (von, de, etc.) — they're handled specially
    if (SURNAME_PARTICLES.has(stripped.toLowerCase())) continue;
    // Check if word is in dictionary
    if (!(stripped in namesRu)) {
      untranslatedNames.add(stripped);
    }
  }
}
if (untranslatedNames.size > 0) {
  console.log(`${untranslatedNames.size} untranslated name words:`);
  for (const word of [...untranslatedNames].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))) {
    console.log(`  "${word}"`);
  }
}

// Apply coordinates and Russian place names to locations
individuals.forEach(person => {
  person.locations.forEach(loc => {
    const coords = geocodeCache[loc.place];
    if (coords) {
      loc.lat = coords.lat;
      loc.lng = coords.lng;
    }
    loc.placeRu = translatePlace(loc.place);
    if (loc.spouse) loc.spouseRu = translateName(loc.spouse, null);
  });
});

// Filter out individuals with no geocoded locations
const geocodedIndividuals = individuals.filter(person =>
  person.locations.some(loc => loc.lat !== undefined)
);

console.log(`${geocodedIndividuals.length} individuals have geocoded locations`);

// Find default root — the person with the most ancestors (deepest pedigree)
let defaultRootId = findDeepestPedigree(allPeopleMap, familyMap);
console.log(`Auto-selected root: ${allPeopleMap.get(defaultRootId)?.name} (${defaultRootId})`);


// Create output data
const output = {
  people: geocodedIndividuals.map(person => ({
    id: person.id,
    name: person.name,
    nameRu: translateName(person.name, person.sex),
    sex: person.sex,
    locations: person.locations.filter(loc => loc.lat !== undefined),
    ...(person.photo && { photo: person.photo }),
    ...(person.links && { links: person.links }),
    ...(person.givenName && { givenName: person.givenName }),
    ...(person.middleName && { middleName: person.middleName }),
    ...(person.patronymic && { patronymic: person.patronymic }),
    ...(person.nickname && { nickname: person.nickname }),
    ...(person.altName && { altName: person.altName }),
    ...(person.surname && { surname: person.surname }),
    ...(person.surname2 && { surname2: person.surname2 }),
    ...(person.maidenName && { maidenName: person.maidenName }),
    ...(person.suffix && { suffix: person.suffix }),
  })),
  graph: {
    people: [...allPeopleMap.values()].map(p => ({
      id: p.id,
      name: p.name,
      nameRu: translateName(p.name, p.sex),
      parentFamilyId: p.parentFamilyId,
      spouseFamilyIds: p.spouseFamilyIds,
      ...(p.givenName && { givenName: p.givenName }),
      ...(p.middleName && { middleName: p.middleName }),
      ...(p.patronymic && { patronymic: p.patronymic }),
      ...(p.nickname && { nickname: p.nickname }),
      ...(p.altName && { altName: p.altName }),
      ...(p.surname && { surname: p.surname }),
      ...(p.surname2 && { surname2: p.surname2 }),
      ...(p.maidenName && { maidenName: p.maidenName }),
      ...(p.suffix && { suffix: p.suffix }),
    })),
    families: [...familyMap.values()].map(f => ({
      id: f.id,
      husband: f.husband,
      wife: f.wife,
      children: f.children,
    })),
  },
  defaultRootId,
  metadata: {
    totalPeople: geocodedIndividuals.length,
    totalLocations: geocodedIndividuals.reduce((sum, p) => sum + p.locations.length, 0),
    generatedAt: new Date().toISOString()
  }
};

// Save output
fs.writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2));
console.log(`\nOutput saved to ${OUTPUT_FILE}`);
console.log(`Total people: ${output.people.length}`);
console.log(`Total locations: ${output.metadata.totalLocations}`);
console.log(`Graph: ${output.graph.people.length} people, ${output.graph.families.length} families`);
console.log(`Default root: ${defaultRootId}`);

// Helper functions

function extractYear(dateString) {
  if (!dateString) return null;

  // Try to extract a 4-digit year
  const match = dateString.match(/\b(\d{4})\b/);
  return match ? parseInt(match[1]) : null;
}

function calculateGenerations(allPeopleMap, familyMap) {
  const generations = new Map();
  const visited = new Set();

  // Use the person with the deepest pedigree as root for generation numbering
  let rootId = findDeepestPedigree(allPeopleMap, familyMap);

  console.log(`Root: ${allPeopleMap.get(rootId).name} (${rootId})`);

  // BFS through all family connections:
  //   - Within a family, parents are one generation above children
  //   - Spouses share the same generation
  const queue = [{ id: rootId, generation: 1 }];

  while (queue.length > 0) {
    const { id, generation } = queue.shift();

    if (visited.has(id)) continue;
    visited.add(id);

    generations.set(id, generation);

    const person = allPeopleMap.get(id);
    if (!person) continue;

    // Go UP: find parents via parentFamilyId
    if (person.parentFamilyId) {
      const family = familyMap.get(person.parentFamilyId);
      if (family) {
        // Parents are one generation above
        if (family.husband && !visited.has(family.husband)) {
          queue.push({ id: family.husband, generation: generation + 1 });
        }
        if (family.wife && !visited.has(family.wife)) {
          queue.push({ id: family.wife, generation: generation + 1 });
        }
        // Siblings are same generation
        for (const childId of family.children) {
          if (childId !== id && !visited.has(childId)) {
            queue.push({ id: childId, generation });
          }
        }
      }
    }

    // Go DOWN: find children via spouse families
    for (const famId of person.spouseFamilyIds) {
      const family = familyMap.get(famId);
      if (!family) continue;

      // Spouse is same generation
      const spouseId = family.husband === id ? family.wife : family.husband;
      if (spouseId && !visited.has(spouseId)) {
        queue.push({ id: spouseId, generation });
      }

      // Children are one generation below
      for (const childId of family.children) {
        if (!visited.has(childId)) {
          queue.push({ id: childId, generation: generation - 1 });
        }
      }
    }
  }

  return generations;
}

async function geocodePlace(place) {
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(place)}&format=json&limit=1`;

    const response = await fetch(url, {
      headers: {
        'User-Agent': 'FamilyTreeGlobe/1.0'
      }
    });

    const data = await response.json();

    if (data && data.length > 0) {
      console.log(`  ✓ ${place}`);
      return {
        lat: parseFloat(data[0].lat),
        lng: parseFloat(data[0].lon)
      };
    } else {
      console.log(`  ✗ ${place} (not found)`);
      return null;
    }
  } catch (error) {
    console.error(`  ✗ ${place} (error: ${error.message})`);
    return null;
  }
}


function generateGenerationColors(minGen, maxGen) {
  // Plasma colormap (matplotlib) sampled at 11 stops
  const PLASMA = [
    '#0d0887', // 0.0 — dark indigo
    '#3a049a', // 0.1 — dark purple
    '#6300a7', // 0.2 — purple
    '#8707a6', // 0.3 — purple-magenta
    '#a92395', // 0.4 — magenta
    '#c83e73', // 0.5 — pink
    '#dd6453', // 0.6 — coral
    '#ed8d37', // 0.7 — orange
    '#daa850', // 0.8 — muted golden
    '#ccb870', // 0.9 — warm beige
    '#c9c49a', // 1.0 — light beige
  ];

  const SCALE_END = 10;
  const FADE_END = 15;
  const colors = {};

  for (let gen = minGen; gen <= maxGen; gen++) {
    if (gen <= SCALE_END) {
      const t = (gen - minGen) / (SCALE_END - minGen || 1);
      const idx = Math.min(Math.round(t * (PLASMA.length - 1)), PLASMA.length - 1);
      colors[gen] = PLASMA[idx];
    } else if (gen <= FADE_END) {
      // Fade from last plasma color to grey by mixing with #bbbbbb
      const t = (gen - SCALE_END) / (FADE_END - SCALE_END);
      colors[gen] = lerpColor(PLASMA[PLASMA.length - 1], '#bbbbbb', t);
    } else {
      colors[gen] = '#bbbbbb';
    }
  }

  return colors;
}

function lerpColor(a, b, t) {
  const pa = [parseInt(a.slice(1,3),16), parseInt(a.slice(3,5),16), parseInt(a.slice(5,7),16)];
  const pb = [parseInt(b.slice(1,3),16), parseInt(b.slice(3,5),16), parseInt(b.slice(5,7),16)];
  const r = Math.round(pa[0] + (pb[0] - pa[0]) * t);
  const g = Math.round(pa[1] + (pb[1] - pa[1]) * t);
  const bl = Math.round(pa[2] + (pb[2] - pa[2]) * t);
  return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${bl.toString(16).padStart(2,'0')}`;
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Count ancestors by walking up parentFamilyId chains (BFS, counting unique ancestors)
function countAncestors(personId, allPeopleMap, familyMap) {
  const visited = new Set();
  const queue = [personId];
  visited.add(personId);
  let count = 0;
  while (queue.length > 0) {
    const id = queue.shift();
    const person = allPeopleMap.get(id);
    if (!person || !person.parentFamilyId) continue;
    const fam = familyMap.get(person.parentFamilyId);
    if (!fam) continue;
    for (const parentId of [fam.husband, fam.wife]) {
      if (parentId && !visited.has(parentId)) {
        visited.add(parentId);
        count++;
        queue.push(parentId);
      }
    }
  }
  return count;
}

// Find the person with the most ancestors (deepest pedigree)
function findDeepestPedigree(allPeopleMap, familyMap) {
  let bestId = null;
  let bestCount = -1;
  for (const [id] of allPeopleMap) {
    const c = countAncestors(id, allPeopleMap, familyMap);
    if (c > bestCount) {
      bestCount = c;
      bestId = id;
    }
  }
  if (!bestId) bestId = allPeopleMap.keys().next().value;
  return bestId;
}
