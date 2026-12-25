import { useMemo, useState } from 'react';
import { canEdit, listBooks, newId, restoreBook, type Book, type Role } from '../api';
import { invalidate, useCached } from '../cache';
import { ahead, keys, loadShelf, preload, type Shelf } from '../loaders';
import { go } from '../router';
import { Cover, errorText, toast } from '../ui';

export function Books({ role, bin }: { role: Role; bin: boolean }) {
  const shelf = useCached<Shelf>(bin ? null : keys.shelf, loadShelf);
  const binList = useCached<Book[]>(bin ? keys.bin : null, () => listBooks(true));
  const books = bin ? binList.data ?? null : shelf.data?.books ?? null;
  const counts = useMemo(() => new Map(shelf.data?.counts ?? []), [shelf.data]);
  const error = bin ? binList.error : shelf.error;
  const [q, setQ] = useState('');

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!books || !t) return books ?? [];
    return books.filter((b) => [b.title, b.title_gu, b.author, b.series].some((s) => s?.toLowerCase().includes(t)));
  }, [books, q]);

  const restore = async (b: Book) => {
    try {
      const r = await restoreBook(b.id);
      toast(r === 'restored' ? `${b.title} is back` : `${b.title} was not in the recycle bin`);
      invalidate(keys.shelf, keys.book(b.id), 'chapter:', 'analytics:');
      binList.refresh();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{bin ? 'Recycle bin' : 'Books'}</h1>
          <p className="muted small">
            {books ? `${books.length} ${books.length === 1 ? 'book' : 'books'}` : ' '}
            {bin ? ' · deleted books, with their chapters' : ''}
          </p>
        </div>
        <div className="row gap">
          {role === 'admin' ? (
            <a className="btn ghost" href={bin ? '#/' : '#/bin'}>
              {bin ? 'Back to books' : 'Recycle bin'}
            </a>
          ) : null}
          {!bin && canEdit(role) ? (
            <button className="btn primary" onClick={() => go(`/book/${newId()}`)} title="Add a book">
              + New book
            </button>
          ) : null}
        </div>
      </div>
      <input className="search" type="search" placeholder="Search by title, author or series" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search books" />
      {error ? <p className="error">{error}</p> : null}
      {!books && !error ? <div className="grid">{Array.from({ length: 8 }, (_, i) => <div key={i} className="book-tile skeleton" />)}</div> : null}
      {books && !shown.length ? <p className="muted empty">{q ? 'No book matches that search.' : bin ? 'The recycle bin is empty.' : 'No books yet.'}</p> : null}
      <div className="grid">
        {shown.map((b) =>
          bin ? (
            <div key={b.id} className="book-tile">
              <Cover title={b.title_gu || b.title} uri={b.cover_uri} color={b.cover_color} />
              <div className="tile-text">
                <strong>{b.title_gu || b.title}</strong>
                <span className="muted small">Deleted {new Date(b.deleted_at!).toLocaleDateString()}</span>
                <button className="btn secondary sm" onClick={() => restore(b)}>
                  Restore
                </button>
              </div>
            </div>
          ) : (
            <a key={b.id} className="book-tile link" href={`#/book/${b.id}`} {...ahead(() => preload.book(b.id))}>
              <Cover title={b.title_gu || b.title} uri={b.cover_uri} color={b.cover_color} />
              <div className="tile-text">
                <strong>{b.title_gu || b.title}</strong>
                {b.title_gu && b.title !== b.title_gu ? <span className="muted small">{b.title}</span> : null}
                <span className="muted small">
                  {counts.get(b.id) ?? 0} {counts.get(b.id) === 1 ? 'chapter' : 'chapters'}
                  {b.series ? ` · ${b.series}` : ''}
                </span>
                {!b.published ? <span className="badge">Hidden from readers</span> : null}
              </div>
            </a>
          ),
        )}
      </div>
    </>
  );
}
