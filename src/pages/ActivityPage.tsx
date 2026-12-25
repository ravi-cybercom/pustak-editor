import { useEffect, useMemo, useRef, useState } from 'react';
import { listActivity, type Activity } from '../api';
import { useCached } from '../cache';
import { keys, loadShelf } from '../loaders';
import { errorText, FieldBox, Select } from '../ui';

/** Lines close together by the same person doing the same thing to the same kind of item, in one book. */
interface Group {
  first: Activity;
  items: Activity[];
}
const GAP_MS = 3 * 60 * 1000;

function group(list: Activity[]): Group[] {
  const out: Group[] = [];
  for (const a of list) {
    const g = out.at(-1);
    const last = g?.items.at(-1);
    if (
      g &&
      last &&
      last.email === a.email &&
      last.action === a.action &&
      last.kind === a.kind &&
      last.book_id === a.book_id &&
      Math.abs(Date.parse(last.at) - Date.parse(a.at)) < GAP_MS
    )
      g.items.push(a);
    else out.push({ first: a, items: [a] });
  }
  return out;
}

const PLURAL: Record<string, string> = { dictionary: 'dictionary entries', 'tag group': 'tag groups', 'chapter tag': 'chapter tags' };
const many = (kind: string, n: number) => (n === 1 ? (kind === 'dictionary' ? 'dictionary entry' : kind) : (PLURAL[kind] ?? `${kind}s`));

function when(iso: string) {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return today ? `today ${time}` : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}

/** Who added, changed, deleted or restored what, from the website or the app. Admins only. */
export function ActivityPage() {
  const shelf = useCached(keys.shelf, loadShelf);
  const books = shelf.data?.books ?? [];
  const bookName = (id: string | null) => {
    const b = id ? books.find((x) => x.id === id) : null;
    return b ? b.title_gu || b.title : null;
  };
  const [email, setEmail] = useState('');
  const [kind, setKind] = useState('');
  const [bookId, setBookId] = useState('');
  const [list, setList] = useState<Activity[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    setList(null);
    setError('');
    listActivity({ email: email || undefined, kind: kind || undefined, bookId: bookId || undefined })
      .then((l) => {
        if (!alive) return;
        if (l === null) setMissing(true);
        else {
          setList(l);
          setMore(l.length === 300);
        }
      })
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [email, kind, bookId]);

  const choice = `${email}|${kind}|${bookId}`;
  const choiceRef = useRef(choice);
  choiceRef.current = choice;
  const loadMore = async () => {
    if (!list?.length) return;
    setLoading(true);
    try {
      const l = (await listActivity({ before: list.at(-1)!.id, email: email || undefined, kind: kind || undefined, bookId: bookId || undefined })) ?? [];
      // another person, kind or book was chosen meanwhile: these lines are not for it
      if (choiceRef.current !== choice) return;
      setList([...list, ...l]);
      setMore(l.length === 300);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  };

  const groups = useMemo(() => group(list ?? []), [list]);
  // everyone seen so far stays in the Person list, also while one person is chosen
  const [people, setPeople] = useState<string[]>([]);
  useEffect(() => {
    if (list) setPeople((old) => [...new Set([...old, ...(list.map((a) => a.email).filter(Boolean) as string[])])].sort());
  }, [list]);

  if (missing)
    return (
      <>
        <div className="page-head">
          <h1>Activity</h1>
        </div>
        <section className="card">
          <p>The activity log starts once the v1.5 server update has been run in Supabase.</p>
          <p className="muted small">From then on, every add, edit, delete and restore of books, chapters, dictionary entries, tags, names and user roles is recorded, from the website and the app.</p>
        </section>
      </>
    );

  const link = (a: Activity) => {
    if (a.action === 'deleted') return null;
    if (a.kind === 'chapter' && a.book_id && a.item_id) return `#/book/${a.book_id}/chapter/${a.item_id}`;
    if (a.kind === 'book' && a.item_id) return `#/book/${a.item_id}`;
    return null;
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <p className="muted small">Who changed what, from the website and the app. Changes close together are grouped.</p>
        </div>
      </div>
      <div className="row gap wrap filters">
        <FieldBox label="Person">
          <Select label="Person" value={email} onChange={setEmail} options={[{ value: '', label: 'Everyone' }, ...people.map((p) => ({ value: p, label: p }))]} />
        </FieldBox>
        <FieldBox label="What">
          <Select
            label="What"
            value={kind}
            onChange={setKind}
            options={[
              { value: '', label: 'Everything' },
              ...['book', 'chapter', 'dictionary', 'tag', 'tag group', 'chapter tag', 'name', 'spelling', 'role'].map((k) => ({ value: k, label: k[0].toUpperCase() + many(k, 2).slice(1) })),
            ]}
          />
        </FieldBox>
        <FieldBox label="Book">
          <Select label="Book" value={bookId} onChange={setBookId} options={[{ value: '', label: 'Every book' }, ...books.map((b) => ({ value: b.id, label: b.title_gu || b.title }))]} />
        </FieldBox>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!list && !error ? <p className="muted">Loading…</p> : null}
      {list && !list.length ? <p className="muted empty">Nothing recorded yet{email || kind || bookId ? ' for this choice' : ''}.</p> : null}
      {groups.length ? (
        <section className="card">
          <ul className="activity">
            {groups.map((g) => {
              const a = g.first;
              const n = g.items.length;
              const book = a.kind !== 'book' ? bookName(a.book_id) : null;
              const href = n === 1 ? link(a) : null;
              return (
                <li key={a.id}>
                  <span className={`dot ${a.action}`} aria-hidden />
                  <span className="grow">
                    <span>
                      <strong>{a.email ?? 'Someone'}</strong> {a.action}{' '}
                      {n === 1 ? (
                        <>
                          {a.kind === 'dictionary' ? 'dictionary entry' : a.kind}{' '}
                          {href ? (
                            <a className="gu" href={href}>
                              {a.label}
                            </a>
                          ) : (
                            <span className="gu">{a.label}</span>
                          )}
                        </>
                      ) : (
                        <>
                          {n} {many(a.kind, n)}
                        </>
                      )}
                      {book ? (
                        <>
                          {' '}
                          in <span className="gu">{book}</span>
                        </>
                      ) : null}
                    </span>
                    {n > 1 ? (
                      <span className="muted small gu">
                        {g.items
                          .slice(0, 4)
                          .map((x) => x.label)
                          .join(', ')}
                        {n > 4 ? '…' : ''}
                      </span>
                    ) : null}
                  </span>
                  <span className="muted small nowrap">{when(a.at)}</span>
                </li>
              );
            })}
          </ul>
          {more ? (
            <button className="btn ghost" onClick={loadMore} disabled={loading}>
              {loading ? 'Loading…' : 'Show older'}
            </button>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
