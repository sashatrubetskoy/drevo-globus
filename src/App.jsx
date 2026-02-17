import { useState, useEffect, useMemo, useCallback, useRef, Fragment } from 'react';
import { Map as MapGL, Source, Layer, Popup } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import familyData from '../data/processed/family-data.json';
import FamilyTreePanel from './components/FamilyTreePanel/FamilyTreePanel';
import { bundleGeoJSONPaths } from './utils/bundlePaths';

const STRINGS = {
  en: {
    genLabels: { 0: 'Children', 1: 'You', 2: 'Parents', 3: 'Grandparents', 4: 'Great-grandparents' },
    genGreat2: 'Great-great-grandparents',
    genGreatN: (n) => `${n}x-great grandparents`,
    genUnlinked: 'Unlinked',
    genFallback: (n) => `Generation ${n}`,
    locBirth: 'Born', locDeath: 'Died', locChildBirth: 'Child born', locEvent: 'Lived',
    rootLabel: 'You', searchPlaceholder: 'Search by name or ID...', rootSearchPlaceholder: 'Change root person...',
    showGen: (a, b) => `Show from ${a} to ${b}`,
    title: 'Drevo Globus', generations: 'Generations',
    stats: (p, l) => `${p} relatives · ${l} locations`,
    noResults: 'No results',
    close: 'Close',
    parents: 'Parents', children: 'Children',
  },
  ru: {
    genLabels: { 0: 'Дети', 1: 'Вы', 2: 'Родители', 3: 'Бабушки и дедушки', 4: 'Прабабушки и прадедушки' },
    genGreat2: 'Прапрабабушки и прапрадедушки',
    genGreatN: (n) => `${n}-е колено предков`,
    genUnlinked: 'Не связан',
    genFallback: (n) => `Поколение ${n}`,
    locBirth: 'Родился(ась)', locDeath: 'Умер(ла)', locChildBirth: 'Рождение ребёнка',
    rootLabel: 'Вы', searchPlaceholder: 'Поиск по имени или ID...', rootSearchPlaceholder: 'Сменить основное лицо...',
    showGen: (a, b) => `Показать с ${a} по ${b}`,
    title: 'Древо-Глобус', generations: 'Поколения',
    stats: (p, l) => `${p} родственников · ${l} мест`,
    noResults: 'Нет результатов',
    close: 'Закрыть',
    parents: 'Родители', children: 'Дети',
  },
};

function genLabel(gen, lang) {
  const s = STRINGS[lang];
  if (gen == null) return s.genUnlinked;
  if (s.genLabels[gen]) return s.genLabels[gen];
  if (gen === 5) return s.genGreat2;
  if (gen >= 6) return s.genGreatN(gen - 3);
  return s.genFallback(gen);
}

const MONTH_NAMES_EN = {
  jan: 'January', feb: 'February', mar: 'March', apr: 'April',
  may: 'May', jun: 'June', jul: 'July', aug: 'August',
  sep: 'September', sept: 'September', oct: 'October', nov: 'November', dec: 'December',
  january: 'January', february: 'February', march: 'March', april: 'April',
  june: 'June', july: 'July', august: 'August',
  september: 'September', october: 'October', november: 'November', december: 'December'
};
const MONTH_NAMES_RU = {
  jan: 'января', feb: 'февраля', mar: 'марта', apr: 'апреля',
  may: 'мая', jun: 'июня', jul: 'июля', aug: 'августа',
  sep: 'сентября', sept: 'сентября', oct: 'октября', nov: 'ноября', dec: 'декабря',
  january: 'января', february: 'февраля', march: 'марта', april: 'апреля',
  june: 'июня', july: 'июля', august: 'августа',
  september: 'сентября', october: 'октября', november: 'ноября', december: 'декабря'
};

function formatDate(dateStr, lang) {
  if (!dateStr) return null;
  // GEDCOM formats: "24 Sep 1996", "October 1965", "1905", "ABT 1850", etc.
  // Try full date: "day month year"
  const fullMatch = dateStr.match(/^(\d{1,2})\s+(\w+)\s+(\d{4})$/);
  if (fullMatch) {
    const [, day, mon, year] = fullMatch;
    const months = lang === 'ru' ? MONTH_NAMES_RU : MONTH_NAMES_EN;
    const monthName = months[mon.toLowerCase()] || mon;
    return `${parseInt(day)} ${monthName} ${year}`;
  }
  // Try month+year: "October 1965"
  const monthYearMatch = dateStr.match(/^(\w+)\s+(\d{4})$/);
  if (monthYearMatch) {
    const [, mon, year] = monthYearMatch;
    const months = lang === 'ru' ? MONTH_NAMES_RU : MONTH_NAMES_EN;
    const monthName = months[mon.toLowerCase()] || mon;
    return `${monthName} ${year}`;
  }
  // Year only or other format — return as-is
  return dateStr;
}

function locTypeLabel(type, lang, sex) {
  if (lang === 'ru') {
    if (type === 'birth') return sex === 'F' ? 'Родилась' : 'Родился';
    if (type === 'death') return sex === 'F' ? 'Умерла' : 'Умер';
    if (type === 'child-birth') return 'Рождение ребёнка';
    if (type === 'marriage') return sex === 'F' ? 'Вышла замуж' : 'Женился';
    if (type === 'event') return sex === 'F' ? 'Жила' : 'Жил';
    return type;
  }
  const s = STRINGS[lang];
  if (type === 'birth') return s.locBirth;
  if (type === 'death') return s.locDeath;
  if (type === 'child-birth') return s.locChildBirth;
  if (type === 'marriage') return 'Married';
  if (type === 'event') return s.locEvent;
  return type;
}

function personName(person, lang) {
  return lang === 'ru' && person.nameRu ? person.nameRu : person.name;
}

function graphPersonName(person, lang) {
  return lang === 'ru' && person.nameRu ? person.nameRu : person.name;
}

const PARTICLES = new Set(['von', 'van', 'de', 'du', 'di', 'del', 'della', 'dos', 'das', 'v.', 'zu']);
const ROMAN_NUMERAL = /^(I{1,3}|IV|VI{0,3}|IX|X{1,3}|Sr\.?|Jr\.?)$/i;

function abbreviateName(fullName, opts) {
  // If structured surname available and same script as name, use it
  if (opts?.surname) {
    const hasCyrillic = /[\u0400-\u04FF]/.test(fullName);
    const surnameCyrillic = /[\u0400-\u04FF]/.test(opts.surname);
    if (!hasCyrillic || surnameCyrillic) {
      const withoutParens = fullName.replace(/\([^)]*\)/g, '');
      const parts = withoutParens.trim().split(/\s+/).filter((p) => /[\p{L}]/u.test(p));
      const first = parts[0];
      if (!first) return fullName;
      const m = first.match(/[\p{L}]/u);
      const initial = m ? m[0] + '.' : '';
      return `${initial} ${opts.surname}`;
    }
    // Cyrillic name with Latin surname — use first initial + last word from name
    const withoutParens = fullName.replace(/\([^)]*\)/g, '');
    const parts = withoutParens.trim().split(/\s+/).filter((p) => /[\p{L}]/u.test(p));
    if (parts.length > 1) {
      const m = parts[0].match(/[\p{L}]/u);
      const initial = m ? m[0] + '.' : '';
      return `${initial} ${parts[parts.length - 1]}`;
    }
  }
  // Fallback: existing logic for unstructured names
  const withoutParens = fullName.replace(/\([^)]*\)/g, '');
  const parts = withoutParens.trim().split(/\s+/).filter((p) => /[\p{L}]/u.test(p));
  if (parts.length <= 1) return fullName;
  // Find suffix (roman numerals, Sr, Jr) at the end
  let suffix = '';
  while (parts.length > 2 && ROMAN_NUMERAL.test(parts[parts.length - 1])) {
    suffix = parts.pop() + (suffix ? ' ' + suffix : '');
  }
  const last = parts[parts.length - 1];
  const rest = parts.slice(0, -1)
    .filter((p) => !PARTICLES.has(p.toLowerCase()))
    .map((p) => { const m = p.match(/[\p{L}]/u); return m ? m[0] + '.' : null; })
    .filter(Boolean)
    .join(' ');
  return suffix ? `${rest} ${last} ${suffix}` : `${rest} ${last}`;
}

function compactPlace(place) {
  if (!place) return place;
  return place.split(', ')[0];
}

function locTypeSymbol(type) {
  if (type === 'birth') return '*';
  if (type === 'death') return '+';
  return '';
}

// --- Relationship terminology ---
function ordinalSuffix(n) {
  if (n % 100 >= 11 && n % 100 <= 13) return n + 'th';
  switch (n % 10) {
    case 1: return n + 'st';
    case 2: return n + 'nd';
    case 3: return n + 'rd';
    default: return n + 'th';
  }
}

function ancestorTermEn(depth, sex) {
  if (depth === 1) return sex === 'F' ? 'Mother' : 'Father';
  if (depth === 2) return sex === 'F' ? 'Grandmother' : 'Grandfather';
  if (depth === 3) return sex === 'F' ? 'Great-grandmother' : 'Great-grandfather';
  return (depth - 2) + 'x-great-' + (sex === 'F' ? 'grandmother' : 'grandfather');
}

