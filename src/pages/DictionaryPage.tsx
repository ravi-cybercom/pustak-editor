import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { setLeaveGuard } from '../router';
import { invalidate, useCached } from '../cache';
import { keys, loaders } from '../loaders';
import { canEdit, deleteGlossaryEntry, entryAliases, entryMode, GLOSSARY_TYPES, saveGlossaryEntry, type GlossaryEntry, type GlossaryType, type Role } from '../api';
import { noteText } from '../noteImages';
import { normalizeForSearch } from '../phonetic';
import { confirmDialog, errorText, Field, FieldBox, Select, toast } from '../ui';

type Draft = { id?: string; type: GlossaryType; term: string; term_latin: string; aliases: string; body: string; allForms: boolean };
const empty: Draft = { type: 'word', term: '', term_latin: '', aliases: '', body: '', allForms: true };
/** Entries drawn at a time: a long dictionary opens and searches quickly. */
const PAGE = 100;
const typeLabel = (t: string) => GLOSSARY_TYPES.find((g) => g[0] === t)?.[1] ?? 'Other';

/** The dictionary: words, people and places that a chapter word can open, and what Look up finds. */
export function DictionaryPage({ role }: { role: Role }) {
  const editable = canEdit(role);
  const glossary = useCached(keys.glossary, loaders.glossary);
  const list = glossary.data ?? null;
  const error = glossary.error && !list ? glossary.error : '';
  const [q, setQ] = useState('');
  const [type, setType] = useState<GlossaryType | 'all'>('all');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => {
    invalidate('analytics:');
    return glossary.refresh();
  };

  // each meaning is folded for searching once, at the first search, not again for every letter typed
  const folded = useRef(new WeakMap<GlossaryEntry, string>());
  const foldedBody = (e: GlossaryEntry) => {
    let b = folded.current.get(e);
    if (b === undefined) folded.current.set(e, (b = normalizeForSearch(e.body)));
    return b;
  };
  const query = useDeferredValue(q);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [query, type]);
  const shown = useMemo(() => {
    if (!list) return [];
    const n = normalizeForSearch(query);
    const latin = query.trim().toLowerCase();
    return list.filter((e) => (type === 'all' || e.type === type) && (!n || e.search_keys.includes(n) || (e.term_latin ?? '').toLowerCase().includes(latin) || foldedBody(e).includes(n)));
  }, [list, query, type]);
  const rows = useMemo(() => shown.slice(0, limit), [shown, limit]);
  // readers can't change an entry: a click shows its whole meaning instead
  const [reading, setReading] = useState<string | null>(null);

  /** The entry as it was opened, to know whether anything was typed. */
  const [opened, setOpened] = useState('');
  const open = (e?: GlossaryEntry) => {
    const d: Draft = e
      ? { id: e.id, type: e.type, term: e.term, term_latin: e.term_latin ?? '', aliases: entryAliases(e).join(', '), body: e.body, allForms: entryMode(e) !== 'exact' }
      : { ...empty, term: q.trim() };
    setOpened(JSON.stringify(d));
    setDraft(d);
  };
  const typed = !!draft && JSON.stringify(draft) !== opened;
  useEffect(() => {
    setLeaveGuard(() => typed);
    return () => setLeaveGuard(null);
  }, [typed]);
  /** Closes the entry; what was typed is not thrown away without asking. */
  const close = async () => {
    if (busy) return;
    if (typed && !(await confirmDialog('Close without saving?', { body: 'What you typed in this entry is not saved yet.', ok: 'Close', danger: true }))) return;
    setDraft(null);
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      await saveGlossaryEntry({ ...draft, aliases: draft.aliases.split(/[,\n]/), mode: draft.allForms ? 'all' : 'exact' });
      toast(draft.id ? 'Entry saved' : 'Entry added');
      setDraft(null);
      await load();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!draft?.id) return;
    if (!(await confirmDialog(`Delete "${draft.term}"?`, { body: 'Chapter words that open this entry will show plain text instead.', ok: 'Delete', danger: true }))) return;
    try {
      await deleteGlossaryEntry(draft.id);
      toast('Entry deleted');
      setDraft(null);
      await load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Dictionary</h1>
          <p className="muted small">Words, people and places a chapter word can open with [word]{'{g:id}'}, and what Look up finds. {list ? `${list.length} entries.` : ''}</p>
        </div>
        {editable ? (
          <button className="btn primary" onClick={() => open()}>
            + New entry
          </button>
        ) : null}
      </div>
      <div className="filters">
        <input className="search grow" type="search" placeholder="Search words, other spellings or meanings" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the dictionary" />
        <Select
          label="Kind"
          value={type}
          onChange={setType}
          options={[{ value: 'all' as GlossaryType | 'all', label: 'All kinds' }, ...GLOSSARY_TYPES.map(([v, en, gu]) => ({ value: v as GlossaryType | 'all', label: en, hint: gu }))]}
        />
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!list && !error ? <p className="muted">Loading…</p> : null}
      {list && !shown.length ? (
        <p className="muted empty">
          {q ? 'Nothing matches.' : 'No entries yet.'}{' '}
          {q && editable ? (
            <button className="btn ghost sm" onClick={() => open()}>
              Add “{q.trim()}”
            </button>
          ) : null}
        </p>
      ) : null}
      <div className="list">
        {rows.map((e) => (
          <button key={e.id} className="list-row" aria-expanded={editable ? undefined : reading === e.id} onClick={() => (editable ? open(e) : setReading(reading === e.id ? null : e.id))}>
            <span className="grow">
              <span className="gu strong">{e.term}</span>
              {e.term_latin ? <span className="muted small"> · {e.term_latin}</span> : null}
              <span className={`muted small gu ${reading === e.id ? 'whole' : 'clamp'}`}>{noteText(e.body)}</span>
            </span>
            {entryMode(e) === 'all' ? <span className="badge" title="Any word that begins with it">all forms</span> : null}
            <span className="badge">{typeLabel(e.type)}</span>
            <code className="muted small hide-sm">{e.id}</code>
          </button>
        ))}
      </div>
      {shown.length > rows.length ? (
        <button className="btn ghost more-rows" onClick={() => setLimit((n) => n + PAGE)}>
          Show more ({(shown.length - rows.length).toLocaleString()})
        </button>
      ) : null}

      {draft ? (
        <div className="backdrop" onMouseDown={(ev) => ev.target === ev.currentTarget && close()}>
          <form
            className="dialog wide"
            role="dialog"
            aria-modal="true"
            aria-label={draft.id ? 'Edit entry' : 'New entry'}
            onSubmit={(ev) => {
              ev.preventDefault();
              save();
            }}
            onKeyDown={(ev) => {
              if (ev.key !== 'Escape') return;
              // the question that may open next listens for Escape too: this press is not its answer
              ev.stopPropagation();
              close();
            }}
          >
            <h2>{draft.id ? 'Edit entry' : 'New entry'}</h2>
            <fieldset disabled={busy}>
              <div className="two">
                <Field label="Word or name">
                  <input className="gu" autoFocus value={draft.term} onChange={(e) => setDraft({ ...draft, term: e.target.value })} />
                </Field>
                <FieldBox label="Kind">
                  <Select label="Kind" value={draft.type} onChange={(v) => setDraft({ ...draft, type: v })} options={GLOSSARY_TYPES.map(([v, en, gu]) => ({ value: v, label: en, hint: gu }))} />
                </FieldBox>
              </div>
              <div className="two">
                <Field label="In English letters (optional)">
                  <input value={draft.term_latin} onChange={(e) => setDraft({ ...draft, term_latin: e.target.value })} />
                </Field>
                <Field label="Other spellings" hint="Separate with commas">
                  <input className="gu" value={draft.aliases} onChange={(e) => setDraft({ ...draft, aliases: e.target.value })} />
                </Field>
              </div>
              <div className="switch-row" role="switch" aria-checked={draft.allForms} tabIndex={0}
                onClick={() => setDraft({ ...draft, allForms: !draft.allForms })}
                onKeyDown={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    setDraft({ ...draft, allForms: !draft.allForms });
                  }
                }}
              >
                <span className="grow">
                  <span className="strong">Match every form of the word</span>
                  <span className="muted small">
                    {draft.allForms
                      ? `On: any word that begins with “${draft.term.trim() || 'it'}” opens this entry, with any ending. Other spellings are still found too.`
                      : 'Off: only this word and the other spellings you typed open this entry.'}
                  </span>
                </span>
                <span className={`switch ${draft.allForms ? 'on' : ''}`} aria-hidden>
                  <span className="knob" />
                </span>
              </div>
              <Field label="Meaning" hint="A picture can go on its own line as ![caption](link)">
                <textarea className="gu" rows={6} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
              </Field>
              {draft.id ? (
                <p className="muted small">
                  In a chapter: <code>[word]{`{g:${draft.id}}`}</code>{' '}
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => navigator.clipboard.writeText(`{g:${draft.id}}`).then(() => toast('Copied'))}
                  >
                    Copy
                  </button>
                </p>
              ) : null}
            </fieldset>
            <div className="dialog-actions spread">
              {draft.id ? (
                <button type="button" className="btn danger" onClick={remove} disabled={busy}>
                  Delete
                </button>
              ) : (
                <span />
              )}
              <span className="row gap">
                <button type="button" className="btn ghost" onClick={close} disabled={busy}>
                  Cancel
                </button>
                <button className="btn primary" disabled={busy || !draft.term.trim()}>
                  {busy ? 'Saving…' : 'Save'}
                </button>
              </span>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
