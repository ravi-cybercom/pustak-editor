/**
 * Gujarati-aware search normaliser, shared by the app and the future website.
 * Folds common spelling variants so "સ્વામિનારાયણ" also matches
 * "સ્વામીનારાયણ", and strips zero-width joiners that break matching.
 */
const ZERO_WIDTH = /[​-‍⁠﻿]/g;

const FOLD: Record<string, string> = {
  'ી': 'િ', // long i -> short i
  'ૂ': 'ુ', // long u -> short u
  'ઈ': 'ઇ',
  'ઊ': 'ઉ',
  'ં': '', // anusvara
  'ઁ': '', // chandrabindu
  '઼': '', // nukta
  'ઃ': '', // visarga
  'ૅ': 'ે',
  'ૉ': 'ો',
  'ઍ': 'એ',
  'ઑ': 'ઓ',
  'ણ': 'ન',
  'ળ': 'લ',
  'શ': 'સ',
  'ષ': 'સ',
};

export function stripZeroWidth(s: string): string {
  return s.replace(ZERO_WIDTH, '');
}

export function normalizeForSearch(input: string): string {
  let s = stripZeroWidth(input).toLowerCase().normalize('NFC');
  let out = '';
  for (const ch of s) out += ch in FOLD ? FOLD[ch] : ch;
  // collapse punctuation to spaces
  out = out.replace(/[.,;:!?"'“”‘’()[\]{}|।॥—–\-_*#>@^]+/g, ' ');
  return out.replace(/\s+/g, ' ').trim();
}

/** Search words, plus whether the whole query was typed in quotes (exact phrase). */
export function searchTerms(raw: string): { terms: string[]; phrase: boolean } {
  const trimmed = raw.trim();
  const phrase = /^["“].+["”]$/.test(trimmed);
  return { terms: normalizeForSearch(phrase ? trimmed.slice(1, -1) : trimmed).split(' ').filter(Boolean), phrase };
}

/**
 * Known names and their variants (aliases, titles, spellings), folded with normalizeForSearch.
 * `of` maps any variant to every variant of the same person, `maxWords` is the longest variant in words.
 */
export interface VariantIndex {
  of: Map<string, string[]>;
  maxWords: number;
  /** folded name -> the name as the admin wrote it, for showing */
  label?: Map<string, string>;
}

/**
 * A search, ready to run: every group must be found, and a group is found when any one of its
 * alternatives is (a word, a phrase, or one of a person's names). Alternatives are folded text.
 */
export interface QueryPlan {
  groups: string[][];
  phrase: boolean;
}

/** Splits the query into groups and adds the other names of any known person it mentions. */
export function planQuery(raw: string, variants?: VariantIndex | null): QueryPlan {
  const { terms, phrase } = searchTerms(raw);
  if (!terms.length) return { groups: [], phrase };
  const withVariants = (text: string) => {
    const v = variants?.of.get(text);
    return v ? [text, ...v.filter((x) => x !== text)] : [text];
  };
  if (phrase) return { groups: [withVariants(terms.join(' '))], phrase };
  const groups: string[][] = [];
  const maxWords = Math.min(variants?.maxWords ?? 1, 8);
  for (let i = 0; i < terms.length; ) {
    let used = 1;
    let alts = [terms[i]];
    // the longest known name starting here wins ("મહારાણા પ્રતાપ" before "મહારાણા")
    for (let k = Math.min(maxWords, terms.length - i); k >= 1; k--) {
      const text = terms.slice(i, i + k).join(' ');
      if (variants?.of.has(text)) {
        alts = withVariants(text);
        used = k;
        break;
      }
    }
    groups.push(alts);
    i += used;
  }
  return { groups, phrase };
}

/** Whether `alt` occurs in folded text `norm` (whole words unless partial). Returns the index or -1. */
export function findFolded(norm: string, alt: string, partial: boolean, from = 0): number {
  if (!alt) return -1;
  for (let i = norm.indexOf(alt, from); i >= 0; i = norm.indexOf(alt, i + 1)) {
    if (partial) return i;
    const before = i === 0 || norm[i - 1] === ' ';
    const after = i + alt.length >= norm.length || norm[i + alt.length] === ' ';
    if (before && after) return i;
  }
  return -1;
}

/** FTS5 MATCH expression for a plan: exact words and phrases, alternatives joined with OR. */
export function buildFtsMatch(plan: QueryPlan): string | null {
  if (!plan.groups.length) return null;
  const q = (t: string) => `"${t.replace(/"/g, '""')}"`;
  return plan.groups.map((g) => (g.length === 1 ? q(g[0]) : `(${g.map(q).join(' OR ')})`)).join(' AND ');
}

/**
 * Builds an FTS5 MATCH expression. Every word must appear and each may be the start of a longer word
 * (so "મહારાજ" also finds "મહારાજે"). A query in quotes must appear as that exact phrase.
 */
export function buildFtsQuery(raw: string): string | null {
  const { terms, phrase } = searchTerms(raw);
  if (!terms.length) return null;
  const q = (t: string) => `"${t.replace(/"/g, '""')}"`;
  if (phrase) return `${q(terms.join(' '))}*`;
  return terms.map((t) => `${q(t)}*`).join(' AND ');
}