function ancestorTermRu(depth, sex) {
  if (depth === 1) return sex === 'F' ? 'Мать' : 'Отец';
  if (depth === 2) return sex === 'F' ? 'Бабушка' : 'Дедушка';
  if (depth === 3) return sex === 'F' ? 'Прабабушка' : 'Прадедушка';
  return (depth - 2) + '-пра' + (sex === 'F' ? 'бабушка' : 'дедушка');
}

function ancestorTermRuGenitive(depth, sex) {
  if (depth === 1) return sex === 'F' ? 'матери' : 'отца';
  if (depth === 2) return sex === 'F' ? 'бабушки' : 'дедушки';
  if (depth === 3) return sex === 'F' ? 'прабабушки' : 'прадедушки';
  return (depth - 2) + '-пра' + (sex === 'F' ? 'бабушки' : 'дедушки');
}

function descendantTermEn(depth, sex) {
  if (depth === 1) return sex === 'F' ? 'Daughter' : 'Son';
  if (depth === 2) return sex === 'F' ? 'Granddaughter' : 'Grandson';
  if (depth === 3) return sex === 'F' ? 'Great-granddaughter' : 'Great-grandson';
  return (depth - 2) + 'x-great-' + (sex === 'F' ? 'granddaughter' : 'grandson');
}

function descendantTermRu(depth, sex) {
  if (depth === 1) return sex === 'F' ? 'Дочь' : 'Сын';
  if (depth === 2) return sex === 'F' ? 'Внучка' : 'Внук';
  if (depth === 3) return sex === 'F' ? 'Правнучка' : 'Правнук';
  return (depth - 2) + '-пра' + (sex === 'F' ? 'внучка' : 'внук');
}

function descendantTermRuGenitive(depth, sex) {
  if (depth === 1) return sex === 'F' ? 'дочери' : 'сына';
  if (depth === 2) return sex === 'F' ? 'внучки' : 'внука';
  if (depth === 3) return sex === 'F' ? 'правнучки' : 'правнука';
  return (depth - 2) + '-пра' + (sex === 'F' ? 'внучки' : 'внука');
}

function siblingTermEn(sex) { return sex === 'F' ? 'Sister' : 'Brother'; }
function siblingTermRu(sex) { return sex === 'F' ? 'Сестра' : 'Брат'; }
function siblingTermRuGenitive(sex) { return sex === 'F' ? 'сестры' : 'брата'; }

const COUSIN_PREFIXES_RU = ['', 'двоюродн', 'троюродн', 'четвероюродн', 'пятиюродн', 'шестиюродн'];

function cousinTermEn(degree) { return ordinalSuffix(degree) + ' cousin'; }

function cousinTermRu(degree, sex) {
  const prefix = degree < COUSIN_PREFIXES_RU.length ? COUSIN_PREFIXES_RU[degree] : degree + '-юродн';
  const term = prefix + (sex === 'F' ? 'ая сестра' : 'ый брат');
  return term.charAt(0).toUpperCase() + term.slice(1);
}

function cousinTermRuGenitive(degree, sex) {
  const prefix = degree < COUSIN_PREFIXES_RU.length ? COUSIN_PREFIXES_RU[degree] : degree + '-юродн';
  return prefix + (sex === 'F' ? 'ой сестры' : 'ого брата');
}

function possessiveEn(term) { return term + (term.endsWith('s') ? "'" : "'s"); }

const MAPTILER_KEY = import.meta.env.VITE_MAPTILER_KEY || '8KiAPYSS7VvZlqVcGWSs';
let rawStyleCache = null;

function rewriteLabel(textField, lang) {
  if (typeof textField !== 'string' || !textField.includes('{name')) return textField;
  if (lang === 'ru') {
    return ['coalesce', ['get', 'name:ru'], ['get', 'name:latin'], ['get', 'name']];
  }
  return ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
}

async function fetchMapStyle(lang) {
  if (!rawStyleCache) {
    const res = await fetch(
      `https://api.maptiler.com/maps/positron/style.json?key=${MAPTILER_KEY}`
    );
    rawStyleCache = await res.json();
  }
  const style = JSON.parse(JSON.stringify(rawStyleCache));
  for (const layer of style.layers) {
    if (layer.layout && layer.layout['text-field']) {
      layer.layout['text-field'] = rewriteLabel(layer.layout['text-field'], lang);
    }
  }
  return style;
}

// --- Graph data (precomputed lookups) ---
const graphPeopleMap = new Map(familyData.graph.people.map((p) => [p.id, p]));
const graphFamilyMap = new Map(familyData.graph.families.map((f) => [f.id, f]));

// --- Sex lookup ---
const personSexMap = new Map();
for (const p of familyData.people) {
  if (p.sex) personSexMap.set(p.id, p.sex);
}
for (const [, f] of graphFamilyMap) {
  if (f.husband && !personSexMap.has(f.husband)) personSexMap.set(f.husband, 'M');
  if (f.wife && !personSexMap.has(f.wife)) personSexMap.set(f.wife, 'F');
}
function getPersonSex(id) { return personSexMap.get(id) || null; }

// --- Relationship computation ---
function buildAncestorMap(rootId) {
  const map = new Map(); // id -> { depth, childOnPath }
  const queue = [{ id: rootId, depth: 0, childOnPath: null }];
  while (queue.length > 0) {
    const { id, depth, childOnPath } = queue.shift();
    if (map.has(id)) continue;
    map.set(id, { depth, childOnPath });
    const person = graphPeopleMap.get(id);
    if (!person || !person.parentFamilyId) continue;
    const family = graphFamilyMap.get(person.parentFamilyId);
    if (!family) continue;
    if (family.husband && !map.has(family.husband)) {
      queue.push({ id: family.husband, depth: depth + 1, childOnPath: id });
    }
    if (family.wife && !map.has(family.wife)) {
      queue.push({ id: family.wife, depth: depth + 1, childOnPath: id });
    }
  }
  return map;
}

function findLCA(selectedId, ancestorMap) {
  if (ancestorMap.has(selectedId)) {
    return { lcaId: selectedId, depthFromRoot: ancestorMap.get(selectedId).depth, depthFromSelected: 0, pathFromSelected: [selectedId] };
  }
  const parentOf = new Map(); // BFS parent tracking (child→parent in family = discovered-from in BFS)
  parentOf.set(selectedId, null);
  const queue = [{ id: selectedId, depth: 0 }];
  let best = null;
  let maxDepth = Infinity;
  while (queue.length > 0) {
    const { id, depth } = queue.shift();
    if (depth > maxDepth) break;
    if (ancestorMap.has(id)) {
      const a = ancestorMap.get(id).depth;
      if (!best || a + depth < best.depthFromRoot + best.depthFromSelected) {
        best = { lcaId: id, depthFromRoot: a, depthFromSelected: depth };
      }
      maxDepth = depth;
      continue;
    }
    const person = graphPeopleMap.get(id);
    if (!person || !person.parentFamilyId) continue;
    const family = graphFamilyMap.get(person.parentFamilyId);
    if (!family) continue;
    for (const pid of [family.husband, family.wife]) {
      if (pid && !parentOf.has(pid)) {
        parentOf.set(pid, id);
        queue.push({ id: pid, depth: depth + 1 });
      }
    }
  }
  if (best) {
    // Reconstruct path from LCA to selected: path[0]=LCA, path[b]=selected
    const path = [];
    let cur = best.lcaId;
    while (cur != null) {
      path.push(cur);
      cur = parentOf.get(cur) ?? null;
    }
    best.pathFromSelected = path;
  }
  return best;
}

function getAncestorOnPath(lcaId, targetDepth, ancestorMap) {
  let current = lcaId;
  while (current != null) {
    const entry = ancestorMap.get(current);
    if (!entry) return null;
    if (entry.depth === targetDepth) return current;
    if (entry.depth < targetDepth) return null;
    current = entry.childOnPath;
  }
  return null;
}

function findBloodSpouse(personId, ancestorMap) {
  const person = graphPeopleMap.get(personId);
  if (!person) return null;
  for (const famId of person.spouseFamilyIds) {
    const family = graphFamilyMap.get(famId);
    if (!family) continue;
    const spouseId = family.husband === personId ? family.wife : family.husband;
    if (spouseId && findLCA(spouseId, ancestorMap)) return spouseId;
  }
  return null;
}

function getRelationshipRuGenitive(rootId, targetId, ancestorMap) {
  const lca = findLCA(targetId, ancestorMap);
  if (!lca) return null;
  const { lcaId, depthFromRoot: a, depthFromSelected: b, pathFromSelected } = lca;
  const sex = getPersonSex(targetId);
  if (b === 0 && a > 0) return ancestorTermRuGenitive(a, sex);
  if (a === 0 && b > 0) return descendantTermRuGenitive(b, sex);
  if (a === 0 && b === 0) return null;
  if (a >= b) {
    if (a === b) {
      if (a === 1) return siblingTermRuGenitive(sex);
      return cousinTermRuGenitive(a - 1, sex);
    }
    const ancId = getAncestorOnPath(lcaId, a - b, ancestorMap);
    const ancSex = ancId ? getPersonSex(ancId) : null;
    const ancGen = ancestorTermRuGenitive(a - b, ancSex);
    if (b === 1) return siblingTermRuGenitive(sex) + ' ' + ancGen;
    return cousinTermRuGenitive(b - 1, sex) + ' ' + ancGen;
  } else {
    const lateralId = pathFromSelected && pathFromSelected[a] ? pathFromSelected[a] : null;
    const lateralSex = lateralId ? getPersonSex(lateralId) : null;
    const descGen = descendantTermRuGenitive(b - a, sex);
    const lateralGen = a === 1 ? siblingTermRuGenitive(lateralSex) : cousinTermRuGenitive(a - 1, lateralSex);
    return descGen + ' ' + lateralGen;
  }
}

