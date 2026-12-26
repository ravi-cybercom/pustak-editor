import { Fragment, memo, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { isFootnoteMarker, isNoteAnchor, parseChapter, segmentText, type Block } from './chapterParser';
import { withGlossaryMarks, type GlossaryIndex } from './glossaryMatch';
import { splitNote } from './noteImages';
import { noteRuns } from './noteInline';

/** The chapter as the app shows it: headings, paragraphs, verses, pictures, and notes on words. */
type Open = { title: string; text: string; x: number; y: number; below: boolean };
type OpenNote = (title: string, text: string, e: MouseEvent<HTMLElement>) => void;

export const Preview = memo(function Preview({ body, glossary, index }: { body: string; glossary?: Map<string, { term: string; body: string }>; index?: GlossaryIndex }) {
  // dictionary words in the text open their entry, found the same way the app finds them
  const parsed = useMemo(() => (index ? withGlossaryMarks(parseChapter(body), index) : parseChapter(body)), [body, index]);
  const notes = Object.entries(parsed.footnotes);
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<Open | null>(null);
  // a click on a note's words opens it in a card next to them, as in the app
  const openNote: OpenNote = (title, text, e) => {
    e.stopPropagation();
    const el = box.current;
    if (!el) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const b = el.getBoundingClientRect();
    const below = r.top - b.top < 140;
    setOpen({ title, text, x: Math.min(Math.max(8, r.left - b.left + el.scrollLeft), b.width - 300), y: (below ? r.bottom : r.top) - b.top + el.scrollTop, below });
  };
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);
  useEffect(() => setOpen(null), [body]);
  return (
    <div className="preview gu" ref={box} onClick={() => setOpen(null)}>
      {parsed.blocks.length ? parsed.blocks.map((b) => <BlockView key={b.index} block={b} notes={parsed.footnotes} glossary={glossary} openNote={openNote} />) : <p className="muted">The preview shows here as you type.</p>}
      {notes.length ? (
        <div className="notes">
          <div className="notes-title">Notes</div>
          {notes.map(([id, text]) => (
            <div key={id} className="note" id={`note-${id}`}>
              <span className="note-id">{id}</span>
              <NoteText text={text} />
            </div>
          ))}
        </div>
      ) : null}
      {open ? (
        <div
          className={`note-card ${open.below ? 'below' : 'above'}`}
          style={{ left: open.x, top: open.y }}
          role="dialog"
          aria-label={open.title}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="row between">
            <strong>{open.title}</strong>
            <button className="chip-x" aria-label="Close" onClick={() => setOpen(null)}>
              ×
            </button>
          </div>
          <NoteText text={open.text} />
        </div>
      ) : null}
    </div>
  );
});

/** A note as the app shows it: its own line breaks, **bold** and *italic*, and its pictures. */
function NoteText({ text }: { text: string }) {
  return (
    <div className="note-text">
      {splitNote(text).map((p, i) =>
        p.kind === 'image' ? (
          <img key={i} className="note-img" src={p.uri} alt={p.caption} />
        ) : (
          <div key={i} className="note-words">
            {noteRuns(p.text).map((r, j) => {
              let el: ReactNode = r.text;
              if (r.bold) el = <strong>{el}</strong>;
              if (r.italic) el = <em>{el}</em>;
              return <Fragment key={j}>{el}</Fragment>;
            })}
          </div>
        ),
      )}
    </div>
  );
}

function BlockView({ block, notes, glossary, openNote }: { block: Block; notes: Record<string, string>; glossary?: Map<string, { term: string; body: string }>; openNote: OpenNote }) {
  if (block.type === 'divider') return <hr className="divider" />;
  if (block.type === 'image')
    return (
      <figure>
        <img src={block.imageUri} alt={block.text} />
        {block.text ? <figcaption>{block.text}</figcaption> : null}
      </figure>
    );
  const cuts: number[] = [];
  block.marks.forEach((m) => cuts.push(m.start, m.end));
  const segs = segmentText(block.text, cuts);
  const kids = segs.map((seg) => {
    const marks = block.marks.filter((m) => m.start <= seg.start && m.end >= seg.end);
    const marker = marks.find(isFootnoteMarker);
    if (marker) {
      const text = notes[marker.value ?? ''];
      return (
        <sup
          key={seg.start}
          className={`marker ${text === undefined ? 'missing' : ''}`}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLElement).click()}
          onClick={(e) => openNote(`Note ${seg.text}`, text ?? 'This note has no text yet. Add a line [^' + seg.text + ']: … at the end of the chapter.', e)}
        >
          [{seg.text}]
        </sup>
      );
    }
    let el: ReactNode = seg.text;
    if (marks.some((m) => m.kind === 'bold')) el = <strong>{el}</strong>;
    if (marks.some((m) => m.kind === 'italic')) el = <em>{el}</em>;
    const anchor = marks.find(isNoteAnchor);
    if (anchor) {
      const entry = anchor.kind === 'gloss' ? glossary?.get(anchor.value ?? '') : undefined;
      const text =
        anchor.kind === 'gloss'
          ? (entry?.body ?? (glossary ? `No dictionary entry has the id “${anchor.value}”.` : 'Loading the dictionary…'))
          : (notes[anchor.value ?? ''] ?? 'This note has no text yet.');
      const words = block.text.slice(anchor.start, anchor.end);
      el = (
        <span
          className={`anchor ${anchor.kind === 'footnote' && !notes[anchor.value ?? ''] ? 'missing' : ''}`}
          role="button"
          tabIndex={0}
          onClick={(e) => openNote(entry?.term ?? words, text, e)}
          onKeyDown={(e) => e.key === 'Enter' && openNote(entry?.term ?? words, text, e as unknown as MouseEvent<HTMLElement>)}
        >
          {el}
        </span>
      );
    }
    const mention = marks.find((m) => m.kind === 'mention');
    if (mention) el = <span className="mention" title={`Opens ${mention.value}`}>{el}</span>;
    return <span key={seg.start}>{el}</span>;
  });
  if (block.type === 'heading') return <h3>{kids}</h3>;
  if (block.type === 'verse') return <p className="verse">{kids}</p>;
  return <p>{kids}</p>;
}
