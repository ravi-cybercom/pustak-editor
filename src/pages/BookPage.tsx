import { useEffect, useRef, useState } from 'react';
import {
  canEdit,
  ConflictError,
  deleteBook,
  getBook,
  listChapters,
  listPublishers,
  newId,
  renumber,
  saveBook,
  uploadCover,
  type Book,
  type BookInput,
  type ChapterHead,
  type Publisher,
  type Role,
} from '../api';
import { go, setLeaveGuard } from '../router';
import { confirmDialog, COVER_COLORS, Cover, errorText, Field, FieldBox, Select, toast } from '../ui';

const blank = (id: string): BookInput => ({
  id,
  publisher_id: null,
  title: '',
  title_gu: '',
  author: '',
  series: '',
  description: '',
  cover_uri: null,
  cover_color: COVER_COLORS[0],
  sort_order: 0,
  published: 1,
});

export function BookPage({ bookId, role }: { bookId: string; role: Role }) {
  const editable = canEdit(role);
  const [form, setForm] = useState<BookInput | null>(null);
  const [saved, setSaved] = useState<string>('');
  const [isNew, setIsNew] = useState(false);
  const openedAt = useRef<number | null>(null);
  const [chapters, setChapters] = useState<ChapterHead[] | null>(null);
  const [publishers, setPublishers] = useState<Publisher[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let alive = true;
    Promise.all([getBook(bookId), listChapters(bookId), listPublishers()])
      .then(([b, ch, pubs]) => {
        if (!alive) return;
        const f = b ? toInput(b) : blank(bookId);
        setIsNew(!b);
        openedAt.current = b?.updated_at ?? null;
        setForm(f);
        setSaved(JSON.stringify(f));
        setChapters(ch);
        setPublishers(pubs);
      })
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [bookId]);

  const dirty = !!form && JSON.stringify(form) !== saved;
  useEffect(() => {
    setLeaveGuard(() => dirty);
    return () => setLeaveGuard(null);
  }, [dirty]);

  if (error) return <p className="error">{error}</p>;
  if (!form || !chapters) return <div className="muted">Loading…</div>;
  if (isNew && !editable) return <p className="muted">This book was not found.</p>;

  const set = (p: Partial<BookInput>) => setForm((f) => (f ? { ...f, ...p } : f));

  const save = async (force = false) => {
    if (!form.title.trim()) return toast('Give the book a title first.', 'error');
    setBusy(true);
    try {
      openedAt.current = await saveBook(form, openedAt.current, force);
      setSaved(JSON.stringify(form));
      setIsNew(false);
      toast('Book saved');
    } catch (e) {
      if (e instanceof ConflictError) {
        const over = await confirmDialog('Someone else saved this book after you opened it', {
          body: 'Save yours over theirs, or cancel and reload the page to see their version.',
          ok: 'Save mine over theirs',
          danger: true,
        });
        if (over) {
          setBusy(false);
          return save(true);
        }
      } else toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const onCover = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      set({ cover_uri: await uploadCover(form.id, file) });
      toast('Cover uploaded. Save the book to keep it.');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (
      !(await confirmDialog(`Delete “${form.title_gu || form.title}” and its ${chapters.length} chapters?`, {
        body: 'It goes to the recycle bin, where an admin can restore it.',
        ok: 'Delete book',
        danger: true,
      }))
    )
      return;
    try {
      await deleteBook(form.id);
      setSaved(JSON.stringify(form));
      setLeaveGuard(null);
      toast('Book moved to the recycle bin');
      go('/');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const move = async (i: number, to: number) => {
    if (to < 0 || to >= chapters.length) return;
    const next = [...chapters];
    const [c] = next.splice(i, 1);
    next.splice(to, 0, c);
    const before = chapters;
    setChapters(next.map((x, k) => ({ ...x, number: k + 1 })));
    try {
      await renumber(next);
    } catch (e) {
      setChapters(before);
      toast(errorText(e), 'error');
    }
  };

  const f = filter.trim().toLowerCase();
  const shownChapters = f ? chapters.filter((c) => [c.title, c.title_gu, c.label, c.section].some((s) => s?.toLowerCase().includes(f))) : chapters;
  const addChapter = () => {
    if (isNew) return toast('Save the book first, then add chapters.', 'error');
    go(`/book/${bookId}/chapter/${newId()}`);
  };

  return (
    <>
      <nav className="crumbs">
        <a href="#/">Books</a> <span aria-hidden>›</span> <span>{form.title_gu || form.title || 'New book'}</span>
      </nav>
      <div className="book-layout">
        <section className="card">
          <div className="row between">
            <h2>{isNew ? 'New book' : 'Book details'}</h2>
            {dirty ? <span className="badge warn">Not saved</span> : null}
          </div>
          <div className="row gap top">
            <div className="cover-edit">
              <Cover title={form.title_gu || form.title || 'Book'} uri={form.cover_uri} color={form.cover_color} />
              {editable ? (
                <>
                  <label className="btn secondary sm">
                    Upload cover
                    <input type="file" accept="image/*" hidden onChange={(e) => onCover(e.target.files?.[0])} />
                  </label>
                  {form.cover_uri ? (
                    <button className="btn ghost sm" onClick={() => set({ cover_uri: null })}>
                      Remove cover
                    </button>
                  ) : null}
                </>
              ) : null}
            </div>
            <fieldset disabled={!editable || busy} className="grow">
              <Field label="Title (Gujarati)">
                <input className="gu" value={form.title_gu ?? ''} onChange={(e) => set({ title_gu: e.target.value })} />
              </Field>
              <Field label="Title (English)">
                <input value={form.title} required onChange={(e) => set({ title: e.target.value })} />
              </Field>
              <div className="two">
                <Field label="Author">
                  <input value={form.author ?? ''} onChange={(e) => set({ author: e.target.value })} />
                </Field>
                <Field label="Series">
                  <input value={form.series ?? ''} onChange={(e) => set({ series: e.target.value })} />
                </Field>
              </div>
              <FieldBox label="Publisher">
                <Select
                  label="Publisher"
                  value={form.publisher_id ?? ''}
                  disabled={!editable || busy}
                  onChange={(v) => set({ publisher_id: v || null })}
                  options={[{ value: '', label: 'None' }, ...publishers.map((p) => ({ value: p.id, label: p.name_gu || p.name, hint: p.name_gu ? p.name : undefined }))]}
                />
              </FieldBox>
              <Field label="Description">
                <textarea className="gu" rows={3} value={form.description ?? ''} onChange={(e) => set({ description: e.target.value })} />
              </Field>
              <div className="field">
                <span className="field-label">Cover colour</span>
                <div className="swatches" role="radiogroup" aria-label="Cover colour">
                  {COVER_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={form.cover_color === c}
                      aria-label={c}
                      className={`swatch ${form.cover_color === c ? 'on' : ''}`}
                      style={{ background: c }}
                      onClick={() => set({ cover_color: c })}
                    />
                  ))}
                </div>
              </div>
              <div className="two">
                <Field label="Order on the shelf" hint="Lower numbers come first">
                  <input type="number" value={form.sort_order} onChange={(e) => set({ sort_order: Number(e.target.value) || 0 })} />
                </Field>
                <label className="check">
                  <input type="checkbox" checked={!!form.published} onChange={(e) => set({ published: e.target.checked ? 1 : 0 })} />
                  <span>
                    Readers can see this book
                    <span className="field-hint">Turn off to keep it for admins and editors only</span>
                  </span>
                </label>
              </div>
            </fieldset>
          </div>
          {editable ? (
            <div className="row between actions">
              {role === 'admin' && !isNew ? (
                <button className="btn danger" onClick={remove} disabled={busy}>
                  Delete book
                </button>
              ) : (
                <span />
              )}
              <button className="btn primary" onClick={() => save()} disabled={busy || !dirty}>
                {busy ? 'Saving…' : isNew ? 'Create book' : 'Save book'}
              </button>
            </div>
          ) : null}
        </section>

        <section className="card">
          <div className="row between">
            <h2>Chapters · {chapters.length}</h2>
            {editable ? (
              <button className="btn primary sm" onClick={addChapter}>
                + Add chapter
              </button>
            ) : null}
          </div>
          {chapters.length > 8 ? (
            <input className="search sm" type="search" placeholder="Find a chapter" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a chapter" />
          ) : null}
          {!chapters.length ? <p className="muted empty">{isNew ? 'Save the book, then add its chapters.' : 'No chapters yet.'}</p> : null}
          <ol className="chapter-list">
            {shownChapters.map((c) => {
              const i = chapters.indexOf(c);
              const showSection = !f && c.section && c.section !== chapters[i - 1]?.section;
              return (
                <li key={c.id}>
                  {showSection ? <div className="section-name">{c.section}</div> : null}
                  <div className="chapter-row">
                    <a className="chapter-link" href={`#/book/${bookId}/chapter/${c.id}`}>
                      <span className="num">{c.number}</span>
                      <span className="grow">
                        <span className="gu">{c.title_gu || c.title}</span>
                        <span className="muted small">
                          {c.label ? `${c.label} · ` : ''}
                          {c.word_count} words
                        </span>
                      </span>
                    </a>
                    {editable && !f ? (
                      <span className="move">
                        <button className="icon" aria-label={`Move ${c.title} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                          ↑
                        </button>
                        <button className="icon" aria-label={`Move ${c.title} down`} disabled={i === chapters.length - 1} onClick={() => move(i, i + 1)}>
                          ↓
                        </button>
                      </span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    </>
  );
}

function toInput(b: Book): BookInput {
  const { updated_at: _u, deleted_at: _d, source: _s, ...rest } = b;
  return rest;
}
