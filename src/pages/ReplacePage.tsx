import { useMemo, useState } from 'react';
import { ConflictError, findInChapters, saveReplaced, type FoundChapter } from '../api';
import { findPattern, replaceAll, snippets, touchesMarkup } from '../bookTools';
import { invalidate, useCached } from '../cache';
import { keys, loadShelf } from '../loaders';
import { setLeaveGuard } from '../router';
import { confirmDialog, errorText, FieldBox, Select, toast } from '../ui';

interface Hit {
  chapter: FoundChapter;
  count: number;
  titles: ReturnType<typeof snippets>['list'];
  list: ReturnType<typeof snippets>['list'];
}
/** Places shown under each chapter before "Show all". */
const FEW = 3;

/** Fix a spelling or a phrase across one book or every book: search, look at each place, then replace. */
export function ReplacePage() {
  const shelf = useCached(keys.shelf, loadShelf);
  const books = shelf.data?.books ?? [];
  const bookName = (id: string) => {
    const b = books.find((x) => x.id === id);
    return b ? b.title_gu || b.title : 'Book';
  };
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [bookId, setBookId] = useState('');
  const [wholeWord, setWholeWord] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [hits, setHits] = useState<Hit[] | null>(null);
  // the search the hits belong to, so changing the box afterwards can't change what gets replaced
  const [searched, setSearched] = useState<{ find: string; re: RegExp } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const search = async () => {
    const re = findPattern(find, wholeWord, matchCase);
    if (!re) return;
    setBusy('Searching…');
    try {
      const found = await findInChapters(find, bookId || null);
      const list: Hit[] = [];
      for (const c of found) {
        // each title on its own, so the words around a place never come from the other one
        const inTitles = [c.title, c.title_gu ?? ''].map((t) => snippets(t, re, Infinity));
        const inBody = snippets(c.body, re, FEW);
        const count = inTitles[0].count + inTitles[1].count + inBody.count;
        if (count) list.push({ chapter: c, count, titles: inTitles.flatMap((t) => t.list), list: inBody.list });
      }
      setHits(list);
      setSearched({ find, re });
      setOpen(new Set());
      setPicked(new Set(list.map((h) => h.chapter.id)));
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const total = useMemo(() => (hits ?? []).filter((h) => picked.has(h.chapter.id)).reduce((n, h) => n + h.count, 0), [hits, picked]);
  const chosen = (hits ?? []).filter((h) => picked.has(h.chapter.id));

  const run = async () => {
    if (!searched || !chosen.length) return;
    const ok = await confirmDialog(`Replace ${total} ${total === 1 ? 'place' : 'places'} in ${chosen.length} ${chosen.length === 1 ? 'chapter' : 'chapters'}?`, {
      body: `“${searched.find}” becomes “${replace}”${replace ? '' : ' (nothing: the words are removed)'}. Each chapter is saved as an edit, so you can still change it by hand afterwards.`,
      ok: 'Replace',
    });
    if (!ok) return;
    let done = 0;
    const skipped: string[] = [];
    // leaving now would stop halfway: ask first
    setLeaveGuard(() => true);
    for (const h of chosen) {
      setBusy(`Replacing… ${done + skipped.length + 1} of ${chosen.length}`);
      const c = h.chapter;
      try {
        const title = replaceAll(c.title, searched.re, replace);
        const title_gu = c.title_gu === null ? null : replaceAll(c.title_gu, searched.re, replace);
        if (!title.trim() && !title_gu?.trim()) throw new Error('it would be left without a title');
        await saveReplaced(c, {
          title: title.trim() ? title : title_gu!,
          title_gu,
          body: replaceAll(c.body, searched.re, replace),
        });
        invalidate(keys.chapter(c.id), keys.book(c.book_id));
        done++;
      } catch (e) {
        skipped.push(`${bookName(c.book_id)} ${c.number}${e instanceof ConflictError ? ' (changed by someone since the search)' : `: ${errorText(e)}`}`);
      }
    }
    setLeaveGuard(null);
    setBusy(null);
    invalidate(keys.shelf, 'analytics:');
    setHits(null);
    setSearched(null);
    if (skipped.length) toast(`Replaced in ${done} chapters. Not changed: ${skipped.slice(0, 3).join('; ')}${skipped.length > 3 ? '…' : ''}. Search again to see them.`, 'error');
    else toast(`Replaced in ${done} ${done === 1 ? 'chapter' : 'chapters'}`);
  };

  const byBook = useMemo(() => {
    const m = new Map<string, Hit[]>();
    for (const h of hits ?? []) m.set(h.chapter.book_id, [...(m.get(h.chapter.book_id) ?? []), h]);
    return [...m.entries()];
  }, [hits]);
  const allPicked = !!hits?.length && picked.size === hits.length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Find and replace</h1>
          <p className="muted small">Fix a spelling or a phrase in chapter text and titles. You see every place before anything changes.</p>
        </div>
      </div>
      <form
        className="card replace-form"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <div className="two">
          <label className="field">
            <span className="field-label">Find</span>
            <input className="gu" value={find} onChange={(e) => setFind(e.target.value)} placeholder="e.g. સ્વામિ" autoFocus />
          </label>
          <label className="field">
            <span className="field-label">Replace with</span>
            <input className="gu" value={replace} onChange={(e) => setReplace(e.target.value)} placeholder="e.g. સ્વામી" />
          </label>
        </div>
        <div className="row gap wrap end-align">
          <FieldBox label="Where">
            <Select
              label="Where"
              value={bookId}
              onChange={setBookId}
              options={[{ value: '', label: 'Every book' }, ...books.map((b) => ({ value: b.id, label: b.title_gu || b.title }))]}
            />
          </FieldBox>
          <label className="check small">
            <input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} />
            <span>Whole word only</span>
          </label>
          <label className="check small">
            <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} />
            <span>Match English capitals</span>
          </label>
          <button className="btn primary" disabled={!find || !!busy}>
            {busy === 'Searching…' ? busy : 'Search'}
          </button>
        </div>
        {touchesMarkup(find) ? <p className="small warn-text">The search has symbols used for notes and pictures ([ ] ^ ! and so on). Check each place, so a note isn't broken.</p> : null}
      </form>

      {hits ? (
        <section className="card">
          {!hits.length ? (
            <p className="muted empty">“{searched?.find}” isn't in any chapter{bookId ? ' of this book' : ''}.</p>
          ) : (
            <>
              <div className="row between wrap gap-sm">
                <label className="check small">
                  <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(hits.map((h) => h.chapter.id)))} />
                  <span>
                    {allPicked ? 'Clear all' : 'Select all'} · found in <strong>{hits.length}</strong> {hits.length === 1 ? 'chapter' : 'chapters'}
                  </span>
                </label>
                <button className="btn primary" disabled={!chosen.length || !!busy} onClick={run}>
                  {busy && busy !== 'Searching…' ? busy : `Replace ${total} in ${chosen.length} ${chosen.length === 1 ? 'chapter' : 'chapters'}`}
                </button>
              </div>
              {byBook.map(([id, list]) => (
                <div key={id} className="replace-book">
                  <h3 className="gu">{bookName(id)}</h3>
                  {list.map((h) => (
                    <div key={h.chapter.id} className={`replace-hit ${picked.has(h.chapter.id) ? 'picked' : ''}`}>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={picked.has(h.chapter.id)}
                          onChange={() => {
                            const next = new Set(picked);
                            if (next.has(h.chapter.id)) next.delete(h.chapter.id);
                            else next.add(h.chapter.id);
                            setPicked(next);
                          }}
                        />
                        <span className="grow">
                          <a className="gu" href={`#/book/${id}/chapter/${h.chapter.id}`} target="_blank" rel="noreferrer">
                            {h.chapter.number}. {h.chapter.title_gu || h.chapter.title}
                          </a>
                          <span className="muted small"> · {h.count} {h.count === 1 ? 'place' : 'places'}</span>
                        </span>
                      </label>
                      {h.titles.map((sn, i) => (
                        <p key={`t${i}`} className="snippet gu">
                          <span className="small">Title: </span>
                          {sn.before}
                          <del>{sn.found}</del>
                          {replace ? <ins>{replace}</ins> : null}
                          {sn.after}
                        </p>
                      ))}
                      {(open.has(h.chapter.id) && searched ? snippets(h.chapter.body, searched.re, Infinity).list : h.list).map((sn, i) => (
                        <p key={i} className="snippet gu">
                          …{sn.before}
                          <del>{sn.found}</del>
                          {replace ? <ins>{replace}</ins> : null}
                          {sn.after}…
                        </p>
                      ))}
                      {h.count > h.titles.length + h.list.length && !open.has(h.chapter.id) ? (
                        <button className="btn ghost sm show-places" onClick={() => setOpen((o) => new Set([...o, h.chapter.id]))}>
                          Show {h.count - h.titles.length - h.list.length} more
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ))}
            </>
          )}
        </section>
      ) : null}
    </>
  );
}