function getRelationshipLabel(rootId, selectedId, ancestorMap, lang) {
  if (rootId === selectedId) return lang === 'ru' ? 'Вы' : 'You';
  const lca = findLCA(selectedId, ancestorMap);
  if (!lca) {
    // Check if selected is a spouse of a blood relative
    const spouseId = findBloodSpouse(selectedId, ancestorMap);
    if (spouseId) {
      const selectedSex = getPersonSex(selectedId);
      if (spouseId === rootId) {
        if (lang === 'en') return selectedSex === 'F' ? 'Your wife' : 'Your husband';
        return selectedSex === 'F' ? 'Ваша жена' : 'Ваш муж';
      }
      if (lang === 'en') {
        const spouseLabel = getRelationshipLabel(rootId, spouseId, ancestorMap, lang);
        return possessiveEn(spouseLabel) + ' ' + (selectedSex === 'F' ? 'wife' : 'husband');
      } else {
        const spouseGen = getRelationshipRuGenitive(rootId, spouseId, ancestorMap);
        if (spouseGen) {
          return (selectedSex === 'F' ? 'Жена ' : 'Муж ') + spouseGen;
        }
      }
    }
    return lang === 'ru' ? 'Не связан(а)' : 'Unlinked';
  }
  const { lcaId, depthFromRoot: a, depthFromSelected: b, pathFromSelected } = lca;
  const sex = getPersonSex(selectedId);

  // Direct ancestor (selected is ancestor of root)
  if (b === 0 && a > 0) {
    return lang === 'ru' ? ancestorTermRu(a, sex) : ancestorTermEn(a, sex);
  }
  // Direct descendant (selected is descendant of root)
  if (a === 0 && b > 0) {
    return lang === 'ru' ? descendantTermRu(b, sex) : descendantTermEn(b, sex);
  }
  // Same person edge case
  if (a === 0 && b === 0) return lang === 'ru' ? 'Вы' : 'You';

  // Both a > 0 and b > 0: lateral relationship
  if (a >= b) {
    // Up-and-over: selected is at the level of an ancestor or higher
    if (a === b) {
      // Same generation: sibling or cousin
      if (a === 1) return lang === 'ru' ? siblingTermRu(sex) : siblingTermEn(sex);
      const degree = a - 1;
      return lang === 'ru' ? cousinTermRu(degree, sex) : cousinTermEn(degree);
    }
    // a > b: selected is sibling/cousin of a root ancestor
    const ancId = getAncestorOnPath(lcaId, a - b, ancestorMap);
    const ancSex = ancId ? getPersonSex(ancId) : null;
    if (lang === 'en') {
      const ancLabel = ancestorTermEn(a - b, ancSex);
      if (b === 1) return possessiveEn(ancLabel) + ' ' + siblingTermEn(sex).toLowerCase();
      return possessiveEn(ancLabel) + ' ' + cousinTermEn(b - 1);
    } else {
      const ancGen = ancestorTermRuGenitive(a - b, ancSex);
      if (b === 1) return siblingTermRu(sex) + ' ' + ancGen;
      return cousinTermRu(b - 1, sex) + ' ' + ancGen;
    }
  } else {
    // Down-and-over (a < b): selected is a descendant of root's lateral relative
    // pathFromSelected: [LCA, ..., selected], index a = person at depth a from LCA
    const lateralId = pathFromSelected && pathFromSelected[a] ? pathFromSelected[a] : null;
    const lateralSex = lateralId ? getPersonSex(lateralId) : null;
    if (lang === 'en') {
      const lateralLabel = a === 1
        ? siblingTermEn(lateralSex).toLowerCase()
        : cousinTermEn(a - 1);
      const descLabel = descendantTermEn(b - a, sex).toLowerCase();
      return 'Your ' + lateralLabel + "'s " + descLabel;
    } else {
      const descLabel = descendantTermRu(b - a, sex);
      const lateralGen = a === 1
        ? siblingTermRuGenitive(lateralSex)
        : cousinTermRuGenitive(a - 1, lateralSex);
      return descLabel + ' ' + lateralGen;
    }
  }
}

// --- Two-phase generation calculation (blood relatives only) ---
// Phase 1: find all ancestors of root (UP only)
// Phase 2: find all descendants of those ancestors (DOWN only)
// This ensures in-laws (spouses) are never included.
function calculateGenerations(rootId) {
  const generations = new Map();

  // Phase 1: ancestors — go UP through parentFamilyId only
  const upQueue = [{ id: rootId, generation: 1 }];
  while (upQueue.length > 0) {
    const { id, generation } = upQueue.shift();
    if (generations.has(id)) continue;
    generations.set(id, generation);

    const person = graphPeopleMap.get(id);
    if (!person || !person.parentFamilyId) continue;

    const family = graphFamilyMap.get(person.parentFamilyId);
    if (!family) continue;

    if (family.husband && !generations.has(family.husband)) {
      upQueue.push({ id: family.husband, generation: generation + 1 });
    }
    if (family.wife && !generations.has(family.wife)) {
      upQueue.push({ id: family.wife, generation: generation + 1 });
    }
  }

  // Phase 2: descendants — from ancestors within 5 generations, go DOWN only
  // Ancestors beyond 5 gens back are still shown but their descendants aren't expanded
  const DESCENDANT_DEPTH = 5;
  const rootGen = generations.get(rootId);
  const downQueue = [];
  for (const [ancestorId, gen] of generations) {
    if (gen > rootGen + DESCENDANT_DEPTH) continue;
    const person = graphPeopleMap.get(ancestorId);
    if (!person) continue;
    for (const famId of person.spouseFamilyIds) {
      const family = graphFamilyMap.get(famId);
      if (!family) continue;
      for (const childId of family.children) {
        if (!generations.has(childId)) {
          downQueue.push({ id: childId, generation: gen - 1 });
        }
      }
    }
  }

  while (downQueue.length > 0) {
    const { id, generation } = downQueue.shift();
    if (generations.has(id)) continue;
    generations.set(id, generation);

    const person = graphPeopleMap.get(id);
    if (!person) continue;

    for (const famId of person.spouseFamilyIds) {
      const family = graphFamilyMap.get(famId);
      if (!family) continue;
      for (const childId of family.children) {
        if (!generations.has(childId)) {
          downQueue.push({ id: childId, generation: generation - 1 });
        }
      }
    }
  }

  return generations;
}

// --- Color generation (distance scale: red→orange→yellow→beige→faded cyan) ---
// Intuition: close generations are warm/urgent, distant generations fade to cool blue
const DISTANCE_SCALE = [
  '#cc0000',  // stop sign red (closest)
  '#dd4010',  // red-orange
  '#ee6520',  // orange
  '#ff9030',  // amber-orange
  '#ffb845',  // golden yellow
  '#ffe060',  // yellow
  '#e0d890',  // muted yellow
  '#c8cca0',  // sage
  '#a0b8b0',  // muted teal
  '#80a8a8',  // grayish teal
  '#6898a0',  // desaturated cyan (farthest)
];

function lerpColor(a, b, t) {
  const pa = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)];
  const pb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)];
  const r = Math.round(pa[0] + (pb[0] - pa[0]) * t);
  const g = Math.round(pa[1] + (pb[1] - pa[1]) * t);
  const bl = Math.round(pa[2] + (pb[2] - pa[2]) * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

function generateGenerationColors(minGen, maxGen) {
  const SCALE_END = 10;
  const FADE_END = 15;
  const colors = {};
  for (let gen = minGen; gen <= maxGen; gen++) {
    if (gen <= SCALE_END) {
      const t = (gen - minGen) / (SCALE_END - minGen || 1);
      const idx = Math.min(Math.round(t * (DISTANCE_SCALE.length - 1)), DISTANCE_SCALE.length - 1);
      colors[gen] = DISTANCE_SCALE[idx];
    } else if (gen <= FADE_END) {
      const t = (gen - SCALE_END) / (FADE_END - SCALE_END);
      colors[gen] = lerpColor(DISTANCE_SCALE[DISTANCE_SCALE.length - 1], '#7090a0', t);
    } else {
      colors[gen] = '#7090a0';  // muted blue-gray for distant generations
    }
  }
  return colors;
}

// --- Static layer definitions ---
const EMPTY_GEOJSON = { type: 'FeatureCollection', features: [] };

const clusterCountLayer = {
  id: 'cluster-count',
  type: 'symbol',
  filter: ['has', 'point_count'],
  layout: {
    'text-field': '{point_count_abbreviated}',
    'text-size': 12,
    'text-font': ['Noto Sans Bold'],
  },
  paint: { 'text-color': '#fff' },
};

const unclusteredLayer = {
  id: 'unclustered-point',
  type: 'circle',
  filter: ['!', ['has', 'point_count']],
  paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 4, 6, 7, 12, 10],
    'circle-color': ['get', 'color'],
    'circle-stroke-width': 1.5,
    'circle-stroke-color': '#fff',
    'circle-opacity': 0.85,
  },
};

