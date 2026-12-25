/**
 * Chapter markup used by the admin editor, the reader and (later) the website.
 *
 *   ## Heading
 *   Plain paragraph with **bold**, *italic*, a footnote[^1] and a
 *   link to another chapter @[Chapter 3](book-id/chapter-id).
 *   A word that opens its footnote when tapped: [સત્સંગ][^2].
 *   A word that opens a glossary entry when tapped: [અક્ષરધામ]{g:akshardham}.
 *
 *   > A verse line
 *   > A second verse line
 *
 *   ---                         (divider)
 *   ![Caption](https://...)     (image)
 *
 *   [^1]: Footnote text.
 *   ![Caption](https://...)     (a picture line right under a footnote belongs to that footnote)
 *
 *   A footnote written right where it belongs, with no number and nothing at the end of the chapter:
 *   [બદરિકાશ્રમમાં ગયા.]^[આ કથાનો પ્રસંગ...]   (the words open the note, like [words][^1])
 *   a word^[the note]                       (a numbered marker, like word[^1])
 */
export type MarkKind = 'bold' | 'italic' | 'footnote' | 'mention' | 'gloss';

export interface InlineMark {
  start: number;
  end: number;
  kind: MarkKind;
  /** footnote id, glossary entry id, or mention target "bookId/chapterId" */
  value?: string;
  /**
   * footnote only: true when the footnote is attached to words of the text ([word][^1]), so the mark
   * covers those words. False or missing for an old marker (word[^1]), whose mark covers the id itself.
   */
  anchored?: boolean;
}

/** A footnote or glossary mark that covers words of the text (as opposed to an old "[n]" marker). */
export const isNoteAnchor = (m: InlineMark) => m.kind === 'gloss' || (m.kind === 'footnote' && !!m.anchored);
/** An old footnote marker: the id itself is in the text and is drawn as " [n]". */
export const isFootnoteMarker = (m: InlineMark) => m.kind === 'footnote' && !m.anchored;

/** How far to look for the bracket that closes a note. Notes can be whole passages, so it is generous. */
const NOTE_MAX = 100_000;

/**
 * A note on words at `i` (src[i] is "["): `[words][^id]` or `[words]{g:id}`. The words may hold
 * **bold**, *italic*, other notes (a word's footnote inside a verse's footnote) and run over the lines
 * of a verse; their brackets must pair up. Null when the bracket at `i` does not open a note.
 */
export function noteAt(src: string, i: number): { inner: string; kind: 'footnote' | 'gloss'; id: string; length: number } | null {
  let depth = 0;
  const stop = Math.min(src.length, i + NOTE_MAX);
  for (let j = i; j < stop; j++) {
    const c = src[j];
    if (c === '[') depth++;
    else if (c === ']' && --depth === 0) {
      const tail = src.slice(j + 1, j + 200);
      const f = /^\[\^([^\]\s]+)\]/.exec(tail);
      const g = f ? null : /^\{g:([^}\s]+)\}/.exec(tail);
      const m = f ?? g;
      if (!m || j === i + 1) return null;
      return { inner: src.slice(i + 1, j), kind: f ? 'footnote' : 'gloss', id: m[1], length: j + 1 - i + m[0].length };
    }
  }
  return null;
}

export type BlockType = 'heading' | 'para' | 'verse' | 'divider' | 'image';

export interface Block {
  index: number;
  type: BlockType;
  /** Plain text (markup removed). Highlights use offsets into this. */
  text: string;
  marks: InlineMark[];
  imageUri?: string;
}

export interface ParsedChapter {
  blocks: Block[];
  footnotes: Record<string, string>;
}

const FOOTNOTE_DEF = /^\[\^([^\]]+)\]:\s*(.*)$/;

/** Where the "]" closing the bracket opened at `open` is (brackets inside pair up), or -1. */
function closingBracket(src: string, open: number): number {
  let depth = 0;
  const stop = Math.min(src.length, open + NOTE_MAX);
  for (let j = open; j < stop; j++) {
    if (src[j] === '[') depth++;
    else if (src[j] === ']' && --depth === 0) return j;
  }
  return -1;
}

