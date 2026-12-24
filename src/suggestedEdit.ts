import { parseChapter } from './chapterParser';

const count = (text: string, part: string) => text.split(part).length - 1;

/**
 * Puts a reader's correction into the chapter text (the same rule as the app's shared/suggestedEdit.ts).
 * When the same words are in the chapter more than once, the ones in the paragraph the reader corrected
 * are changed. Null when the words are not there any more.
 */
export function applyCorrection(body: string, block: number | null, original: string, suggestion: string): string | null {
  if (!original || !body.includes(original)) return null;
  let nth = 0;
  if (block != null && count(body, original) > 1) {
    for (const b of parseChapter(body).blocks) if (b.index < block) nth += count(b.text, original);
    nth = Math.min(nth, count(body, original) - 1);
  }
  let at = body.indexOf(original);
  while (nth-- > 0) at = body.indexOf(original, at + original.length);
  return body.slice(0, at) + suggestion + body.slice(at + original.length);
}