const unclusteredLabelLayer = {
  id: 'unclustered-label',
  type: 'symbol',
  filter: ['!', ['has', 'point_count']],
  layout: {
    'text-field': ['match', ['get', 'locType'], 'birth', '*', 'death', '+', ''],
    'text-size': ['interpolate', ['linear'], ['zoom'],
      1, ['match', ['get', 'locType'], 'birth', 16, 12],
      6, ['match', ['get', 'locType'], 'birth', 22, 16],
      12, ['match', ['get', 'locType'], 'birth', 28, 20],
    ],
    'text-font': ['Noto Sans Bold'],
    'text-offset': ['match', ['get', 'locType'], 'birth', ['literal', [0, 0.15]], ['literal', [0, 0]]],
    'text-allow-overlap': true,
    'text-ignore-placement': true,
  },
  paint: { 'text-color': '#fff' },
};

const highlightPointLayer = {
  id: 'highlight-point',
  type: 'circle',
  paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 4, 6, 7, 12, 10],
    'circle-color': ['get', 'color'],
    'circle-stroke-width': 1.5,
    'circle-stroke-color': '#fff',
    'circle-opacity': 0.85,
  },
};

const highlightLabelLayer = {
  id: 'highlight-label',
  type: 'symbol',
  layout: {
    'text-field': ['match', ['get', 'locType'], 'birth', '*', 'death', '+', ''],
    'text-size': ['interpolate', ['linear'], ['zoom'],
      1, ['match', ['get', 'locType'], 'birth', 16, 12],
      6, ['match', ['get', 'locType'], 'birth', 22, 16],
      12, ['match', ['get', 'locType'], 'birth', 28, 20],
    ],
    'text-font': ['Noto Sans Bold'],
    'text-offset': ['match', ['get', 'locType'], 'birth', ['literal', [0, 0.15]], ['literal', [0, 0]]],
    'text-allow-overlap': true,
    'text-ignore-placement': true,
  },
  paint: { 'text-color': '#fff' },
};


const lineLayer = {
  id: 'hover-lines',
  type: 'line',
  filter: ['!', ['has', 'debugMeshEdge']], // Exclude debug mesh edges
  paint: {
    'line-color': ['get', 'color'],
    'line-width': 3,
    'line-opacity': 0.7,
  },
};

const lineArrowLayer = {
  id: 'hover-line-arrows',
  type: 'symbol',
  filter: ['!', ['has', 'debugMeshEdge']], // Exclude debug mesh edges
  layout: {
    'symbol-placement': 'line',
    'symbol-spacing': 80,
    'icon-image': 'line-arrow',
    'icon-size': 0.75,
    'icon-rotation-alignment': 'map',
    'icon-allow-overlap': true,
    'icon-ignore-placement': true,
  },
  paint: {
    'icon-color': ['get', 'color'],
    'icon-opacity': 0.9,
  },
};

// Debug layers for mesh visualization
const debugMeshEdgeLayer = {
  id: 'debug-mesh-edges',
  type: 'line',
  filter: ['has', 'debugMeshEdge'],
  paint: {
    'line-color': '#000000',
    'line-width': 1,
    'line-opacity': 0.4,
  },
};

const debugMeshNodeLayer = {
  id: 'debug-mesh-nodes',
  type: 'circle',
  filter: ['has', 'debugMeshNode'],
  paint: {
    // Size by Z (flight level): higher Z = larger dot
    'circle-radius': [
      'interpolate', ['linear'], ['get', 'z'],
      0, 3,      // ground level = 3px
      10, 6,     // medium flight = 6px
      30, 10,    // high flight = 10px
      60, 14     // very high = 14px
    ],
    'circle-color': '#000000',
    'circle-opacity': 0.6,
  },
};

// Searchable list of people with locations
const peopleWithLocations = new Set(familyData.people.map((p) => p.id));
const allPeopleList = familyData.graph.people
  .filter((p) => p.name)
  .sort((a, b) => a.name.localeCompare(b.name));