/**
 * Inline footnotes (`^[text]`) turned into the numbered form the rest of the app knows: each one
 * becomes `[^n]` in place, with its text kept under that number. `[words]^[text]` so becomes
 * `[words][^n]` (the words open the note) and `word^[text]` becomes `word[^n]` (a numbered marker).
 * Numbers continue after the highest one the chapter already uses, so they never clash. The visible
 * text is unchanged, so highlights stay where they are. A note may hold a picture, brackets that pair
 * up, other inline notes, and run over several lines.
 */
export function expandInlineNotes(body: string): { body: string; notes: Record<string, string> } {
  if (!body.includes('^[')) return { body, notes: {} };
  const used = new Set<string>();
  let max = 0;
  for (const m of body.matchAll(/\[\^([^\]\s]+)\]/g)) {
    used.add(m[1]);
    if (/^\d+$/.test(m[1])) max = Math.max(max, Number(m[1]));
  }
  const notes: Record<string, string> = {};
  const nextId = () => {
    do max++;
    while (used.has(String(max)));
    return String(max);
  };
  const expand = (src: string): string => {
    let out = '';
    let i = 0;
    while (i < src.length) {
      if (src.startsWith('^[', i)) {
        const close = closingBracket(src, i + 1);
        const inner = close > 0 ? src.slice(i + 2, close).trim() : '';
        if (close > 0 && inner) {
          const id = nextId();
          // a note inside a note gets its own number too
          notes[id] = expand(inner);
          out += `[^${id}]`;
          i = close + 1;
          continue;
        }
      }
      out += src[i];
      i++;
    }
    return out;
  };
  return { body: expand(body), notes };
}

export function parseInline(src: string): { text: string; marks: InlineMark[] } {
  const marks: InlineMark[] = [];
  let text = '';
  let i = 0;
  const open: Partial<Record<'bold' | 'italic', number>> = {};
  while (i < src.length) {
    if (src.startsWith('**', i)) {
      if (open.bold !== undefined) {
        marks.push({ start: open.bold, end: text.length, kind: 'bold' });
        delete open.bold;
      } else open.bold = text.length;
      i += 2;
      continue;
    }
    if (src[i] === '*' ) {
      if (open.italic !== undefined) {
        marks.push({ start: open.italic, end: text.length, kind: 'italic' });
        delete open.italic;
      } else open.italic = text.length;
      i += 1;
      continue;
    }
    if (src[i] === '[' && !src.startsWith('[^', i)) {
      const n = noteAt(src, i);
      if (n) {
        // notes inside come first in the list, so a tap on an inner word opens the inner note
        const inner = parseInline(n.inner);
        const start = text.length;
        for (const im of inner.marks) marks.push({ ...im, start: im.start + start, end: im.end + start });
        text += inner.text;
        marks.push(n.kind === 'gloss' ? { start, end: text.length, kind: 'gloss', value: n.id } : { start, end: text.length, kind: 'footnote', value: n.id, anchored: true });
        i += n.length;
        continue;
      }
    }
    if (src.startsWith('[^', i)) {
      const close = src.indexOf(']', i);
      if (close > i) {
        const id = src.slice(i + 2, close);
        const start = text.length;
        text += id;
        marks.push({ start, end: text.length, kind: 'footnote', value: id });
        i = close + 1;
        continue;
      }
    }
    if (src.startsWith('@[', i)) {
      const m = /^@\[([^\]]+)\]\(([^)]+)\)/.exec(src.slice(i));
      if (m) {
        const start = text.length;
        text += m[1];
        marks.push({ start, end: text.length, kind: 'mention', value: m[2] });
        i += m[0].length;
        continue;
      }
    }
    text += src[i];
    i += 1;
  }
  return { text, marks };
}

