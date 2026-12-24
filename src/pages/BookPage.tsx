import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  canEdit,
  ConflictError,
  deleteBook,
  draftsReady,
  listChapterBodies,
  newId,
  setChaptersPublished,
  renumber,
  saveBook,
  setChaptersSection,
  uploadCover,
  type Book,
  type BookInput,
  type ChapterHead,
  type Publisher,
  type Role,
} from '../api';
import { go, setLeaveGuard } from '../router';
import { invalidate, setCached, useCached } from '../cache';
import { ahead, keys, loadBookPage, preload } from '../loaders';
import { confirmDialog, COVER_COLORS, Cover, errorText, Field, FieldBox, NumberInput, Select, takeFile, toast } from '../ui';
import { checkBook, download, exportBook, type ExportFormat, type Finding } from '../bookTools';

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
  // choosing many chapters to put them in one section, as in the app
  const [selecting, setSelecting] = useState(false);
  // the health check's findings (null = not run), and which tool dialog is open
  const [tool, setTool] = useState<'check' | 'export' | null>(null);
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [toolBusy, setToolBusy] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [hideAssigned, setHideAssigned] = useState(false);
  const [lastPick, setLastPick] = useState<string | null>(null);
  const [sectionAsk, setSectionAsk] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  // many chapters are being changed at once
  const [many, setMany] = useState(false);
  const movingRef = useRef(false);
  movingRef.current = moving;

  // the page opens with what it had last time (or what pointing at the book loaded), then refreshes
  const page = useCached(keys.book(bookId), () => loadBookPage(bookId));
  const formRef = useRef(form);
  formRef.current = form;
  const savedRef = useRef(saved);
  savedRef.current = saved;
  useEffect(() => {
    if (page.error && !page.data) setError(page.error);
    const d = page.data;
    if (!d) return;
    setError('');
    const editing = !!formRef.current && JSON.stringify(formRef.current) !== savedRef.current;
    // a newer copy never replaces what is being typed; the save's own check catches a clash
    if (!editing) {
      const f = d.book ? toInput(d.book) : blank(bookId);
      setIsNew(!d.book);
      openedAt.current = d.book?.updated_at ?? null;
      setForm(f);
      setSaved(JSON.stringify(f));
    }
    if (!movingRef.current) setChapters(d.chapters);
    setPublishers(d.publishers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.data, page.error]);
  /** Keeps the remembered copy in step with a change made here, and the Books list with it. */
  const remember = (p: { book?: Book | null; chapters?: ChapterHead[] }) => {
    setCached<Awaited<ReturnType<typeof loadBookPage>>>(keys.book(bookId), (old) => ({
      book: p.book !== undefined ? p.book : (old?.book ?? null),
      chapters: p.chapters ?? old?.chapters ?? [],
      publishers: old?.publishers ?? publishers,
    }));
    invalidate(keys.shelf, keys.analytics(true), keys.analytics(false));
  };

  const dirty = !!form && JSON.stringify(form) !== saved;
  useEffect(() => {
    setLeaveGuard(() => dirty);
    return () => setLeaveGuard(null);
  }, [dirty]);

  const f = filter.trim().toLowerCase();
  const shownChapters = useMemo(
    () => (chapters ?? []).filter((c) => (!f || [c.title, c.title_gu, c.label, c.section].some((s) => s?.toLowerCase().includes(f))) && !(selecting && hideAssigned && c.section)),
    [chapters, f, selecting, hideAssigned],
  );
  // the same two functions for the life of the page, so the chapter list is drawn again only when it changes
  const act = useRef<{ pick: (c: ChapterHead, shift: boolean) => void; move: (i: number, to: number) => void }>({ pick: () => {}, move: () => {} });
  const onPick = useCallback((c: ChapterHead, shift: boolean) => act.current.pick(c, shift), []);
  const onMove = useCallback((i: number, to: number) => act.current.move(i, to), []);
  useEffect(() => {
    if (!tool || toolBusy) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setTool(null);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [tool, toolBusy]);

  if (error) return <p className="error">{error}</p>;
  if (!form || !chapters) return <div className="muted">Loading…</div>;
  if (isNew && !editable) return <p className="muted">This book was not found.</p>;

  // a book in the recycle bin comes back only through Restore, which brings its chapters back with it
  if (page.data?.book?.deleted_at)
    return (
      <section className="card">
        <h1>This book is in the recycle bin</h1>
        <p className="muted">{role === 'admin' ? 'Restore it there to see or change it.' : 'An admin can restore it.'}</p>
        <a className="btn primary" href={role === 'admin' ? '#/bin' : '#/'}>
          {role === 'admin' ? 'Open the recycle bin' : 'Back to books'}
        </a>
      </section>
    );

  const set = (p: Partial<BookInput>) => setForm((f) => (f ? { ...f, ...p } : f));

  const save = async (force = false) => {
    if (!form.title.trim()) return toast('Give the book a title first.', 'error');
    setBusy(true);
    try {
      const at = await saveBook(form, openedAt.current, force);
      openedAt.current = at;
      setSaved(JSON.stringify(form));
      setIsNew(false);
      remember({ book: { ...form, language: form.language ?? 'gu', source: 'admin', updated_at: at, deleted_at: null } as Book });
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
      invalidate(keys.shelf, keys.bin, keys.book(form.id), 'chapter:', 'analytics:');
      setSaved(JSON.stringify(form));
      setLeaveGuard(null);
      toast('Book moved to the recycle bin');
      go('/');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const move = async (i: number, to: number) => {
    if (moving || to < 0 || to >= chapters.length) return;
    setMoving(true);
    const next = [...chapters];
    const [c] = next.splice(i, 1);
    next.splice(to, 0, c);
    const before = chapters;
    setChapters(next.map((x, k) => ({ ...x, number: k + 1 })));
    try {
      await renumber(next);
      // the moved chapters were saved again: an editor page kept from before would report a clash
      invalidate('chapter:');
      remember({ chapters: next.map((x, k) => ({ ...x, number: k + 1 })) });
    } catch (e) {
      setChapters(before);
      toast(errorText(e), 'error');
      // some numbers may have been saved before it failed: show what the cloud has
      movingRef.current = false;
      invalidate('chapter:');
      page.refresh();
    } finally {
      setMoving(false);
    }
  };

  const allShownPicked = shownChapters.length > 0 && shownChapters.every((c) => picked.has(c.id));
  const sectionNames = Array.from(new Set(chapters.map((c) => c.section).filter(Boolean))) as string[];
  /** A click ticks one chapter; Shift+click ticks every chapter between it and the last one clicked. */
  const pick = (c: ChapterHead, shift: boolean) => {
    const at = shownChapters.indexOf(c);
    const last = shownChapters.findIndex((x) => x.id === lastPick);
    setPicked((old) => {
      const next = new Set(old);
      const on = !old.has(c.id);
      if (shift && last >= 0) {
        const [a, b] = [Math.min(last, at), Math.max(last, at)];
        shownChapters.slice(a, b + 1).forEach((x) => (on ? next.add(x.id) : next.delete(x.id)));
      } else if (on) next.add(c.id);
      else next.delete(c.id);
      return next;
    });
    setLastPick(c.id);
  };
  act.current = { pick, move };
  const some = (n: number) => `${n} ${n === 1 ? 'chapter' : 'chapters'}`;
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
    setLastPick(null);
  };
  const applySection = async (name: string) => {
    const value = name.trim() || null;
    const count = chapters.filter((c) => picked.has(c.id)).length;
    // only those that change are saved, so phones don't fetch the others again
    const ids = chapters.filter((c) => picked.has(c.id) && (c.section || null) !== value).map((c) => c.id);
    setMany(true);
    try {
      await setChaptersSection(ids, name);
      ids.forEach((id) => invalidate(keys.chapter(id)));
      const updated = chapters.map((c) => (picked.has(c.id) ? { ...c, section: value } : c));
      setChapters(updated);
      remember({ chapters: updated });
      toast(value ? `${some(count)} now in “${value}”` : `${some(count)} taken out of their section`);
      setSectionAsk(null);
      stopSelecting();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setMany(false);
    }
  };
  const applyPublished = async (published: boolean) => {
    const count = chapters.filter((c) => picked.has(c.id)).length;
    const ids = chapters.filter((c) => picked.has(c.id) && (c.published === 0) === published).map((c) => c.id);
    setMany(true);
    try {
      await setChaptersPublished(ids, published);
      const updated = chapters.map((c) => (picked.has(c.id) ? { ...c, published: published ? 1 : 0 } : c));
      setChapters(updated);
      remember({ chapters: updated });
      ids.forEach((id) => invalidate(keys.chapter(id)));
      toast(published ? `${some(count)} published for readers` : `${some(count)} kept as ${count === 1 ? 'a draft' : 'drafts'}, hidden from readers`);
      stopSelecting();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setMany(false);
    }
  };
  const runCheck = async () => {
    setTool('check');
    setFindings(null);
    setToolBusy(true);
    try {
      setFindings(checkBook(form as unknown as Book, await listChapterBodies(bookId)));
    } catch (e) {
      toast(errorText(e), 'error');
      setTool(null);
    } finally {
      setToolBusy(false);
    }
  };
  const runExport = async (format: ExportFormat) => {
    setToolBusy(true);
    try {
      const f = exportBook(form as unknown as Book, await listChapterBodies(bookId), format);
      download(f.name, f.type, f.text);
      toast(`Downloading ${f.name}`);
      setTool(null);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setToolBusy(false);
    }
  };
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
                    <input type="file" accept="image/*" hidden onChange={(e) => onCover(takeFile(e))} />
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
                  <NumberInput value={form.sort_order} onChange={(n) => set({ sort_order: n })} />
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
              <span className="row gap-sm">
                {!isNew ? (
                  <>
                    <button className="btn ghost" onClick={runCheck} disabled={busy}>
                      Check book
                    </button>
                    <button className="btn ghost" onClick={() => setTool('export')} disabled={busy}>
                      Export
                    </button>
                  </>
                ) : null}
                <button className="btn primary" onClick={() => save()} disabled={busy || !dirty}>
                  {busy ? 'Saving…' : isNew ? 'Create book' : 'Save book'}
                </button>
              </span>
            </div>
          ) : !isNew ? (
            <div className="row end actions">
              <button className="btn ghost" onClick={() => setTool('export')}>
                Export
              </button>
            </div>
          ) : null}
        </section>

        <section className="card">
          <div className="row between">
            <h2>Chapters · {chapters.length}</h2>
            {editable ? (
              <span className="row gap-sm">
                {chapters.length ? (
                  <button className={`btn ${selecting ? 'secondary' : 'ghost'} sm`} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
                    {selecting ? 'Done' : 'Select'}
                  </button>
                ) : null}
                {!selecting ? (
                  <button className="btn primary sm" onClick={addChapter}>
                    + Add chapter
                  </button>
                ) : null}
              </span>
            ) : null}
          </div>
          {selecting ? (
            <div className="select-bar">
              <p className="small">Tick the chapters, then choose what to do. Shift+click ticks a run of chapters.</p>
              <label className="check small">
                <input type="checkbox" checked={hideAssigned} onChange={(e) => setHideAssigned(e.target.checked)} />
                <span>Hide chapters that already have a section ({chapters.filter((c) => !!c.section).length})</span>
              </label>
              <div className="row between">
                <label className="check small">
                  <input
                    type="checkbox"
                    checked={allShownPicked}
                    onChange={() => setPicked(allShownPicked ? new Set([...picked].filter((id) => !shownChapters.some((c) => c.id === id))) : new Set([...picked, ...shownChapters.map((c) => c.id)]))}
                  />
                  <span>
                    {allShownPicked ? 'Clear all' : 'Select all'} · <strong>{picked.size}</strong> selected
                  </span>
                </label>
                <span className="row gap-sm wrap">
                  {draftsReady ? (
                    <>
                      <button className="btn ghost sm" disabled={!picked.size || many} onClick={() => applyPublished(false)}>
                        Make draft
                      </button>
                      <button className="btn ghost sm" disabled={!picked.size || many} onClick={() => applyPublished(true)}>
                        Publish
                      </button>
                    </>
                  ) : null}
                  <button
                    className="btn primary sm"
                    disabled={!picked.size || many}
                    onClick={() => setSectionAsk(chapters.find((c) => picked.has(c.id))?.section ?? '')}
                  >
                    Set section
                  </button>
                </span>
              </div>
            </div>
          ) : null}
          {chapters.length > 8 ? (
            <input className="search sm" type="search" placeholder="Find a chapter" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a chapter" />
          ) : null}
          {!chapters.length ? <p className="muted empty">{isNew ? 'Save the book, then add its chapters.' : 'No chapters yet.'}</p> : null}
          <ChapterRows
            shown={shownChapters}
            chapters={chapters}
            bookId={bookId}
            picked={selecting ? picked : null}
            filtered={!!f}
            movable={editable && !f && !selecting}
            moving={moving}
            onPick={onPick}
            onMove={onMove}
          />
        </section>
      </div>
      {tool ? (
        <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && !toolBusy && setTool(null)}>
          <div className="dialog wide" role="dialog" aria-modal="true" aria-label={tool === 'check' ? 'Book check' : 'Export'}>
            {tool === 'export' ? (
              <>
                <h2>Export this book</h2>
                <p className="muted small">Downloads every chapter to this computer. Markdown and the full backup can be imported again.</p>
                <div className="choice-list">
                  <button className="choice" disabled={toolBusy} onClick={() => runExport('md')}>
                    <strong>Markdown (.md)</strong>
                    <span className="muted small">Chapters with their notes and formatting, in the format the Import page reads</span>
                  </button>
                  <button className="choice" disabled={toolBusy} onClick={() => runExport('txt')}>
                    <strong>Plain text (.txt)</strong>
                    <span className="muted small">The words as readers see them, with each chapter's notes listed under it</span>
                  </button>
                  <button className="choice" disabled={toolBusy} onClick={() => runExport('json')}>
                    <strong>Full backup (.json)</strong>
                    <span className="muted small">Also keeps sections, chapter labels and which chapters are drafts</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2>Book check</h2>
                {toolBusy || !findings ? (
                  <p className="muted">Reading every chapter…</p>
                ) : !findings.length ? (
                  <p>Everything looks right: no empty chapters, broken notes or numbering problems.</p>
                ) : (
                  <>
                    <p className="muted small">
                      {findings.filter((f) => f.severity === 'problem').length} to fix, {findings.filter((f) => f.severity === 'warning').length} to look at. Click a line to open its chapter.
                    </p>
                    <ul className="findings">
                      {[...findings].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'problem' ? -1 : 1)).map((f, i) => (
                        <li key={i} className={f.severity}>
                          <span className={`badge ${f.severity === 'problem' ? 'danger' : 'warn'}`}>{f.severity === 'problem' ? 'Fix' : 'Look'}</span>
                          {f.chapterId ? (
                            <a className="gu" href={`#/book/${bookId}/chapter/${f.chapterId}`} onClick={() => setTool(null)}>
                              {f.text}
                            </a>
                          ) : (
                            <span className="gu">{f.text}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
            <div className="dialog-actions">
              {tool === 'check' && findings ? (
                <button className="btn ghost" onClick={runCheck} disabled={toolBusy}>
                  Check again
                </button>
              ) : null}
              <button className="btn secondary" onClick={() => setTool(null)} disabled={toolBusy}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {sectionAsk !== null ? (
        <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && setSectionAsk(null)}>
          <form
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Section"
            onKeyDown={(e) => e.key === 'Escape' && setSectionAsk(null)}
            onSubmit={(e) => {
              e.preventDefault();
              applySection(sectionAsk);
            }}
          >
            <h2>Section for {some(picked.size)}</h2>
            <p className="muted small">Leave it empty to take them out of their section.</p>
            <input autoFocus value={sectionAsk} onChange={(e) => setSectionAsk(e.target.value)} placeholder="Section name" aria-label="Section name" />
            {sectionNames.length ? (
              <div className="chips tight">
                {sectionNames.map((n) => (
                  <button key={n} type="button" className={`chip pick ${sectionAsk === n ? 'on' : ''}`} onClick={() => setSectionAsk(n)}>
                    {n}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="dialog-actions">
              <button type="button" className="btn ghost" onClick={() => setSectionAsk(null)}>
                Cancel
              </button>
              <button className="btn primary" disabled={many}>{sectionAsk.trim() ? 'Apply section' : 'Remove section'}</button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}

function toInput(b: Book): BookInput {
  const { updated_at: _u, deleted_at: _d, source: _s, ...rest } = b;
  return rest;
}

/** The chapter list, apart from the form beside it, so typing in the form never draws a long list again. */
const ChapterRows = memo(function ChapterRows({
  shown,
  chapters,
  bookId,
  picked,
  filtered,
  movable,
  moving,
  onPick,
  onMove,
}: {
  shown: ChapterHead[];
  chapters: ChapterHead[];
  bookId: string;
  /** the ticked chapters, or null when not choosing */
  picked: Set<string> | null;
  filtered: boolean;
  movable: boolean;
  moving: boolean;
  onPick: (c: ChapterHead, shift: boolean) => void;
  onMove: (from: number, to: number) => void;
}) {
  const places = useMemo(() => new Map(chapters.map((c, i) => [c.id, i])), [chapters]);
  return (
    <ol className="chapter-list">
      {shown.map((c) => {
        const i = places.get(c.id) ?? 0;
        const showSection = !filtered && c.section && c.section !== chapters[i - 1]?.section;
        const on = !!picked?.has(c.id);
        return (
          <li key={c.id}>
            {showSection ? <div className="section-name">{c.section}</div> : null}
            <div className={`chapter-row ${on ? 'picked' : ''}`}>
              {picked ? (
                <div
                  className="chapter-link pickable"
                  tabIndex={0}
                  role="checkbox"
                  aria-checked={on}
                  onClick={(e) => onPick(c, e.shiftKey)}
                  onKeyDown={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                      e.preventDefault();
                      onPick(c, e.shiftKey);
                    }
                  }}
                >
                  <span className={`tick ${on ? 'on' : ''}`} aria-hidden>
                    {on ? '✓' : ''}
                  </span>
                  <span className="num">{c.number}</span>
                  <span className="grow">
                    <span className="gu">{c.title_gu || c.title}</span>
                    <span className="muted small">
                      {c.section ? `Section: ${c.section}` : 'No section'}
                      {c.published === 0 ? ' · Draft' : ''}
                    </span>
                  </span>
                </div>
              ) : (
                <a className="chapter-link" href={`#/book/${bookId}/chapter/${c.id}`} {...ahead(() => preload.chapter(bookId, c.id))}>
                  <span className="num">{c.number}</span>
                  <span className="grow">
                    <span className="gu">{c.title_gu || c.title}</span>
                    <span className="muted small">
                      {c.label ? `${c.label} · ` : ''}
                      {c.word_count} words
                    </span>
                  </span>
                  {c.published === 0 ? <span className="badge draft">Draft</span> : null}
                </a>
              )}
              {movable ? (
                <span className="move">
                  <button className="icon" aria-label={`Move ${c.title} up`} disabled={i === 0 || moving} onClick={() => onMove(i, i - 1)}>
                    ↑
                  </button>
                  <button className="icon" aria-label={`Move ${c.title} down`} disabled={i === chapters.length - 1 || moving} onClick={() => onMove(i, i + 1)}>
                    ↓
                  </button>
                </span>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
});
