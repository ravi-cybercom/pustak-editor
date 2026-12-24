import { useEffect, useState } from 'react';
import { importBook, probeDrafts, parseBookText, type ImportedBook } from '../api';
import { go, setLeaveGuard } from '../router';
import { invalidate } from '../cache';
import { keys } from '../loaders';
import { errorText, Field, takeFile, toast } from '../ui';

/** Makes a new book from a .txt, .md or .json file: "# " starts each chapter. */
export function ImportPage() {
  const [book, setBook] = useState<ImportedBook | null>(null);
  const [fileName, setFileName] = useState('');
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [asDrafts, setAsDrafts] = useState(false);
  const [canDraft, setCanDraft] = useState(false);
  useEffect(() => {
    probeDrafts().then(setCanDraft).catch(() => setCanDraft(false));
  }, []);

  const read = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    try {
      const b = parseBookText(await file.text(), file.name);
      if (!b.chapters.length) throw new Error('No chapters found. Start each chapter with a line like "# Chapter name".');
      setBook(b);
      setFileName(file.name);
    } catch (e) {
      setBook(null);
      setError(errorText(e));
    }
  };

  const start = async () => {
    if (!book) return;
    setBusy({ done: 0, total: book.chapters.length });
    // leaving now would leave half a book behind: ask first
    setLeaveGuard(() => true);
    try {
      const id = await importBook(book, (done, total) => setBusy({ done, total }), asDrafts);
      invalidate(keys.shelf, 'analytics:');
      toast(`Imported ${book.chapters.length} ${book.chapters.length === 1 ? 'chapter' : 'chapters'}`);
      setLeaveGuard(null);
      go(`/book/${id}`);
    } catch (e) {
      // the book may already hold the chapters that went up before the failure
      toast(`${errorText(e)} Part of the book may already be saved; check Books before importing again.`, 'error');
      setLeaveGuard(null);
      setBusy(null);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Import a book</h1>
          <p className="muted small">From a .txt, .md or .json file. It goes straight to the cloud as a new book.</p>
        </div>
      </div>
      <label
        className={`drop ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          read(e.dataTransfer.files[0]);
        }}
      >
        <input type="file" accept=".txt,.md,.markdown,.json,text/plain,text/markdown,application/json" hidden onChange={(e) => read(takeFile(e))} />
        <strong>{fileName || 'Choose a file or drop it here'}</strong>
        <span className="muted small">
          A first line <code>Title: Book name</code> names the book. Each <code># Chapter name</code> line starts a chapter; <code>## </code> inside a chapter stays a heading.
        </span>
      </label>
      {error ? <p className="error">{error}</p> : null}
      {book ? (
        <section className="card">
          <fieldset disabled={!!busy}>
            <div className="two">
              <Field label="Title (English)">
                <input value={book.title} onChange={(e) => setBook({ ...book, title: e.target.value })} />
              </Field>
              <Field label="Title (Gujarati)">
                <input className="gu" value={book.title_gu ?? ''} onChange={(e) => setBook({ ...book, title_gu: e.target.value })} />
              </Field>
            </div>
            <div className="two">
              <Field label="Author">
                <input value={book.author ?? ''} onChange={(e) => setBook({ ...book, author: e.target.value })} />
              </Field>
              <Field label="Series">
                <input value={book.series ?? ''} onChange={(e) => setBook({ ...book, series: e.target.value })} />
              </Field>
            </div>
          </fieldset>
          <h2 className="mt">{book.chapters.length} {book.chapters.length === 1 ? 'chapter' : 'chapters'} found</h2>
          <ol className="import-list">
            {book.chapters.slice(0, 200).map((c, i) => (
              <li key={i}>
                <span className="gu">{c.title}</span> <span className="muted small">· {c.body.length.toLocaleString()} characters</span>
              </li>
            ))}
          </ol>
          {book.chapters.length > 200 ? <p className="muted small">and {book.chapters.length - 200} more</p> : null}
          <div className="row between actions">
            <span className="muted small">{busy ? `Uploading ${busy.done} of ${busy.total} chapters…` : 'Nothing is uploaded until you press Import.'}</span>
            {canDraft ? (
              <label className="check small">
                <input type="checkbox" checked={asDrafts} onChange={(e) => setAsDrafts(e.target.checked)} />
                <span>Import chapters as drafts (hidden from readers until published)</span>
              </label>
            ) : null}
            <button className="btn primary" onClick={start} disabled={!!busy || !book.title.trim()}>
              {busy ? 'Importing…' : 'Import book'}
            </button>
          </div>
          {busy ? <progress value={busy.done} max={busy.total} /> : null}
        </section>
      ) : null}
    </>
  );
}