/**
 * A paragraph's lines are joined with spaces, except inside a note's brackets: a footnote or dictionary
 * link around two plain lines (a verse written without ">") keeps its line break.
 */
function joinParaLines(lines: string[]): string {
  const raw = lines.join('\n');
  let out = '';
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === '[' && raw[i + 1] !== '^') {
      const n = noteAt(raw, i);
      if (n) {
        out += raw.slice(i, i + n.length);
        i += n.length;
        continue;
      }
    }
    out += raw[i] === '\n' ? ' ' : raw[i];
    i++;
  }
  return out;
}

export function parseChapter(source: string): ParsedChapter {
  // notes written in place (^[...]) first become numbered notes like the others
  const { body, notes: inline } = expandInlineNotes(source.replace(/\r\n?/g, '\n'));
  const lines = body.split('\n');
  const footnotes: Record<string, string> = { ...inline };
  const blocks: Block[] = [];
  let para: string[] = [];
  let verse: string[] = [];

  const push = (type: BlockType, raw: string, extra?: Partial<Block>) => {
    const { text, marks } = parseInline(raw);
    blocks.push({ index: blocks.length, type, text, marks, ...extra });
  };
  const flush = () => {
    if (para.length) push('para', joinParaLines(para));
    if (verse.length) push('verse', verse.join('\n'));
    para = [];
    verse = [];
  };

  // the footnote whose definition is the line just above (a picture line right under it belongs to it)
  let lastNote: string | null = null;
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const fn = FOOTNOTE_DEF.exec(line.trim());
    if (fn) {
      flush();
      footnotes[fn[1]] = fn[2];
      lastNote = fn[1];
      continue;
    }
    if (lastNote && /^!\[[^\]]*\]\([^)]+\)$/.test(line.trim())) {
      footnotes[lastNote] = `${footnotes[lastNote]}\n${line.trim()}`.trim();
      continue;
    }
    lastNote = null;
    if (!line.trim()) {
      flush();
      continue;
    }
    if (/^#{1,3}\s+/.test(line)) {
      flush();
      push('heading', line.replace(/^#{1,3}\s+/, ''));
      continue;
    }
    if (/^-{3,}$/.test(line.trim())) {
      flush();
      blocks.push({ index: blocks.length, type: 'divider', text: '', marks: [] });
      continue;
    }
    const img = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line.trim());
    if (img) {
      flush();
      push('image', img[1], { imageUri: img[2] });
      continue;
    }
    // a verse line; "[> ..." is a verse line whose first words open a note (the bracket was typed before
    // the ">"), so the bracket moves after it
    const opensNote = /^\[>/.test(line);
    if (line.startsWith('>') || opensNote) {
      if (para.length) flush();
      verse.push(opensNote ? `[${line.slice(1).replace(/^>\s?/, '')}` : line.replace(/^>\s?/, ''));
      continue;
    }
    if (verse.length) flush();
    para.push(line.trim());
  }
  flush();
  return { blocks, footnotes };
}

/** Plain text of the whole chapter, for search indexing and word counts. */
export function chapterPlainText(body: string): string {
  const { blocks, footnotes } = parseChapter(body);
  return [...blocks.map((b) => b.text), ...Object.values(footnotes)].join('\n');
}

export function countWords(body: string): number {
  return chapterPlainText(body).split(/\s+/).filter(Boolean).length;
}

/** Splits text into segments where each mark/highlight boundary starts a new segment. */
export interface Segment {
  start: number;
  end: number;
  text: string;
}
export function segmentText(text: string, boundaries: number[]): Segment[] {
  const cuts = Array.from(new Set([0, text.length, ...boundaries.filter((b) => b > 0 && b < text.length)])).sort(
    (a, b) => a - b,
  );
  const out: Segment[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    out.push({ start: cuts[i], end: cuts[i + 1], text: text.slice(cuts[i], cuts[i + 1]) });
  }
  return out;
}
