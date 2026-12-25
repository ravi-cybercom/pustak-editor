import type { Book, Chapter } from './api';
import { expandInlineNotes, parseChapter } from './chapterParser';
import { splitNote } from './noteImages';

// ---------------------------------------------------------------- health check

export type Severity = 'problem' | 'warning';
export interface Finding {
  severity: Severity;
  /** the chapter it is about, or null for the whole book */
  chapterId: string | null;
  text: string;
}

const isWebImage = (uri: string) => /^https:\/\//i.test(uri.trim());

/** Things that look wrong in a book: empty chapters, broken notes, numbering, missing details. */
export function checkBook(book: Book, chapters: Chapter[]): Finding[] {
  const out: Finding[] = [];
  const add = (severity: Severity, chapterId: string | null, text: string) => out.push({ severity, chapterId, text });

  if (!book.title_gu?.trim()) add('warning', null, 'The book has no Gujarati title.');
  if (!book.author?.trim()) add('warning', null, 'The book has no author.');
  if (!book.cover_uri?.trim()) add('warning', null, 'The book has no cover picture, so readers see the title on a colour.');
  else if (!isWebImage(book.cover_uri)) add('problem', null, 'The cover picture is not a web (https) address, so it will not show.');
  if (!chapters.length) add('problem', null, 'The book has no chapters.');

  // numbering
  const seen = new Map<number, Chapter[]>();
  for (const c of chapters) seen.set(c.number, [...(seen.get(c.number) ?? []), c]);
  for (const [n, list] of seen) if (list.length > 1) add('problem', list[1].id, `${list.length} chapters share number ${n}. Move any chapter up or down and they are numbered again.`);
  const nums = [...seen.keys()].sort((a, b) => a - b);
  const gaps = nums.filter((n, i) => i > 0 && n !== nums[i - 1] + 1).length;
  if (gaps) add('warning', null, `The chapter numbers skip ${gaps === 1 ? 'once' : `${gaps} times`}. Moving any chapter numbers them 1, 2, 3… again.`);

  // repeated titles
  const titles = new Map<string, Chapter[]>();
  for (const c of chapters) {
    const k = (c.title_gu || c.title).trim().toLowerCase();
    if (k) titles.set(k, [...(titles.get(k) ?? []), c]);
  }
  for (const list of titles.values()) if (list.length > 1) add('warning', list[1].id, `"${list[0].title_gu || list[0].title}" is the title of ${list.length} chapters.`);

  for (const c of chapters) {
    const name = `Chapter ${c.label || c.number}`;
    if (!c.title.trim() && !c.title_gu?.trim()) add('warning', c.id, `${name} has no title.`);
    if (!c.body.trim()) {
      add('problem', c.id, `${name} is empty.`);
      continue;
    }
    const expanded = expandInlineNotes(c.body).body;
    if (expanded.includes('^[')) add('problem', c.id, `${name} has a note written in place (^[…]) that is never closed with "]".`);
    const { blocks, footnotes } = parseChapter(c.body);
    const used = new Set<string>();
    for (const b of blocks) {
      for (const m of b.marks) {
        if (m.kind !== 'footnote' || !m.value) continue;
        used.add(m.value);
        if (!(m.value in footnotes)) add('problem', c.id, `${name}: footnote ${m.value} is used in the text but has no note text.`);
        else if (!footnotes[m.value].trim()) add('problem', c.id, `${name}: footnote ${m.value} has empty note text.`);
      }
      if (/\[\^[^\]]*\]/.test(b.text)) add('problem', c.id, `${name} shows footnote markup as plain text near "${b.text.slice(Math.max(0, b.text.search(/\[\^/) - 20), b.text.search(/\[\^/) + 10)}".`);
      if (b.type === 'image' && b.imageUri && !isWebImage(b.imageUri)) add('problem', c.id, `${name} has a picture that is not a web (https) address.`);
    }
    // notes inside notes count as used
    for (const body of Object.values(footnotes)) for (const m of body.matchAll(/\[\^([^\]\s]+)\]/g)) used.add(m[1]);
    const unused = Object.keys(footnotes).filter((id) => !used.has(id));
    if (unused.length) add('warning', c.id, `${name} has note text for ${unused.length === 1 ? `footnote ${unused[0]}` : `${unused.length} footnotes (${unused.slice(0, 5).join(', ')}${unused.length > 5 ? '…' : ''})`} that the text never uses.`);
    for (const body of Object.values(footnotes))
      for (const part of splitNote(body)) if (part.kind === 'image' && !isWebImage(part.uri)) add('problem', c.id, `${name} has a picture in a note that is not a web (https) address.`);
  }
  return out;
}

