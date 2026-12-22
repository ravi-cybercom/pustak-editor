import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { canEdit, ConflictError, deleteChapter, getBook, getChapter, listChapters, saveChapter, uploadChapterImage, type ChapterInput, type Role } from '../api';
import { countWords } from '../chapterParser';
import { Preview } from '../Preview';
import { go, setLeaveGuard } from '../router';
import { errorText, Field, toast } from '../ui';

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

  useEffect(() => {
    let alive = true;
    Promise.all([getChapter(chapterId), getBook(bookId), listChapters(bookId)])
      .then(([c, b, all]) => {
        if (!alive) return;
        setBookTitle(b?.title_gu || b?.title || 'Book');
        const f: ChapterInput = c
          ? { id: c.id, book_id: c.book_id, number: c.number, label: c.label, section: c.section, title: c.title, title_gu: c.title_gu, body: c.body }
          : { id: chapterId, book_id: bookId, number: (all.at(-1)?.number ?? 0) + 1, label: '', section: all.at(-1)?.section ?? '', title: '', title_gu: '', body: '' };
        setIsNew(!c);
        openedAt.current = c?.updated_at ?? null;
        setForm(f);
        setSaved(JSON.stringify(f));
      })
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [bookId, chapterId]);

  const dirty = !!form && JSON.stringify(form) !== saved;
  useEffect(() => {
    setLeaveGuard(() => dirty);
    return () => setLeaveGuard(null);
  }, [dirty]);

  const formRef = useRef(form);
  formRef.current = form;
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
  if (error) return <p className="error">{error}</p>;
  if (!form) return <div className="muted">Loading…</div>;
  if (isNew && !editable) return <p className="muted">This chapter was not found.</p>;

  const set = (p: Partial<ChapterInput>) => setForm((f) => (f ? { ...f, ...p } : f));

  const save = async (force = false) => {
    const f = formRef.current;
    if (!f || busy || !editable) return;
    if (!f.title.trim() && !f.title_gu?.trim()) return toast('Give the chapter a title first.', 'error');
    const row = { ...f, title: f.title.trim() || f.title_gu?.trim() || '' };
    setBusy(true);
    try {
      openedAt.current = await saveChapter(row, openedAt.current, force);
      setForm(row);
      setSaved(JSON.stringify(row));
      setIsNew(false);
      toast('Chapter saved');
    } catch (e) {
      if (e instanceof ConflictError) {
        if (window.confirm(`${e.message}\n\nOK saves your version over theirs. Cancel keeps theirs; copy your text somewhere first, then reload to see their version.`)) {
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
    if (!window.confirm(`Delete chapter ${form.number}, "${form.title_gu || form.title}"?`)) return;
    try {
      await deleteChapter(form.id);
      setLeaveGuard(null);
      toast('Chapter deleted');
      go(`/book/${bookId}`);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  /** Wraps the selected text, or puts the markup at the cursor, and keeps the cursor in a useful place. */
  const wrap = (before: string, after = '', placeholder = '') => {
    const el = area.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const picked = value.slice(s, e) || placeholder;
    const next = value.slice(0, s) + before + picked + after + value.slice(e);
    set({ body: next });
    requestAnimationFrame(() => {
      el.focus();
      const a = s + before.length;
      el.setSelectionRange(a, a + picked.length);
    });
  };
  /** Puts a mark at the start of each selected line (headings, verses). */
  const linePrefix = (prefix: string) => {
    const el = area.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const from = value.lastIndexOf('\n', s - 1) + 1;
    const to = value.indexOf('\n', e) === -1 ? value.length : value.indexOf('\n', e);
    const lines = value.slice(from, to).split('\n');
    const allHave = lines.every((l) => l.startsWith(prefix));
    const changed = lines.map((l) => (allHave ? l.slice(prefix.length) : prefix + l)).join('\n');
    set({ body: value.slice(0, from) + changed + value.slice(to) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(from, from + changed.length);
    });
  };
  const addNote = () => {
    const el = area.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const words = value.slice(s, e);
    const before = words ? `[${words}]^[` : '^[';
    const next = value.slice(0, s) + before + ']' + value.slice(e);
    set({ body: next });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + before.length, s + before.length);
    });
  };
  const addPicture = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const link = await uploadChapterImage(file);
      wrap(`\n![`, `](${link})\n`, 'caption');
      toast('Picture added');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const words = countWords(body);
  return (
    <>
      <nav className="crumbs">
        <a href="#/">Books</a> <span aria-hidden>›</span> <a href={`#/book/${bookId}`}>{bookTitle}</a> <span aria-hidden>›</span>{' '}
        <span>{form.title_gu || form.title || 'New chapter'}</span>
      </nav>
      <section className="card">
        <fieldset disabled={!editable || busy}>
          <div className="chapter-fields">
            <Field label="Number">
              <input type="number" min={1} value={form.number} onChange={(e) => set({ number: Math.max(1, Number(e.target.value) || 1) })} />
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
        </fieldset>
      </section>

      <div className="editor-bar">
        {editable ? (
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
              <input type="file" accept="image/*" hidden onChange={(e) => addPicture(e.target.files?.[0])} />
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
        {view !== 'edit' ? <Preview body={body} /> : null}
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
