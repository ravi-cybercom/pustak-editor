import { isNoteAnchor, type Block, type InlineMark, type ParsedChapter } from './chapterParser';
/** Characters that end a word (the same as the app's shared/footnoteConvert.ts). */
const WORD_STOP = /[\s*_\[\](){}<>.,;:!?"'“”‘’।॥|—–\-]/;
import { normalizeForSearch } from './phonetic';

/**
 * Finds dictionary words in a chapter's text as it is read, so a word opens its dictionary note without
 * the admin having to link it in the chapter. The text itself is not changed, so readers' highlights and
 * reading positions stay where they are.
 */
export interface GlossaryIndex {
  /** folded term or other spelling (words joined by one space) -> entry id */
  forms: Map<string, string>;
  /** how each form may change at its end; a form missing here takes the usual Gujarati endings */
  modes?: Map<string, GlossaryMode>;
  /** the longest form, in words */
  maxWords: number;
}

/**
 * How a dictionary word may change in the text:
 * - auto: the word, its other spellings, and the usual Gujarati endings (entries saved before 1.4.8)
 * - all: also any word that begins with it (દાદાખાચર, દાદાખાચરના, દાદાખાચરને, દાદાખાચરથી…)
 * - exact: only the word and the other spellings typed for it
 * Kept as a mark in the entry's list of other spellings ("*" or "="), so no database change is
 * needed and older app versions, which fold the mark away to nothing, simply ignore it.
 */
export type GlossaryMode = 'auto' | 'all' | 'exact';
export const MODE_MARK = { all: '*', exact: '=' } as const;

export function modeOfAliases(aliases: string[]): GlossaryMode {
  if (aliases.includes(MODE_MARK.all)) return 'all';
  if (aliases.includes(MODE_MARK.exact)) return 'exact';
  return 'auto';
}
/** The other spellings without the mark. */
export const realAliases = (aliases: string[]) => aliases.filter((a) => a !== MODE_MARK.all && a !== MODE_MARK.exact);
/** The list to store: the mark first, then the spellings. */
export const aliasesWithMode = (aliases: string[], mode: GlossaryMode) => (mode === 'auto' ? realAliases(aliases) : [MODE_MARK[mode], ...realAliases(aliases)]);

/**
 * Endings that Gujarati adds to a word (ભગવાનની, મહારાજે, સ્વામીજી), so the word still opens its entry.
 * Kept folded like the forms, longest first.
 */
const SUFFIXES = [
  'ઓમાંથી', 'માંથી', 'ઓનું', 'ઓની', 'ઓનો', 'ઓના', 'ઓને', 'ઓએ', 'ઓમાં',
  'નાં', 'નું', 'ની', 'નો', 'ના', 'ને', 'માં', 'થી', 'થકી', 'એ', 'ઓ', 'જી', 'ે', 'ો',
]
  .map((s) => normalizeForSearch(s))
  .filter(Boolean)
  .filter((s, i, all) => all.indexOf(s) === i)
  .sort((a, b) => b.length - a.length);

/** Entries in the order they should win when two share a form (the first keeps it). */
export function buildGlossaryIndex(entries: { id: string; forms: string[]; mode?: GlossaryMode }[]): GlossaryIndex {
  const forms = new Map<string, string>();
  const modes = new Map<string, GlossaryMode>();
  let maxWords = 1;
  for (const e of entries) {
    for (const f of e.forms) {
      const key = normalizeForSearch(f);
      if (key.length < 2 || forms.has(key)) continue;
      forms.set(key, e.id);
      if (e.mode && e.mode !== 'auto') modes.set(key, e.mode);
      maxWords = Math.max(maxWords, key.split(' ').length);
    }
  }
  return { forms, modes, maxWords };
}

interface Token {
  start: number;
  end: number;
  key: string;
}

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    if (WORD_STOP.test(text[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < text.length && !WORD_STOP.test(text[j])) j++;
    out.push({ start: i, end: j, key: normalizeForSearch(text.slice(i, j)) });
    i = j;
  }
  return out;
}

function lookup(index: GlossaryIndex, words: string[]): string | undefined {
  const key = words.join(' ');
  const hit = index.forms.get(key);
  if (hit) return hit;
  const head = words.slice(0, -1);
  const last = words[words.length - 1];
  const modeOf = (k: string) => index.modes?.get(k) ?? 'auto';
  // the usual Gujarati endings, for words that allow them
  for (const s of SUFFIXES) {
    if (last.length - s.length < 2 || !last.endsWith(s)) continue;
    const k = [...head, last.slice(0, -s.length)].join(' ');
    const id = index.forms.get(k);
    if (id && modeOf(k) !== 'exact') return id;
  }
  // any ending at all, for words set to match every form (the longest such word wins)
  if (index.modes?.size) {
    for (let n = last.length - 1; n >= 2; n--) {
      const k = [...head, last.slice(0, n)].join(' ');
      if (modeOf(k) === 'all') return index.forms.get(k);
    }
  }
  return undefined;
}

/** The entry a single typed or tapped word opens, with the same rules as the chapter text. */
export function lookupWord(index: GlossaryIndex, word: string): string | undefined {
  const words = normalizeForSearch(word).split(' ').filter(Boolean);
  return words.length ? lookup(index, words) : undefined;
}

/**
 * Glossary marks for every dictionary word in `text`, longest match first, leaving alone words that
 * already open a note, link to a chapter or are a footnote marker.
 */
export function findGlossaryMarks(text: string, existing: InlineMark[], index: GlossaryIndex): InlineMark[] {
  if (!index.forms.size || !text) return [];
  const taken = existing.filter((m) => m.kind === 'footnote' || m.kind === 'gloss' || m.kind === 'mention');
  // a word may sit inside a longer note (a verse's footnote) and still open its own entry, but never
  // overlaps a note's edge, a chapter link or an old marker
  const free = (a: number, b: number) =>
    taken.every((m) => b <= m.start || a >= m.end || (isNoteAnchor(m) && m.start <= a && b <= m.end && b - a < m.end - m.start));
  const toks = tokens(text);
  const out: InlineMark[] = [];
  for (let i = 0; i < toks.length; ) {
    let matched = 0;
    for (let n = Math.min(index.maxWords, toks.length - i); n >= 1; n--) {
      const run = toks.slice(i, i + n);
      // the words of a longer form must be separated by spaces or a line break only
      if (run.some((t, k) => k > 0 && !/^\s+$/.test(text.slice(run[k - 1].end, t.start)))) continue;
      if (run.some((t) => !t.key)) continue;
      const id = lookup(index, run.map((t) => t.key));
      const start = run[0].start;
      const end = run[n - 1].end;
      if (!id || !free(start, end)) continue;
      out.push({ start, end, kind: 'gloss', value: id });
      matched = n;
      break;
    }
    i += matched || 1;
  }
  return out;
}

/** The chapter with dictionary words marked in its paragraphs and verses. */
export function withGlossaryMarks(parsed: ParsedChapter, index: GlossaryIndex): ParsedChapter {
  if (!index.forms.size) return parsed;
  const blocks = parsed.blocks.map((b): Block => {
    if (b.type !== 'para' && b.type !== 'verse') return b;
    const found = findGlossaryMarks(b.text, b.marks, index);
    return found.length ? { ...b, marks: [...b.marks, ...found] } : b;
  });
  return { ...parsed, blocks };
}

/** The note a tap at `off` opens: the shortest footnote or dictionary mark there, so an inner word wins. */
export function noteMarkAt(marks: InlineMark[], off: number): InlineMark | undefined {
  let best: InlineMark | undefined;
  for (const m of marks) {
    if ((m.kind !== 'footnote' && m.kind !== 'gloss') || off < m.start || off >= m.end) continue;
    if (!best || m.end - m.start < best.end - best.start) best = m;
  }
  return best;
}
