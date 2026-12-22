import { memo, useMemo, type ReactNode } from 'react';
import { isFootnoteMarker, isNoteAnchor, parseChapter, segmentText, type Block } from './chapterParser';

/** The chapter as the app shows it: headings, paragraphs, verses, pictures, and notes on words. */
export const Preview = memo(function Preview({ body }: { body: string }) {
  const parsed = useMemo(() => parseChapter(body), [body]);
  const notes = Object.entries(parsed.footnotes);
  return (
    <div className="preview gu">
      {parsed.blocks.length ? parsed.blocks.map((b) => <BlockView key={b.index} block={b} notes={parsed.footnotes} />) : <p className="muted">The preview shows here as you type.</p>}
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
    </div>
  );
});

function NoteText({ text }: { text: string }) {
  // a note may end with picture lines
  const lines = text.split('\n');
  return (
    <span>
      {lines.map((l, i) => {
        const img = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(l.trim());
        return img ? <img key={i} className="note-img" src={img[2]} alt={img[1]} /> : <span key={i}>{inline(l)}</span>;
      })}
    </span>
  );
}

/** Notes may hold **bold** and *italic*: shown plainly here. */
function inline(s: string): ReactNode {
  return s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1');
}

function BlockView({ block, notes }: { block: Block; notes: Record<string, string> }) {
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
    if (marker) return <sup key={seg.start} className="marker" title={notes[marker.value ?? ''] ?? 'Missing note'}>[{seg.text}]</sup>;
    let el: ReactNode = seg.text;
    if (marks.some((m) => m.kind === 'bold')) el = <strong>{el}</strong>;
    if (marks.some((m) => m.kind === 'italic')) el = <em>{el}</em>;
    const anchor = marks.find(isNoteAnchor);
    if (anchor) {
      const text = anchor.kind === 'gloss' ? `Glossary: ${anchor.value}` : (notes[anchor.value ?? ''] ?? 'Missing note');
      el = (
        <span className={`anchor ${anchor.kind === 'footnote' && !notes[anchor.value ?? ''] ? 'missing' : ''}`} title={text}>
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