// ---------------------------------------------------------------- export

export type ExportFormat = 'md' | 'txt' | 'json';

/** A book as a file. Markdown and JSON can be imported again on the Import page; JSON keeps everything. */
export function exportBook(book: Book, chapters: Chapter[], format: ExportFormat): { name: string; type: string; text: string } {
  const base = (book.title_gu || book.title).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'book';
  if (format === 'json') {
    const data = {
      title: book.title,
      titleGu: book.title_gu,
      author: book.author,
      series: book.series,
      description: book.description,
      chapters: chapters.map((c) => ({ title: c.title, titleGu: c.title_gu, section: c.section, label: c.label, body: c.body, ...(c.published === 0 ? { draft: true } : {}) })),
    };
    return { name: `${base}.json`, type: 'application/json', text: JSON.stringify(data, null, 2) + '\n' };
  }
  if (format === 'md') {
    const parts = [`title: ${book.title_gu || book.title}`, ''];
    // a "# " heading inside a chapter becomes "## " (they look the same), or the import would start a new chapter there
    for (const c of chapters) parts.push(`# ${(c.title_gu || c.title).trim() || `Chapter ${c.number}`}`, '', c.body.trim().replace(/^#(?=\s)/gm, '##'), '');
    return { name: `${base}.md`, type: 'text/markdown', text: parts.join('\n') };
  }
  // plain text: the words as a reader sees them, notes listed under each chapter
  const parts = [book.title_gu || book.title];
  if (book.author) parts.push(book.author);
  parts.push('');
  let section: string | null = null;
  for (const c of chapters) {
    if (c.section && c.section !== section) {
      section = c.section;
      parts.push('', section.toUpperCase(), '');
    }
    const head = `${c.label || c.number}. ${(c.title_gu || c.title).trim()}`;
    parts.push(head, '-'.repeat(Math.min(40, head.length)), '');
    const { blocks, footnotes } = parseChapter(c.body);
    for (const b of blocks) {
      if (b.type === 'divider') parts.push('* * *', '');
      else if (b.type === 'image') parts.push(`[Picture${b.text ? `: ${b.text}` : ''}]`, '');
      else if (b.text.trim()) {
        // a numbered footnote marker shows as [1], so it doesn't run into the word before it
        let t = b.text;
        for (const m of [...b.marks].filter((x) => x.kind === 'footnote' && !x.anchored).sort((x, y) => y.start - x.start))
          t = `${t.slice(0, m.start)}[${t.slice(m.start, m.end)}]${t.slice(m.end)}`;
        parts.push(t, '');
      }
    }
    const notes = Object.entries(footnotes);
    if (notes.length) {
      parts.push('Notes');
      for (const [id, body] of notes) parts.push(`[${id}] ${body.replace(/!\[[^\]]*\]\([^)]+\)/g, '[Picture]').replace(/\s+/g, ' ').trim()}`);
      parts.push('');
    }
    parts.push('');
  }
  return { name: `${base}.txt`, type: 'text/plain', text: parts.join('\n').replace(/\n{3,}/g, '\n\n') };
}

/** Starts a download of the text in the browser. */
export function download(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------- find and replace

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The pattern for a search: plain text, optionally only as a whole word (Gujarati letters and signs count). */
export function findPattern(find: string, wholeWord: boolean, matchCase: boolean): RegExp | null {
  if (!find) return null;
  const core = escapeRe(find);
  const src = wholeWord ? `(?<![\\p{L}\\p{M}\\p{N}])${core}(?![\\p{L}\\p{M}\\p{N}])` : core;
  return new RegExp(src, `gu${matchCase ? '' : 'i'}`);
}

export interface Snippet {
  before: string;
  found: string;
  after: string;
}

/** Up to `max` places where the pattern is found, with some text on each side. */
export function snippets(text: string, re: RegExp, max = 3): { count: number; list: Snippet[] } {
  const list: Snippet[] = [];
  let count = 0;
  for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
    count++;
    if (list.length < max) {
      const i = m.index ?? 0;
      list.push({
        before: text.slice(Math.max(0, i - 40), i).replace(/\s+/g, ' '),
        found: m[0],
        after: text.slice(i + m[0].length, i + m[0].length + 40).replace(/\s+/g, ' '),
      });
    }
  }
  return { count, list };
}

/** The new text: every match replaced with the replacement, taken literally ($ signs and all). */
export const replaceAll = (text: string, re: RegExp, replacement: string) => text.replace(new RegExp(re.source, re.flags), () => replacement);

/** Whether the search could change footnote or picture markup rather than words. */
export const touchesMarkup = (find: string) => /[[\]^!()>#*_]/.test(find);
