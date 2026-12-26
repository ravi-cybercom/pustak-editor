/**
 * **bold** and *italic* inside a note's text (a footnote or a dictionary entry), with its line breaks
 * kept. A star without a partner stays as typed, so "5 * 3" or a "* " list line in a note is not changed.
 */
export interface NoteRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

/** Where the "**" closing the bold opened at `i` is, or -1. Bold may run over lines, not over a blank line. */
function boldEnd(src: string, i: number): number {
  const close = src.indexOf('**', i + 3);
  if (close < 0) return -1;
  const inner = src.slice(i + 2, close);
  return inner.trim() && !/\n\s*\n/.test(inner) ? close : -1;
}

/** Where the "*" closing the italic opened at `i` is, or -1. Italic stays on one line and hugs its words. */
function italicEnd(src: string, i: number): number {
  if (!src[i + 1] || /[\s*]/.test(src[i + 1])) return -1;
  for (let j = i + 1; j < src.length && src[j] !== '\n'; j++) {
    if (src[j] !== '*') continue;
    if (src[j + 1] === '*') j++;
    else if (!/\s/.test(src[j - 1])) return j;
  }
  return -1;
}

/** The note's text in runs of one look, in order, without the stars. */
export function noteRuns(src: string): NoteRun[] {
  const runs: NoteRun[] = [];
  let text = '';
  let bold = -1; // where the open bold / italic closes, or -1
  let italic = -1;
  const cut = () => {
    if (text) runs.push({ text, ...(bold >= 0 ? { bold: true } : null), ...(italic >= 0 ? { italic: true } : null) });
    text = '';
  };
  let i = 0;
  while (i < src.length) {
    if (i === bold) {
      cut();
      bold = -1;
      i += 2;
    } else if (i === italic) {
      cut();
      italic = -1;
      i += 1;
    } else if (bold < 0 && src.startsWith('**', i) && boldEnd(src, i) > 0) {
      cut();
      bold = boldEnd(src, i);
      i += 2;
    } else if (italic < 0 && src[i] === '*' && italicEnd(src, i) > 0) {
      cut();
      italic = italicEnd(src, i);
      i += 1;
    } else {
      text += src[i];
      i += 1;
    }
  }
  cut();
  return runs;
}

/** The note's words without the bold and italic stars (for previews, alerts and screen readers). */
export const plainNote = (src: string) =>
  noteRuns(src)
    .map((r) => r.text)
    .join('');
