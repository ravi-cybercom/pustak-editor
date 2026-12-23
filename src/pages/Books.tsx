import { useEffect, useMemo, useState } from 'react';
import { cachedShelf, canEdit, chapterCounts, listBooks, newId, rememberShelf, restoreBook, type Book, type Role } from '../api';
import { go } from '../router';
import { Cover, errorText, toast } from '../ui';

export function Books({ role, bin }: { role: Role; bin: boolean }) {
  const cache = bin ? null : cachedShelf();
  const [books, setBooks] = useState<Book[] | null>(cache?.books ?? null);
  const [counts, setCounts] = useState<Map<string, number>>(cache?.counts ?? new Map());
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    if (bin) setBooks(null);
    // the books show as soon as they arrive; chapter counts fill in right after
    listBooks(bin)
      .then(async (b) => {
        if (!alive) return;
        setBooks(b);
        if (bin) return;
        const c = await chapterCounts(b.map((x) => x.id));
        if (!alive) return;
        setCounts(c);
        rememberShelf(b, c);
      })
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [bin, reload]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!books || !t) return books ?? [];
    return books.filter((b) => [b.title, b.title_gu, b.author, b.series].some((s) => s?.toLowerCase().includes(t)));
  }, [books, q]);

  const restore = async (b: Book) => {
    try {
      const r = await restoreBook(b.id);
      toast(r === 'restored' ? `${b.title} is back` : `${b.title} was not in the recycle bin`);
      setReload((n) => n + 1);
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
            <a key={b.id} className="book-tile link" href={`#/book/${b.id}`}>
              <Cover title={b.title_gu || b.title} uri={b.cover_uri} color={b.cover_color} />
              <div className="tile-text">
                <strong>{b.title_gu || b.title}</strong>
                {b.title_gu && b.title !== b.title_gu ? <span className="muted small">{b.title}</span> : null}
                <span className="muted small">
                  {counts.has(b.id) ? `${counts.get(b.id)} chapters` : 'Counting chapters…'}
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
