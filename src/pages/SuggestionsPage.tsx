import { useEffect, useState } from 'react';
import { applySuggestion, ConflictError, deleteSuggestion, reviewSuggestion, type Suggestion } from '../api';
import { invalidate, useCached } from '../cache';
import { keys, loaders } from '../loaders';
import { confirmDialog, errorText, toast } from '../ui';

type Filter = Suggestion['status'] | 'all';

/** Corrections readers sent with "Suggest an edit". */
export function SuggestionsPage({ onCount }: { onCount: (n: number) => void }) {
  const [filter, setFilter] = useState<Filter>('pending');
  const cached = useCached(keys.suggestions(filter), loaders.suggestions(filter));
  const list = cached.data ?? null;
  const error = cached.error && !list ? cached.error : '';
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (filter === 'pending' && list) onCount(list.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, list]);
  // a decision changes what every filter shows
  const load = () => {
    invalidate('suggestions:', 'analytics:');
    return cached.refresh();
  };

  const decide = async (s: Suggestion, status: Suggestion['status'], apply = false) => {
    setBusy(s.id);
    try {
      let msg = status === 'accepted' ? 'Marked as accepted' : status === 'rejected' ? 'Marked as rejected' : 'Moved back to waiting';
      if (apply) {
        const r = await applySuggestion(s);
        if (r === 'not-found') throw new Error('The original text is no longer in the chapter, so nothing was changed. Edit the chapter by hand.');
        if (r === 'no-chapter') throw new Error('That chapter no longer exists.');
        msg = 'Correction put into the chapter';
        invalidate(keys.chapter(s.chapter_id), keys.book(s.book_id));
      }
      await reviewSuggestion(s.id, status, notes[s.id] ?? '');
      toast(msg);
      await load();
    } catch (e) {
      toast(e instanceof ConflictError ? 'Someone changed that chapter just now. Open it and try again.' : errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Suggested edits</h1>
          <p className="muted small">Corrections readers sent from the app.</p>
        </div>
        <div className="seg" role="tablist" aria-label="Show">
          {(['pending', 'accepted', 'rejected', 'all'] as const).map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {f === 'pending' ? 'Waiting' : f === 'accepted' ? 'Accepted' : f === 'rejected' ? 'Rejected' : 'All'}
            </button>
          ))}
        </div>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!list && !error ? <p className="muted">Loading…</p> : null}
      {list && !list.length ? <p className="muted empty">{filter === 'pending' ? 'Nothing is waiting. All caught up.' : 'None here.'}</p> : null}
      <div className="suggestions">
        {list?.map((s) => (
          <article key={s.id} className="card suggestion">
            <div className="row between wrap">
              <a className="small strong" href={`#/book/${s.book_id}/chapter/${s.chapter_id}`}>
                <span className="gu">{s.book_title ?? 'Book'} › {s.chapter_title ?? 'Chapter'}</span>
              </a>
              <span className={`badge ${s.status}`}>{s.status === 'pending' ? 'Waiting' : s.status === 'accepted' ? 'Accepted' : 'Rejected'}</span>
            </div>
            <div className="diff">
              <div>
                <div className="field-label">Now</div>
                <p className="gu old">{s.original}</p>
              </div>
              <div>
                <div className="field-label">Suggested</div>
                <p className="gu new">{s.suggestion}</p>
              </div>
            </div>
            {s.comment ? <p className="small">“{s.comment}”</p> : null}
            <p className="muted small">
              From {s.user_email} · {new Date(s.created_at).toLocaleString()}
              {s.reviewed_by ? ` · reviewed by ${s.reviewed_by}` : ''}
              {s.review_note ? ` · note: ${s.review_note}` : ''}
            </p>
            <div className="row gap-sm wrap">
              <input
                className="grow"
                placeholder="Note for the record (optional)"
                value={notes[s.id] ?? ''}
                onChange={(e) => setNotes((n) => ({ ...n, [s.id]: e.target.value }))}
                aria-label="Review note"
                disabled={busy === s.id}
              />
              {s.status === 'pending' ? (
                <>
                  <button className="btn primary sm" disabled={busy === s.id} onClick={() => decide(s, 'accepted', true)} title="Puts the correction into the chapter and marks it accepted">
                    Accept and apply
                  </button>
                  <button className="btn secondary sm" disabled={busy === s.id} onClick={() => decide(s, 'accepted')}>
                    Accept only
                  </button>
                  <button className="btn ghost sm" disabled={busy === s.id} onClick={() => decide(s, 'rejected')}>
                    Reject
                  </button>
                </>
              ) : (
                <>
                  <button className="btn ghost sm" disabled={busy === s.id} onClick={() => decide(s, 'pending')}>
                    Move back to waiting
                  </button>
                  <button
                    className="btn ghost sm danger-text"
                    disabled={busy === s.id}
                    onClick={async () => {
                      if (!(await confirmDialog('Delete this suggestion for good?', { ok: 'Delete', danger: true }))) return;
                      try {
                        await deleteSuggestion(s.id);
                        toast('Deleted');
                        await load();
                      } catch (e) {
                        toast(errorText(e), 'error');
                      }
                    }}
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