export default function App() {
  const [mapStyle, setMapStyle] = useState(null);
  const [hoverInfo, setHoverInfo] = useState(null);
  const [hoverLines, setHoverLines] = useState(null);
  const [clusterHover, setClusterHover] = useState(null);
  const [clusterPopup, setClusterPopup] = useState(null);
  const [cursor, setCursor] = useState('grab');
  const [rootId, setRootId] = useState(familyData.defaultRootId);
  const [rootSearch, setRootSearch] = useState('');
  const [showRootDropdown, setShowRootDropdown] = useState(false);
  const [lang, setLang] = useState('ru');
  const [projection, setProjection] = useState('globe');
  const [selectedPersonId, setSelectedPersonId] = useState(null);
  const [panelPos, setPanelPos] = useState(null);
  const [personSearch, setPersonSearch] = useState('');
  const [showPersonSearch, setShowPersonSearch] = useState(false);
  const [legendCollapsed, setLegendCollapsed] = useState(window.innerWidth <= 768);
  const [treePanelOpen, setTreePanelOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [showAllPaths, setShowAllPaths] = useState(false);
  const [bundlePaths, setBundlePaths] = useState(false);
  const mapRef = useRef(null);
  const rootInputRef = useRef(null);
  const personSearchRef = useRef(null);
  const hoveredClusterRef = useRef(null);
  const dragRef = useRef(null);
  const s = STRINGS[lang];

  // Compute generations from root via BFS
  const generations = useMemo(() => calculateGenerations(rootId), [rootId]);

  // Ancestor map for relationship labels (BFS upward from root)
  const rootAncestorMap = useMemo(() => buildAncestorMap(rootId), [rootId]);

  // Compute colors from generation range
  const generationColors = useMemo(() => {
    const gens = [...generations.values()];
    if (gens.length === 0) return {};
    const min = Math.min(...gens);
    const max = Math.max(...gens);
    return generateGenerationColors(min, max);
  }, [generations]);

  const genRangeBounds = useMemo(() => {
    const gens = [...generations.values()];
    if (gens.length === 0) return { min: 0, max: 0 };
    return { min: Math.min(...gens), max: Math.max(...gens) };
  }, [generations]);

  const [genRange, setGenRange] = useState([
    Math.max(genRangeBounds.min, -3),
    Math.min(genRangeBounds.max, 10),
  ]);
  // Draft range used while dragging slider (for instant map feedback)
  const [genRangeDraft, setGenRangeDraft] = useState(null);

  // Reset genRange when root changes
  useEffect(() => {
    const newRange = [
      Math.max(genRangeBounds.min, -3),
      Math.min(genRangeBounds.max, 10),
    ];
    setGenRange(newRange);
    setGenRangeDraft(null);
  }, [genRangeBounds]);

  // Build GeoJSON from connected geocoded people
  const pointsGeoJson = useMemo(() => ({
    type: 'FeatureCollection',
    features: familyData.people
      .filter((p) => generations.has(p.id))
      .flatMap((person) => {
        const gen = generations.get(person.id);
        return person.locations.map((loc) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [loc.lng, loc.lat] },
          properties: {
            personId: person.id,
            personName: personName(person, lang),
            sex: person.sex,
            generation: gen ?? 9999,
            locType: loc.type,
            place: loc.place,
            placeRu: loc.placeRu || loc.place,
            year: loc.year || '',
            color: generationColors[gen] || '#888',
            ...(person.surname && { surname: person.surname }),
            ...(person.surname2 && { surname2: person.surname2 }),
          },
        }));
      }),
  }), [generations, generationColors, lang]);

  // Filter by generation range slider (use draft range for instant feedback while dragging)
  const activeGenRange = genRangeDraft ?? genRange;
  const filteredPointsGeoJson = useMemo(() => ({
    type: 'FeatureCollection',
    features: pointsGeoJson.features.filter((f) => {
      const gen = f.properties.generation;
      if (gen >= 9999) return true;
      return gen >= activeGenRange[0] && gen <= activeGenRange[1];
    }),
  }), [pointsGeoJson, activeGenRange]);

  // Dynamic cluster layer (depends on computed colors)
  const clusterLayer = useMemo(() => {
    const entries = Object.entries(generationColors)
      .flatMap(([g, color]) => [Number(g), color]);
    return {
      id: 'clusters',
      type: 'circle',
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': entries.length > 0
          ? ['match', ['get', 'minGen'], ...entries, '#aaa']
          : '#aaa',
        'circle-radius': [
          'interpolate', ['linear'], ['get', 'point_count'],
          2, 12, 10, 18, 50, 26, 100, 32,
        ],
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff',
        'circle-opacity': selectedPersonId ? 0.1 : 0.85,
        'circle-stroke-opacity': selectedPersonId ? 0.1 : 1,
      },
    };
  }, [generationColors, selectedPersonId]);

  // Legend entries
  const legendEntries = useMemo(() => {
    const genSet = new Set(generations.values());
    const numeric = [...genSet].sort((a, b) => a - b);
    const filtered = numeric.filter((g) => g >= genRange[0] && g <= genRange[1]);
    const entries = filtered
      .filter((g) => g < 15)
      .map((g) => ({ gen: g, label: g === 1 ? `1 – ${lang === 'ru' ? 'вы' : 'you'}` : `${g}`, color: generationColors[g] }));
    if (filtered.some((g) => g >= 15)) {
      entries.push({ gen: '15+', label: '15+', color: '#bbbbbb' });
    }
    return entries;
  }, [generations, generationColors, lang, genRange]);

  // Root person name for display
  const rootPerson = useMemo(() => {
    const p = graphPeopleMap.get(rootId);
    return p ? graphPersonName(p, lang) : 'Unknown';
  }, [rootId, lang]);

  // Filtered search results
  const searchResults = useMemo(() => {
    if (!rootSearch.trim()) return [];
    const words = rootSearch.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (text) => { const t = text.toLowerCase(); return words.every((w) => t.includes(w)); };
    return allPeopleList
      .filter((p) => matches(p.name) || (p.nameRu && matches(p.nameRu)) || matches(p.id))
      .slice(0, 20);
  }, [rootSearch]);

  const personSearchResults = useMemo(() => {
    if (!personSearch.trim()) return [];
    const words = personSearch.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (text) => { const t = text.toLowerCase(); return words.every((w) => t.includes(w)); };
    return allPeopleList
      .filter((p) => matches(p.name) || (p.nameRu && matches(p.nameRu)) || matches(p.id))
      .slice(0, 20);
  }, [personSearch]);

  // Stats
  const connectedCount = useMemo(() => {
    let count = 0;
    for (const p of familyData.people) {
      if (generations.has(p.id)) count++;
    }
    return count;
  }, [generations]);

  // Lines for the selected person (shown while person panel is open)
  const selectedPersonLines = useMemo(() => {
    if (!selectedPersonId) return null;
    const person = familyData.people.find((p) => p.id === selectedPersonId);
    if (!person || person.locations.length <= 1) return null;
    const gen = generations.get(person.id);
    const coordinates = person.locations
      .map((l, i) => ({ ...l, _i: i }))
      .filter((l) => l.lat != null)
      .sort((a, b) => {
        if (a.type === 'birth' && b.type !== 'birth') return -1;
        if (b.type === 'birth' && a.type !== 'birth') return 1;
        if (a.type === 'death' && b.type !== 'death') return 1;
        if (b.type === 'death' && a.type !== 'death') return -1;
        if (a.year && b.year) return a.year - b.year;
        return a._i - b._i;
      })
      .map((l) => [l.lng, l.lat]);
    return {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: { type: 'LineString', coordinates },
        properties: { color: generationColors[gen] || '#888' },
      }],
    };
  }, [selectedPersonId, generations, generationColors]);

  // All paths for all people with multiple locations
  const allPaths = useMemo(() => {
    if (!showAllPaths) return null;
    const features = [];
    for (const person of familyData.people) {
      if (person.locations.length <= 1) continue;
      const gen = generations.get(person.id);
      if (gen == null) continue;
      // Filter by generation range
      if (gen < activeGenRange[0] || gen > activeGenRange[1]) continue;
      const coordinates = person.locations
        .map((l, i) => ({ ...l, _i: i }))
        .filter((l) => l.lat != null)
        .sort((a, b) => {
          if (a.type === 'birth' && b.type !== 'birth') return -1;
          if (b.type === 'birth' && a.type !== 'birth') return 1;
          if (a.type === 'death' && b.type !== 'death') return 1;
          if (b.type === 'death' && a.type !== 'death') return -1;
          if (a.year && b.year) return a.year - b.year;
          return a._i - b._i;
        })
        .map((l) => [l.lng, l.lat]);
      if (coordinates.length >= 2) {
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates },
          properties: { color: generationColors[gen] || '#888', generation: gen },
        });
      }
    }
    const geojson = { type: 'FeatureCollection', features };

    // Apply data-driven mesh bundling (adaptive sample + cluster)
    if (bundlePaths && features.length > 1) {
      return bundleGeoJSONPaths(geojson, {
        sampleInterval: 10,       // Base interval in sparse areas (degrees)
        minSampleInterval: 5,     // Denser interval near hotspots (degrees)
        clusterRadius: 6,         // Base cluster radius in sparse areas
        minClusterRadius: 1,      // Tighter clustering near hotspots
        spread: 0.08,              // Perpendicular spread within bundles
        zScale: 0.1,                 // Vertical scaling for flight levels
        debug: false,              // Show mesh for debugging
      });
    }

    return geojson;
  }, [showAllPaths, bundlePaths, generations, generationColors, activeGenRange]);

  // Dynamic layers — dim all points when person panel is open
  const dynamicUnclusteredLayer = useMemo(() => ({
    ...unclusteredLayer,
    paint: {
      ...unclusteredLayer.paint,
      'circle-opacity': selectedPersonId ? 0.1 : 0.85,
      'circle-stroke-opacity': selectedPersonId ? 0.1 : 1,
    },
  }), [selectedPersonId]);

  const dynamicUnclusteredLabelLayer = useMemo(() => ({
    ...unclusteredLabelLayer,
    paint: {
      ...unclusteredLabelLayer.paint,
      'text-opacity': selectedPersonId ? 0.1 : 1,
    },
  }), [selectedPersonId]);

  const dynamicClusterCountLayer = useMemo(() => ({
    ...clusterCountLayer,
    paint: {
      ...clusterCountLayer.paint,
      'text-opacity': selectedPersonId ? 0.1 : 1,
    },
  }), [selectedPersonId]);

  // Selected person's points — rendered as a separate unclustered overlay
  const selectedPersonPoints = useMemo(() => {
    if (!selectedPersonId) return EMPTY_GEOJSON;
    const fromGeoJson = pointsGeoJson.features.filter((f) => f.properties.personId === selectedPersonId);
    if (fromGeoJson.length > 0) return { type: 'FeatureCollection', features: fromGeoJson };
    // Fallback for non-blood relatives (not in pointsGeoJson)
    const person = familyData.people.find((p) => p.id === selectedPersonId);
    if (!person) return EMPTY_GEOJSON;
    return {
      type: 'FeatureCollection',
      features: person.locations.filter((l) => l.lat != null).map((loc) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [loc.lng, loc.lat] },
        properties: {
          personId: person.id,
          personName: personName(person, lang),
          locType: loc.type,
          place: loc.place,
          placeRu: loc.placeRu || loc.place,
          color: '#888',
        },
      })),
    };
  }, [selectedPersonId, pointsGeoJson, lang]);

  const selectedPersonPlaceLabels = useMemo(() => {
    const seen = new Set();
    return {
      type: 'FeatureCollection',
      features: selectedPersonPoints.features.filter((f) => {
        const key = `${f.geometry.coordinates[0]},${f.geometry.coordinates[1]}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    };
  }, [selectedPersonPoints]);

  const highlightPlaceLabelLayer = useMemo(() => ({
    id: 'highlight-place-label',
    type: 'symbol',
    layout: {
      'text-field': [
        'let', 'full', ['get', lang === 'ru' ? 'placeRu' : 'place'],
        ['let', 'comma', ['index-of', ',', ['var', 'full']],
          ['case',
            ['>=', ['var', 'comma'], 0], ['slice', ['var', 'full'], 0, ['var', 'comma']],
            ['var', 'full'],
          ],
        ],
      ],
      'text-size': ['interpolate', ['linear'], ['zoom'], 1, 13, 6, 15, 12, 17],
      'text-font': ['Roboto Medium'],
      'text-offset': [0.4, 0],
      'text-anchor': 'left',
      'text-variable-anchor': ['left', 'right'],
      'text-radial-offset': 0.4,
      'text-max-width': 12,
      'text-allow-overlap': false,
    },
    paint: {
      'text-color': '#000',
      'text-halo-color': '#fff',
      'text-halo-width': 2,
    },
  }), [lang]);

  useEffect(() => {
    fetchMapStyle(lang).then(setMapStyle);
  }, [lang]);

  // Track mobile state
  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const onMouseMove = useCallback((event) => {
    const feature = event.features && event.features[0];

    if (feature && feature.properties.cluster) {
      // Hovering over a cluster — show lightweight place-name tooltip
      setCursor('pointer');
      setHoverInfo(null);
      setHoverLines(null);

      const clusterId = feature.properties.cluster_id;
      if (hoveredClusterRef.current === clusterId) return;
      hoveredClusterRef.current = clusterId;

      const [clusterLng, clusterLat] = feature.geometry.coordinates;
      const source = event.target.getSource('family-points');
      source.getClusterLeaves(clusterId, Infinity, 0).then((leaves) => {
        if (hoveredClusterRef.current !== clusterId) return; // stale
        const rawPoints = leaves.map((f) => ({
          personId: f.properties.personId,
          name: f.properties.personName,
          year: f.properties.year,
          locType: f.properties.locType,
          color: f.properties.color,
          place: compactPlace(lang === 'ru' ? f.properties.placeRu : f.properties.place),
          surname: f.properties.surname,
          surname2: f.properties.surname2,
        }));

        const grouped = new Map();
        const points = [];
        for (const p of rawPoints) {
          if (p.locType === 'birth' || p.locType === 'death') {
            points.push(p);
          } else {
            if (!grouped.has(p.personId)) {
              grouped.set(p.personId, { ...p, years: [] });
            }
            if (p.year) grouped.get(p.personId).years.push(p.year);
          }
        }
        for (const g of grouped.values()) {
          g.years.sort((a, b) => a - b);
          points.push({ ...g, year: g.years.join(', ') });
        }
        points.sort((a, b) => {
          const aY = typeof a.year === 'number' ? a.year : parseInt(a.year) || 0;
          const bY = typeof b.year === 'number' ? b.year : parseInt(b.year) || 0;
          return bY - aY;
        });

        const placeCounts = {};
        points.forEach((p) => {
          const short = p.place.split(',')[0].trim();
          placeCounts[short] = (placeCounts[short] || 0) + 1;
        });
        const sorted = Object.entries(placeCounts).sort((a, b) => b[1] - a[1]);
        const places = sorted.slice(0, 3).map(([name]) => name);

        setClusterHover({
          longitude: clusterLng,
          latitude: clusterLat,
          places,
          hasMore: sorted.length > 3,
          points,
        });
      }).catch(console.error);

    } else if (feature && !feature.properties.cluster) {
      // Hovering over an unclustered point — show lightweight tooltip
      hoveredClusterRef.current = null;
      setClusterHover(null);
      setCursor('pointer');
      const props = feature.properties;
      const [ptLng, ptLat] = feature.geometry.coordinates;
      setHoverInfo({
        longitude: ptLng,
        latitude: ptLat,
        personId: props.personId,
        personName: props.personName,
        sex: props.sex,
        generation: props.generation >= 9999 ? null : props.generation,
        locType: props.locType,
        place: compactPlace(lang === 'ru' ? props.placeRu : props.place),
        year: props.year,
        color: props.color,
        surname: props.surname,
        surname2: props.surname2,
      });

    } else {
      // Empty space — dismiss hover tooltips, keep click popups
      hoveredClusterRef.current = null;
      setClusterHover(null);
      setHoverInfo(null);
      setHoverLines(null);
      setCursor('grab');
    }
  }, [generations, generationColors, lang]);

  const onMouseLeave = useCallback(() => {
    setCursor('grab');
  }, []);

  const showPersonLines = useCallback((personId) => {
    const person = familyData.people.find((p) => p.id === personId);
    if (person && person.locations.length > 1) {
      const gen = generations.get(person.id);
      const coordinates = person.locations
        .map((l, i) => ({ ...l, _i: i }))
        .filter((l) => l.lat != null)
        .sort((a, b) => {
          if (a.type === 'birth' && b.type !== 'birth') return -1;
          if (b.type === 'birth' && a.type !== 'birth') return 1;
          if (a.type === 'death' && b.type !== 'death') return 1;
          if (b.type === 'death' && a.type !== 'death') return -1;
          if (a.year && b.year) return a.year - b.year;
          return a._i - b._i;
        })
        .map((l) => [l.lng, l.lat]);
      setHoverLines({
        type: 'FeatureCollection',
        features: [{
          type: 'Feature',
          geometry: { type: 'LineString', coordinates },
          properties: { color: generationColors[gen] || '#888' },
        }],
      });
    } else {
      setHoverLines(null);
    }
  }, [generations, generationColors]);

  const selectPerson = useCallback((personId, e) => {
    const clickX = e.clientX;
    const clickY = e.clientY;
    let pos = { x: clickX + 12, y: clickY - 20 };

    const person = familyData.people.find((p) => p.id === personId);
    if (person && person.locations.length > 1 && mapRef.current) {
      const map = mapRef.current.getMap();
      const screenPts = person.locations
        .filter((l) => l.lat != null)
        .map((l) => map.project([l.lng, l.lat]));
      if (screenPts.length > 1) {
        const cx = screenPts.reduce((s, p) => s + p.x, 0) / screenPts.length;
        const cy = screenPts.reduce((s, p) => s + p.y, 0) / screenPts.length;
        const panelW = 280;
        const panelH = 160;
        const goLeft = cx > clickX;
        const goUp = cy > clickY;
        pos = {
          x: goLeft ? Math.max(8, clickX - panelW - 12) : clickX + 12,
          y: goUp ? Math.max(8, clickY - panelH) : clickY,
        };
      }
    }

    setPanelPos(pos);
    setSelectedPersonId(personId);
  }, []);

  const selectPersonFromSearch = useCallback((personId) => {
    setPersonSearch('');
    setShowPersonSearch(false);
    setSelectedPersonId(personId);

    const person = familyData.people.find((p) => p.id === personId);
    const locs = person ? person.locations.filter((l) => l.lat != null) : [];

    if (locs.length > 0 && mapRef.current) {
      const map = mapRef.current.getMap();
      if (locs.length === 1) {
        map.flyTo({ center: [locs[0].lng, locs[0].lat], zoom: 6 });
      } else {
        const lngs = locs.map((l) => l.lng);
        const lats = locs.map((l) => l.lat);
        const pad = Math.min(100, Math.floor(map.getContainer().clientWidth * 0.15));
        map.fitBounds(
          [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
          { padding: pad, maxZoom: 8 }
        );
      }
      // Position panel in the center-right of viewport after fly
      const { width, height } = map.getContainer().getBoundingClientRect();
      setPanelPos({ x: width - 300, y: Math.max(20, height / 2 - 80) });
    } else {
      setPanelPos({ x: 100, y: 100 });
    }
  }, []);

  const onPanelPointerDown = useCallback((e) => {
    // Allow drag from panel background or scroll container, but not from interactive children
    const tag = e.target.tagName;
    if (tag === 'BUTTON' || tag === 'A' || tag === 'IMG' || tag === 'INPUT' || tag === 'SELECT') return;
    if (e.target.closest('button, a, .person-panel-family-link, .person-panel-place-link')) return;
    const panel = e.currentTarget;
    const rect = panel.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;
    dragRef.current = { offsetX, offsetY };
    panel.setPointerCapture(e.pointerId);
  }, []);

  const onPanelPointerMove = useCallback((e) => {
    if (!dragRef.current) return;
    setPanelPos({
      x: e.clientX - dragRef.current.offsetX,
      y: e.clientY - dragRef.current.offsetY,
    });
  }, []);

  const onPanelPointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  const onClick = useCallback((event) => {
    const feature = event.features && event.features[0];
    if (feature && feature.properties.cluster) {
      if (clusterHover) {
        // Desktop: promote hover data to full popup
        setClusterPopup(clusterHover);
        setClusterHover(null);
      } else {
        // Mobile: no hover state, load cluster leaves directly
        const clusterId = feature.properties.cluster_id;
        const [clusterLng, clusterLat] = feature.geometry.coordinates;
        const source = event.target.getSource('family-points');
        source.getClusterLeaves(clusterId, Infinity, 0).then((leaves) => {
          const rawPoints = leaves.map((f) => ({
            personId: f.properties.personId,
            name: f.properties.personName,
            year: f.properties.year,
            locType: f.properties.locType,
            color: f.properties.color,
            place: compactPlace(lang === 'ru' ? f.properties.placeRu : f.properties.place),
            surname: f.properties.surname,
            surname2: f.properties.surname2,
          }));
          const grouped = new Map();
          const points = [];
          for (const p of rawPoints) {
            if (p.locType === 'birth' || p.locType === 'death') {
              points.push(p);
            } else {
              if (!grouped.has(p.personId)) grouped.set(p.personId, { ...p, years: [] });
              if (p.year) grouped.get(p.personId).years.push(p.year);
            }
          }
          for (const g of grouped.values()) {
            g.years.sort((a, b) => a - b);
            points.push({ ...g, year: g.years.join(', ') });
          }
          points.sort((a, b) => {
            const aY = typeof a.year === 'number' ? a.year : parseInt(a.year) || 0;
            const bY = typeof b.year === 'number' ? b.year : parseInt(b.year) || 0;
            return bY - aY;
          });
          const placeCounts = {};
          points.forEach((p) => {
            const short = p.place.split(',')[0].trim();
            placeCounts[short] = (placeCounts[short] || 0) + 1;
          });
          const sorted = Object.entries(placeCounts).sort((a, b) => b[1] - a[1]);
          const places = sorted.slice(0, 3).map(([name]) => name);
          setClusterPopup({
            longitude: clusterLng,
            latitude: clusterLat,
            places,
            hasMore: sorted.length > 3,
            points,
          });
        }).catch(console.error);
      }
      return;
    }
    if (feature && !feature.properties.cluster) {
      if (hoverInfo) {
        // Desktop: use hover data
        const h = hoverInfo;
        setClusterPopup({
          longitude: h.longitude,
          latitude: h.latitude,
          places: [h.place].filter(Boolean),
          hasMore: false,
          points: [{
            personId: h.personId,
            name: h.personName,
            year: h.year,
            locType: h.locType,
            color: h.color,
            place: h.place,
            surname: h.surname,
            surname2: h.surname2,
          }],
        });
        setHoverInfo(null);
      } else {
        // Mobile: build from feature directly
        const props = feature.properties;
        const [ptLng, ptLat] = feature.geometry.coordinates;
        const place = compactPlace(lang === 'ru' ? props.placeRu : props.place);
        setClusterPopup({
          longitude: ptLng,
          latitude: ptLat,
          places: [place].filter(Boolean),
          hasMore: false,
          points: [{
            personId: props.personId,
            name: props.personName,
            year: props.year,
            locType: props.locType,
            color: props.color,
            place,
            surname: props.surname,
            surname2: props.surname2,
          }],
        });
      }
      return;
    }
    // Click on empty space — dismiss everything
    setHoverInfo(null);
    setHoverLines(null);
    setClusterPopup(null);
    setClusterHover(null);
    setSelectedPersonId(null);
    setPanelPos(null);
    hoveredClusterRef.current = null;
  }, [clusterHover, hoverInfo, lang]);

  const onMapLoad = useCallback((e) => {
    const map = e.target;
    const addArrowImage = () => {
      if (map.hasImage('line-arrow')) return;
      const size = 24;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(4, 4);
      ctx.lineTo(size - 4, size / 2);
      ctx.lineTo(4, size - 4);
      ctx.closePath();
      ctx.fill();
      const img = new Image();
      img.onload = () => {
        if (!map.hasImage('line-arrow')) {
          map.addImage('line-arrow', img, { sdf: true });
        }
      };
      img.src = canvas.toDataURL();
    };
    addArrowImage();
    map.on('style.load', addArrowImage);
  }, []);

  if (!mapStyle) {
    return <div className="globe-container" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' }}>Loading map…</div>;
  }

  return (
    <div className="globe-container">
      <MapGL
        ref={mapRef}
        initialViewState={{
          longitude: 30,
          latitude: 50,
          zoom: 2,
        }}
        projection={projection}
        mapStyle={mapStyle}
        interactiveLayerIds={['unclustered-point', 'clusters']}
        onLoad={onMapLoad}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
        onClick={onClick}
        cursor={cursor}
      >

        <Source id="hover-lines" type="geojson" data={hoverLines || selectedPersonLines || allPaths || EMPTY_GEOJSON}>
          <Layer {...lineLayer} />
          <Layer {...lineArrowLayer} />
          <Layer {...debugMeshEdgeLayer} />
          <Layer {...debugMeshNodeLayer} />
        </Source>

        <Source
          id="family-points"
          type="geojson"
          data={filteredPointsGeoJson}
          cluster={true}
          clusterMaxZoom={14}
          clusterRadius={40}
          clusterProperties={{
            minGen: [['min', ['accumulated'], ['get', 'minGen']], ['get', 'generation']],
          }}
        >
          <Layer {...clusterLayer} />
          <Layer {...dynamicClusterCountLayer} />
          <Layer {...dynamicUnclusteredLayer} />
          <Layer {...dynamicUnclusteredLabelLayer} />
        </Source>

        <Source id="highlight-points" type="geojson" data={selectedPersonPoints}>
          <Layer {...highlightPointLayer} />
          <Layer {...highlightLabelLayer} />
        </Source>
        <Source id="highlight-place-labels" type="geojson" data={selectedPersonPlaceLabels}>
          <Layer {...highlightPlaceLabelLayer} />
        </Source>

        {hoverInfo && !clusterPopup && (
          <Popup
            className="cluster-hover-popup"
            longitude={hoverInfo.longitude}
            latitude={hoverInfo.latitude}
            closeButton={false}
            closeOnClick={false}
            anchor="left"
            offset={14}
          >
            <div style={{ fontSize: '13px', color: '#333' }}>
              {hoverInfo.place}
            </div>
          </Popup>
        )}

        {clusterHover && !clusterPopup && (
          <Popup
            className="cluster-hover-popup"
            longitude={clusterHover.longitude}
            latitude={clusterHover.latitude}
            closeButton={false}
            closeOnClick={false}
            anchor="left"
            offset={14}
          >
            <div style={{ fontSize: '13px', color: '#333' }}>
              {clusterHover.places.join(' / ')}{clusterHover.hasMore ? (lang === 'ru' ? ' и др.' : ' etc.') : ''}
            </div>
          </Popup>
        )}

        {clusterPopup && (
          <Popup
            longitude={clusterPopup.longitude}
            latitude={clusterPopup.latitude}
            closeButton={true}
            closeOnClick={false}
            onClose={() => setClusterPopup(null)}
            anchor="bottom"
            offset={20}
            maxWidth="280px"
          >
            <div style={{ fontSize: '14px', marginBottom: '4px', color: '#666' }}>
              {clusterPopup.places.join(' / ')}{clusterPopup.hasMore ? (lang === 'ru' ? ' и др.' : ' etc.') : ''}
            </div>
            <div style={{ maxHeight: '240px', overflowY: 'auto', fontSize: '12px', lineHeight: '1.6' }}>
              {clusterPopup.points.map((pt, i) => (
                <div
                  key={i}
                  className="cluster-entry"
                  style={{ display: 'flex', alignItems: 'center', gap: '5px' }}
                  onMouseEnter={() => showPersonLines(pt.personId)}
                  onMouseLeave={() => setHoverLines(null)}
                >
                  <span style={{
                    display: 'inline-block',
                    width: 8, height: 8,
                    borderRadius: '50%',
                    background: pt.color,
                    flexShrink: 0,
                  }} />
                  <span>
                    {locTypeSymbol(pt.locType)}{' '}
                    <span
                      className="cluster-entry-name"
                      onClick={(e) => { selectPerson(pt.personId, e); setClusterPopup(null); setHoverLines(null); }}
                    >{abbreviateName(pt.name, { surname: pt.surname, surname2: pt.surname2 })}</span>
                    {pt.year ? `, ${pt.year}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </Popup>
        )}
      </MapGL>

      <div className="top-bar">
        <div className="top-bar-left">
          <span className="top-bar-title">{s.title}</span>
          <span className="top-bar-stats">{s.stats(connectedCount, filteredPointsGeoJson.features.length)}</span>
        </div>
        <div className="top-bar-root">
          <span className="root-label">{s.rootLabel}: </span>
          <span className="root-current" onClick={() => { setShowRootDropdown(true); setTimeout(() => rootInputRef.current?.focus(), 0); }}>
            {rootPerson} <span className="root-chevron">▾</span>
          </span>
          {showRootDropdown && (
            <div className="root-dropdown">
              <div className="root-dropdown-title">{s.rootLabel}: <strong>{rootPerson}</strong></div>
              <input
                ref={rootInputRef}
                type="text"
                className="root-search"
                placeholder={s.rootSearchPlaceholder}
                value={rootSearch}
                onChange={(e) => setRootSearch(e.target.value)}
                onBlur={() => setTimeout(() => setShowRootDropdown(false), 200)}
              />
              <div className="root-results">
                {searchResults.map((p) => (
                  <div
                    key={p.id}
                    className={`root-result ${peopleWithLocations.has(p.id) ? '' : 'root-result-dim'}`}
                    onMouseDown={() => {
                      setRootId(p.id);
                      setRootSearch('');
                      setShowRootDropdown(false);
                    }}
                  >
                    {graphPersonName(p, lang)}
                  </div>
                ))}
                {rootSearch && searchResults.length === 0 && (
                  <div className="root-result-dim" style={{ padding: '6px 8px' }}>{s.noResults}</div>
                )}
              </div>
            </div>
          )}
        </div>
        <div className="top-bar-search">
          <input
            ref={personSearchRef}
            type="text"
            className="person-search-input"
            placeholder={s.searchPlaceholder}
            value={personSearch}
            onFocus={() => setShowPersonSearch(true)}
            onChange={(e) => { setPersonSearch(e.target.value); setShowPersonSearch(true); }}
            onBlur={() => setTimeout(() => setShowPersonSearch(false), 200)}
          />
          {showPersonSearch && personSearchResults.length > 0 && (
            <div className="person-search-results">
              {personSearchResults.map((p) => (
                <div
                  key={p.id}
                  className={`root-result ${peopleWithLocations.has(p.id) ? '' : 'root-result-dim'}`}
                  onMouseDown={() => selectPersonFromSearch(p.id)}
                >
                  {graphPersonName(p, lang)}
                </div>
              ))}
            </div>
          )}
          {showPersonSearch && personSearch && personSearchResults.length === 0 && (
            <div className="person-search-results">
              <div className="root-result-dim" style={{ padding: '6px 8px' }}>{s.noResults}</div>
            </div>
          )}
        </div>
        <div className="lang-toggle">
          <button
            className={lang === 'ru' ? 'lang-active' : ''}
            onClick={() => setLang('ru')}
          >РУ</button>
          <button
            className={lang === 'en' ? 'lang-active' : ''}
            onClick={() => setLang('en')}
          >EN</button>
        </div>
        <span className="top-bar-divider" />
        <div
          className="projection-toggle"
          title={projection === 'globe' ? 'Globe' : 'Flat map'}
          onClick={() => setProjection(p => p === 'globe' ? 'mercator' : 'globe')}
        >
          <svg className="projection-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <line x1="2" y1="12" x2="22" y2="12" />
            <line x1="12" y1="4" x2="12" y2="20" />
          </svg>
          <div className={`projection-slider-track ${projection === 'globe' ? 'projection-globe' : 'projection-flat'}`}>
            <div className="projection-slider-thumb" />
          </div>
          <svg className="projection-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="12" cy="12" r="10" />
            <ellipse cx="12" cy="12" rx="4" ry="10" />
            <line x1="2" y1="12" x2="22" y2="12" />
          </svg>
        </div>
        <span className="top-bar-divider" />
        <button className="root-icon-btn" title={s.rootLabel} onClick={() => { setShowRootDropdown(true); setTimeout(() => rootInputRef.current?.focus(), 0); }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
            <circle cx="12" cy="7" r="4"/>
          </svg>
        </button>
      </div>

      <div className={`legend ${legendCollapsed ? 'legend-collapsed' : ''}`}>
        <h3 onClick={() => setLegendCollapsed((c) => !c)} style={{ cursor: 'pointer' }}>
          {s.generations} <span className="legend-toggle">{legendCollapsed ? '▸' : '▾'}</span>
        </h3>
        {!legendCollapsed && (
          <>
            <div className="gen-filter">
              <div className="gen-filter-label">
                {s.showGen(activeGenRange[0], activeGenRange[1])}
              </div>
              <div className="range-slider">
                <input
                  type="range"
                  min={genRangeBounds.min}
                  max={genRangeBounds.max}
                  value={activeGenRange[0]}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    const currentRange = genRangeDraft ?? genRange;
                    setGenRangeDraft([Math.min(val, currentRange[1]), currentRange[1]]);
                  }}
                  onMouseUp={() => {
                    if (genRangeDraft) {
                      setGenRange(genRangeDraft);
                      setGenRangeDraft(null);
                    }
                  }}
                  onTouchEnd={() => {
                    if (genRangeDraft) {
                      setGenRange(genRangeDraft);
                      setGenRangeDraft(null);
                    }
                  }}
                />
                <input
                  type="range"
                  min={genRangeBounds.min}
                  max={genRangeBounds.max}
                  value={activeGenRange[1]}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    const currentRange = genRangeDraft ?? genRange;
                    setGenRangeDraft([currentRange[0], Math.max(val, currentRange[0])]);
                  }}
                  onMouseUp={() => {
                    if (genRangeDraft) {
                      setGenRange(genRangeDraft);
                      setGenRangeDraft(null);
                    }
                  }}
                  onTouchEnd={() => {
                    if (genRangeDraft) {
                      setGenRange(genRangeDraft);
                      setGenRangeDraft(null);
                    }
                  }}
                />
              </div>
            </div>
            <div className="legend-items-row">
              {legendEntries.map((e) => (
                <div className="legend-item" key={e.gen}>
                  <span className="legend-dot" style={{ background: e.color }} />
                  <span>{e.label}</span>
                </div>
              ))}
            </div>
            <label className="show-all-paths-label">
              <input
                type="checkbox"
                checked={showAllPaths}
                onChange={(e) => setShowAllPaths(e.target.checked)}
              />
              {lang === 'ru' ? 'Показать все пути' : 'Show all paths'}
            </label>
            {showAllPaths && (
              <label className="show-all-paths-label" style={{ marginLeft: 8 }}>
                <input
                  type="checkbox"
                  checked={bundlePaths}
                  onChange={(e) => setBundlePaths(e.target.checked)}
                />
                {lang === 'ru' ? 'Группировать' : 'Bundle'}
              </label>
            )}
          </>
        )}
      </div>


      {selectedPersonId && (() => {
        const person = familyData.people.find((p) => p.id === selectedPersonId);
        const graphPerson = graphPeopleMap.get(selectedPersonId);
        if (!person && !graphPerson) return null;
        const gen = generations.get(selectedPersonId);
        const name = graphPerson ? personName(graphPerson, lang) : personName(person, lang);
        const sex = person?.sex || graphPerson?.sex;
        const events = person ? person.locations
          .map((l, i) => ({ ...l, _i: i }))
          .sort((a, b) => {
            // Birth always first, death always last; otherwise by year, falling back to source order
            if (a.type === 'birth' && b.type !== 'birth') return -1;
            if (b.type === 'birth' && a.type !== 'birth') return 1;
            if (a.type === 'death' && b.type !== 'death') return 1;
            if (b.type === 'death' && a.type !== 'death') return -1;
            if (a.year && b.year) return a.year - b.year;
            return a._i - b._i;
          })
          : [];
        // Family: parents, spouses, children
        const gp = graphPerson || graphPeopleMap.get(selectedPersonId);
        const parents = [];
        if (gp?.parentFamilyId) {
          const fam = graphFamilyMap.get(gp.parentFamilyId);
          if (fam?.husband) parents.push(fam.husband);
          if (fam?.wife) parents.push(fam.wife);
        }
        const spouses = [];
        const childrenIds = new Set();
        if (gp?.spouseFamilyIds) {
          for (const fid of gp.spouseFamilyIds) {
            const fam = graphFamilyMap.get(fid);
            if (!fam) continue;
            const spouseId = fam.husband === selectedPersonId ? fam.wife : fam.husband;
            if (spouseId) spouses.push(spouseId);
            if (fam.children) fam.children.forEach((c) => childrenIds.add(c));
          }
        }
        const children = [...childrenIds];
        const familyEntry = (id) => {
          const gpe = graphPeopleMap.get(id);
          return gpe ? (
            <span key={id} className="person-panel-family-link" onClick={() => { setSelectedPersonId(id); setPanelPos(null); }}>
              {personName(gpe, lang)}
            </span>
          ) : null;
        };
        const hasFamily = parents.length > 0 || spouses.length > 0 || children.length > 0;
        return (
          <div
            className="person-panel"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={onPanelPointerDown}
            onPointerMove={onPanelPointerMove}
            onPointerUp={onPanelPointerUp}
            style={panelPos ? { '--panel-x': panelPos.x + 'px', '--panel-y': panelPos.y + 'px' } : undefined}
          >
            <button className="person-panel-close" onClick={() => { setSelectedPersonId(null); setPanelPos(null); }}>&times;</button>
            <div className="person-panel-scroll">
              <div className="person-panel-name">{name}</div>
              <div className="person-panel-gen">{getRelationshipLabel(rootId, selectedPersonId, rootAncestorMap, lang)}</div>
              {person?.photo && (
                <div className="person-panel-photo">
                  <img src={person.photo} alt={name} />
                </div>
              )}
              {hasFamily && (
                <div className="person-panel-family">
                  {parents.length > 0 && (
                    <div className="person-panel-family-row">
                      <span className="person-panel-family-label">{s.parents}:</span>
                      {parents.map((id, i) => (<Fragment key={id}>{familyEntry(id)}{i === 0 && parents.length > 1 && <span className="person-panel-family-sep">{lang === 'ru' ? ' и ' : ' and '}</span>}</Fragment>))}
                    </div>
                  )}
                  {spouses.length > 0 && (
                    <div className="person-panel-family-row">
                      <span className="person-panel-family-label">{lang === 'ru' ? (sex === 'F' ? 'Супруг' : 'Супруга') : 'Spouse'}:</span>
                      {spouses.map((id) => familyEntry(id))}
                    </div>
                  )}
                  {children.length > 0 && (
                    <div className="person-panel-family-row">
                      <span className="person-panel-family-label">{s.children}:</span>
                      {children.map((id) => familyEntry(id))}
                    </div>
                  )}
                </div>
              )}
              {events.length > 0 && (
                <div className="person-panel-events">
                  {events.map((loc, i) => (
                    <div key={i} className="person-panel-event">
                      <span className="person-panel-event-type">{locTypeLabel(loc.type, lang, sex)}</span>
                      {loc.spouse ? <span className="person-panel-event-spouse"> {lang === 'ru' ? (loc.spouseRu || loc.spouse) : loc.spouse}</span> : null}
                      {(loc.date || loc.year) ? <span className="person-panel-event-year"> ({formatDate(loc.date, lang) || loc.year})</span> : null}
                      {loc.place ? <span className="person-panel-event-place"> — <span className={loc.lat != null ? 'person-panel-place-link' : ''} onClick={loc.lat != null ? () => { const map = mapRef.current?.getMap(); if (map) map.flyTo({ center: [loc.lng, loc.lat], zoom: 8 }); } : undefined}>{compactPlace(lang === 'ru' ? (loc.placeRu || loc.place) : loc.place)}</span></span> : null}
                    </div>
                  ))}
                </div>
              )}
              {person?.links?.length > 0 && (
                <div className="person-panel-links">
                  {person.links.map((url, i) => {
                    const domain = new URL(url).hostname;
                    return (
                      <a key={i} href={url} target="_blank" rel="noopener noreferrer" title={domain}>
                        <img src={`https://www.google.com/s2/favicons?domain=${domain}&sz=32`} alt={domain} />
                      </a>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      <FamilyTreePanel
        isOpen={treePanelOpen}
        onToggle={() => setTreePanelOpen((o) => !o)}
        selectedPersonId={selectedPersonId || rootId}
        selectPerson={(id) => {
          setSelectedPersonId(id);
          // Fly to person's location if they have one
          const person = familyData.people.find((p) => p.id === id);
          const locs = person ? person.locations.filter((l) => l.lat != null) : [];
          if (locs.length > 0 && mapRef.current) {
            const map = mapRef.current.getMap();
            if (locs.length === 1) {
              map.flyTo({ center: [locs[0].lng, locs[0].lat], zoom: 4 });
            } else {
              const lngs = locs.map((l) => l.lng);
              const lats = locs.map((l) => l.lat);
              const pad = Math.min(100, Math.floor(map.getContainer().clientWidth * 0.15));
              map.fitBounds(
                [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
                { padding: pad, maxZoom: 5 }
              );
            }
          }
          setPanelPos(null);
        }}
        graphPeopleMap={graphPeopleMap}
        graphFamilyMap={graphFamilyMap}
        generationColors={generationColors}
        generations={generations}
        lang={lang}
        isMobile={isMobile}
      />
    </div>
  );
}
