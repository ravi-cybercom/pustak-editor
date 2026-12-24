import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  canEdit,
  chapterTagIds,
  ConflictError,
  deleteChapter,
  draftsReady,
  restoreChapter,
  saveChapter,
  setChapterTags,
  uploadChapterImage,
  type ChapterInput,
  type Role,
  type Tag,
  type TagCategory,
  parseAliases,
} from '../api';
import { countWords } from '../chapterParser';
import { Preview } from '../Preview';
import { TagPicker } from '../TagPicker';
import { buildGlossaryIndex, modeOfAliases, realAliases, type GlossaryIndex } from '../glossaryMatch';
import { go, setLeaveGuard } from '../router';
import { invalidate, setCached, useCached } from '../cache';
import { keys, loadChapterPage, loadTags, loaders } from '../loaders';
import { confirmDialog, errorText, Field, NumberInput, takeFile, toast } from '../ui';

const HELP = [
  ['## Heading', 'a heading'],
  ['**bold**  *italic*', 'bold and italic'],
  ['> verse line', 'a verse; one > per line'],
  ['[words]^[note]', 'the words open the note'],
  ['word^[note]', 'a numbered note marker'],
  ['---', 'a divider'],
  ['![caption](link)', 'a picture'],
];

export function ChapterPage({ bookId, chapterId, role }: { bookId: string; chapterId: string; role: Role }) {
  const editable = canEdit(role);
  const [form, setForm] = useState<ChapterInput | null>(null);
  const [saved, setSaved] = useState('');
  const [isNew, setIsNew] = useState(false);
  const [bookTitle, setBookTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState<'both' | 'edit' | 'preview'>('both');
  const openedAt = useRef<number | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [glossary, setGlossary] = useState<Map<string, { term: string; body: string }> | undefined>(undefined);
  const [gIndex, setGIndex] = useState<GlossaryIndex | undefined>(undefined);
  const [tagData, setTagData] = useState<{ categories: TagCategory[]; tags: Tag[] } | null>(null);
  // null until the chapter's tags are known: saving before that would take them all off
  const [tagIds, setTagIds] = useState<string[] | null>(null);
  const [tagError, setTagError] = useState(false);
  const [tagAsk, setTagAsk] = useState(0);
  const [savedTags, setSavedTags] = useState('');
  // dictionary entries for the preview, and the tag list: both shared with their own pages
  const glossaryList = useCached(keys.glossary, loaders.glossary);
  useEffect(() => {
    const l = glossaryList.data;
    if (!l) return;
    setGlossary(new Map(l.map((g) => [g.id, { term: g.term, body: g.body }])));
    setGIndex(
      buildGlossaryIndex(
        l.map((g) => {
          const a = parseAliases(g.aliases);
          return { id: g.id, forms: [g.term, ...realAliases(a)], mode: modeOfAliases(a) };
        }),
      ),
    );
  }, [glossaryList.data]);
  const tagList = useCached(keys.tags, loadTags);
  useEffect(() => {
    if (tagList.data) setTagData(tagList.data);
  }, [tagList.data]);
  useEffect(() => {
    let alive = true;
    setTagError(false);
    chapterTagIds(chapterId)
      .then((ids) => {
        if (!alive) return;
        setTagIds(ids);
        setSavedTags([...ids].sort().join(','));
      })
      .catch(() => alive && setTagError(true));
    return () => {
      alive = false;
    };
  }, [chapterId, tagAsk]);

  // the chapter opens with what it had (or what pointing at it loaded), then refreshes
  const page = useCached(keys.chapter(chapterId), () => loadChapterPage(bookId, chapterId));
  const editingRef = useRef(false);
  useEffect(() => {
    if (page.error && !page.data) setError(page.error);
    const d = page.data;
    if (!d) return;
    setError('');
    const { chapter: c, book: b, siblings: all } = d;
    setBookTitle(b?.title_gu || b?.title || 'Book');
    // a newer copy never replaces text being typed; the save's own check catches a clash
    if (editingRef.current) return;
    const f: ChapterInput = c
      ? { id: c.id, book_id: c.book_id, number: c.number, label: c.label, section: c.section, title: c.title, title_gu: c.title_gu, body: c.body, ...(c.published !== undefined ? { published: c.published } : {}) }
      : { id: chapterId, book_id: bookId, number: (all.at(-1)?.number ?? 0) + 1, label: '', section: all.at(-1)?.section ?? '', title: '', title_gu: '', body: '', ...(draftsReady ? { published: 1 } : {}) };
    setIsNew(!c);
    openedAt.current = c?.updated_at ?? null;
    setForm(f);
    setSaved(JSON.stringify(f));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.data, page.error]);

  const tagsDirty = !!tagIds && [...tagIds].sort().join(',') !== savedTags;
  const formDirty = useMemo(() => !!form && JSON.stringify(form) !== saved, [form, saved]);
  const dirty = formDirty || tagsDirty;
  editingRef.current = formDirty;
  useEffect(() => {
    setLeaveGuard(() => dirty);
    return () => setLeaveGuard(null);
  }, [dirty]);

  const formRef = useRef(form);
  formRef.current = form;
  const tagIdsRef = useRef(tagIds);
  tagIdsRef.current = tagIds;
  const savedTagsRef = useRef(savedTags);
  savedTagsRef.current = savedTags;
  const saveRef = useRef<(force?: boolean) => void>(() => {});
  // Ctrl+S / Cmd+S saves
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const body = useDeferredValue(form?.body ?? '');
  const words = useMemo(() => countWords(body), [body]);
  if (error) return <p className="error">{error}</p>;
  if (!form) return <div className="muted">Loading…</div>;
  if (isNew && !editable) return <p className="muted">This chapter was not found.</p>;

  if (page.data?.chapter?.deleted_at) {
    const bookGone = !page.data.book || !!page.data.book.deleted_at;
    const restore = async () => {
      setBusy(true);
      try {
        await restoreChapter(chapterId);
        invalidate(keys.book(bookId), keys.shelf, 'analytics:');
        await page.refresh();
        toast('Chapter restored');
      } catch (e) {
        toast(errorText(e), 'error');
      } finally {
        setBusy(false);
      }
    };
    return (
      <section className="card">
        <h1>This chapter was deleted</h1>
        <p className="muted">
          <span className="gu">{form.title_gu || form.title}</span>
          {bookGone ? ' · its book is in the recycle bin too, so restore the book first.' : ''}
        </p>
        <div className="row gap">
          <a className="btn secondary" href={bookGone ? '#/' : `#/book/${bookId}`}>
            {bookGone ? 'Back to books' : 'Back to the book'}
          </a>
          {editable && !bookGone ? (
            <button className="btn primary" onClick={restore} disabled={busy}>
              Restore chapter
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  const set = (p: Partial<ChapterInput>) => setForm((f) => (f ? { ...f, ...p } : f));

  const save = async (force = false) => {
    const f = formRef.current;
    if (!f || busy || !editable) return;
    if (!f.title.trim() && !f.title_gu?.trim()) return toast('Give the chapter a title first.', 'error');
    const row = { ...f, title: f.title.trim() || f.title_gu?.trim() || '' };
    setBusy(true);
    try {
      if (JSON.stringify(row) !== saved || force) {
        const at = await saveChapter(row, openedAt.current, force);
        openedAt.current = at;
        setCached<Awaited<ReturnType<typeof loadChapterPage>>>(keys.chapter(row.id), (old) => ({
          book: old?.book ?? null,
          siblings: old?.siblings ?? [],
          chapter: { ...row, word_count: countWords(row.body), updated_at: at, deleted_at: null },
        }));
        invalidate(keys.book(bookId), keys.shelf, 'analytics:');
      }
      // what was typed while it was saving stays, and counts as not saved yet
      setForm((now) => (now === f ? row : now));
      setSaved(JSON.stringify(row));
      const tags = tagIdsRef.current;
      if (tags && [...tags].sort().join(',') !== savedTagsRef.current) {
        await setChapterTags(row.id, row.book_id, tags);
        invalidate(keys.tagUsage, 'analytics:');
        setSavedTags([...tags].sort().join(','));
      }
      setIsNew(false);
      toast('Chapter saved');
    } catch (e) {
      if (e instanceof ConflictError) {
        const over = await confirmDialog('Someone else saved this chapter after you opened it', {
          body: 'Save yours over theirs, or cancel, copy your text somewhere safe, and reload the page to see their version.',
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
  saveRef.current = save;

  const remove = async () => {
    if (!(await confirmDialog(`Delete chapter ${form.number}, “${form.title_gu || form.title}”?`, { body: 'Readers stop seeing it after their next update.', ok: 'Delete chapter', danger: true }))) return;
    try {
      await deleteChapter(form.id);
      setCached<Awaited<ReturnType<typeof loadChapterPage>>>(keys.chapter(form.id), (old) => ({
        book: old?.book ?? null,
        siblings: old?.siblings ?? [],
        chapter: old?.chapter ? { ...old.chapter, deleted_at: Date.now() } : null,
      }));
      invalidate(keys.book(bookId), keys.chapter(form.id), keys.shelf, 'analytics:');
      setLeaveGuard(null);
      toast('Chapter deleted');
      go(`/book/${bookId}`);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  /**
   * Changes the text and puts the selection back, keeping the page and the text box where they were:
   * a new value would otherwise send the browser to the end of the box.
   */
  const edit = (next: string, selStart: number, selEnd: number) => {
    const el = area.current;
    if (!el) return;
    const boxTop = el.scrollTop;
    const pageY = window.scrollY;
    set({ body: next });
    const restore = () => {
      el.focus({ preventScroll: true });
      el.setSelectionRange(selStart, selEnd);
      el.scrollTop = boxTop;
      window.scrollTo({ top: pageY });
    };
    // once after the new text is in, and once more after the browser has laid it out
    requestAnimationFrame(() => {
      restore();
      requestAnimationFrame(() => {
        el.scrollTop = boxTop;
        window.scrollTo({ top: pageY });
      });
    });
  };
  /** Wraps the selected text, or puts the markup at the cursor, with the wrapped words still selected. */
  const wrap = (before: string, after = '', placeholder = '') => {
    const el = area.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const picked = value.slice(s, e) || placeholder;
    const a = s + before.length;
    edit(value.slice(0, s) + before + picked + after + value.slice(e), a, a + picked.length);
  };
  /** Puts a mark at the start of each selected line (headings, verses), or takes it off. */
  const linePrefix = (prefix: string) => {
    const el = area.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const from = value.lastIndexOf('\n', s - 1) + 1;
    const to = value.indexOf('\n', e) === -1 ? value.length : value.indexOf('\n', e);
    const lines = value.slice(from, to).split('\n');
    const allHave = lines.every((l) => l.startsWith(prefix));
    const changed = lines.map((l) => (allHave ? l.slice(prefix.length) : prefix + l)).join('\n');
    edit(value.slice(0, from) + changed + value.slice(to), from, from + changed.length);
  };
  /** [selected words]^[ | ] with the cursor inside the note, ready to type it. */
  const addNote = () => {
    const el = area.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const words = value.slice(s, e);
    const before = words ? `[${words}]^[` : '^[';
    edit(value.slice(0, s) + before + ']' + value.slice(e), s + before.length, s + before.length);
  };
  const addPicture = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const link = await uploadChapterImage(file);
      // the text box is not there when the view was switched to Preview meanwhile: then it goes at the end
      if (area.current) wrap(`\n![`, `](${link})\n`, 'caption');
      else setForm((now) => (now ? { ...now, body: `${now.body}\n\n![caption](${link})\n` } : now));
      toast('Picture added');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <nav className="crumbs">
        <a href="#/">Books</a> <span aria-hidden>›</span> <a href={`#/book/${bookId}`}>{bookTitle}</a> <span aria-hidden>›</span>{' '}
        <span>{form.title_gu || form.title || 'New chapter'}</span>
      </nav>
      <section className="card">
        <fieldset disabled={!editable}>
          <div className="chapter-fields">
            <Field label="Number">
              <NumberInput min={1} value={form.number} onChange={(n) => set({ number: n })} />
            </Field>
            <Field label="Title (Gujarati)">
              <input className="gu" value={form.title_gu ?? ''} onChange={(e) => set({ title_gu: e.target.value })} />
            </Field>
            <Field label="Title (English)">
              <input value={form.title} onChange={(e) => set({ title: e.target.value })} />
            </Field>
            <Field label="Label" hint="e.g. Vachanamrut 12">
              <input value={form.label ?? ''} onChange={(e) => set({ label: e.target.value })} />
            </Field>
            <Field label="Section" hint="Chapters with the same section are grouped">
              <input className="gu" value={form.section ?? ''} onChange={(e) => set({ section: e.target.value })} />
            </Field>
          </div>
          {form.published !== undefined ? (
            <label className="check draft-switch">
              <input type="checkbox" checked={form.published === 0} onChange={(e) => set({ published: e.target.checked ? 0 : 1 })} />
              <span>
                Draft
                <span className="field-hint">Readers don't see a draft. Admins and editors still do.</span>
              </span>
            </label>
          ) : null}
        </fieldset>
        {tagError ? (
          <p className="muted small">
            This chapter's tags could not be loaded.{' '}
            <button className="btn ghost sm" onClick={() => setTagAsk((n) => n + 1)}>
              Try again
            </button>
          </p>
        ) : null}
        {tagData && tagIds ? (
          <div className="field">
            <span className="field-label">Tags</span>
            <TagPicker
              categories={tagData.categories}
              tags={tagData.tags}
              selected={tagIds}
              onChange={setTagIds}
              disabled={!editable || busy}
              onCreated={(t) => {
                setTagData((d) => (d ? { ...d, tags: [...d.tags, t].sort((a, b) => a.name.localeCompare(b.name)) } : d));
                invalidate(keys.tags, keys.tagUsage);
              }}
            />
          </div>
        ) : null}
      </section>

      <div className="editor-bar">
        {editable && view === 'preview' ? (
          <span className="muted small">Choose Text or Side by side to change the chapter.</span>
        ) : editable ? (
          <div className="tools" role="toolbar" aria-label="Formatting">
            <button title="Bold" onClick={() => wrap('**', '**', 'bold text')}>
              <b>B</b>
            </button>
            <button title="Italic" onClick={() => wrap('*', '*', 'italic text')}>
              <i>I</i>
            </button>
            <button title="Heading" onClick={() => linePrefix('## ')}>
              H
            </button>
            <button title="Verse lines" onClick={() => linePrefix('> ')}>
              ❝
            </button>
            <button title="Note on the selected words" onClick={addNote}>
              Note
            </button>
            <button title="Divider" onClick={() => wrap('\n---\n')}>
              ―
            </button>
            <label className="toolbtn" title="Add a picture">
              Picture
              <input type="file" accept="image/*" hidden onChange={(e) => addPicture(takeFile(e))} />
            </label>
          </div>
        ) : (
          <span className="muted small">You can read but not change books with this account.</span>
        )}
        <div className="seg" role="tablist" aria-label="Layout">
          {(['edit', 'both', 'preview'] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
              {v === 'both' ? 'Side by side' : v === 'edit' ? 'Text' : 'Preview'}
            </button>
          ))}
        </div>
      </div>

      <div className={`editor ${view}`}>
        {view !== 'preview' ? (
          <textarea
            ref={area}
            className="body-input gu"
            value={form.body}
            readOnly={!editable}
            spellCheck={false}
            onChange={(e) => set({ body: e.target.value })}
            aria-label="Chapter text"
            placeholder="Type or paste the chapter here."
          />
        ) : null}
        {view !== 'edit' ? <Preview body={body} glossary={glossary} index={gIndex} /> : null}
      </div>

      <details className="help">
        <summary>How to write chapter text</summary>
        <dl>
          {HELP.map(([code, what]) => (
            <div key={code}>
              <dt>
                <code>{code}</code>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </details>

      <div className="save-bar">
        <span className="muted small">
          {words} words{dirty ? ' · not saved' : isNew ? '' : ' · saved'}
          <span className="hide-sm"> · Ctrl+S saves</span>
        </span>
        <div className="row gap">
          {editable && !isNew ? (
            <button className="btn danger" onClick={remove} disabled={busy}>
              Delete
            </button>
          ) : null}
          {editable ? (
            <button className="btn primary" onClick={() => save()} disabled={busy || !dirty}>
              {busy ? 'Saving…' : isNew ? 'Create chapter' : 'Save chapter'}
            </button>
          ) : null}
        </div>
      </div>
    </>
  );
}
