/**
 * Pictures in a footnote or a dictionary entry: `![caption](https://...)` anywhere in the note's text.
 * In a chapter, a picture line right under a footnote definition belongs to that footnote.
 */
const IMAGE = /!\[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)/g;

export type NotePart = { kind: 'text'; text: string } | { kind: 'image'; uri: string; caption: string };

/** The note split into text and pictures, in order. Empty text between pictures is left out. */
export function splitNote(text: string): NotePart[] {
  const parts: NotePart[] = [];
  let last = 0;
  for (const m of text.matchAll(IMAGE)) {
    const before = text.slice(last, m.index).trim();
    if (before) parts.push({ kind: 'text', text: before });
    parts.push({ kind: 'image', uri: m[2], caption: m[1].trim() });
    last = m.index! + m[0].length;
  }
  const rest = text.slice(last).trim();
  if (rest) parts.push({ kind: 'text', text: rest });
  return parts;
}

/** The note's words without its pictures (for previews and lengths). */
export const noteText = (text: string) =>
  splitNote(text)
    .filter((p): p is { kind: 'text'; text: string } => p.kind === 'text')
    .map((p) => p.text)
    .join('\n');
