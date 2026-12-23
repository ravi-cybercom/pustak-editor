import { useEffect, useState } from 'react';
import { GLOSSARY_TYPES, loadAnalytics, type Analytics, type Role } from '../api';
import { errorText } from '../ui';

const fmt = (n: number) => n.toLocaleString();
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return new Date(t).toLocaleDateString();
};

/** Everything the cloud can tell: books, chapters, words, tags, dictionary, people and suggestions. */
export function AnalyticsPage({ role }: { role: Role }) {
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    loadAnalytics(role === 'admin')
      .then(setData)
      .catch((e) => setError(errorText(e)));
  }, [role]);
  if (error) return <p className="error">{error}</p>;
  if (!data)
    return (
      <div className="stats">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="stat skeleton" />
        ))}
      </div>
    );
  const maxWords = Math.max(1, ...data.perBook.map((b) => b.words));
  const maxTag = Math.max(1, ...data.tags.top.map((t) => t.n));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Analytics</h1>
          <p className="muted small">What the cloud holds right now.</p>
        </div>
      </div>
      <div className="stats">
        <Stat label="Books" value={data.books.total} sub={`${data.books.hidden} hidden · ${data.books.deleted} in recycle bin`} />
        <Stat label="Chapters" value={data.chapters} sub={`${fmt(Math.round(data.chapters / Math.max(1, data.books.total)))} per book on average`} />
        <Stat label="Words" value={data.words} sub="in all chapters" />
        {data.users ? <Stat label="Accounts" value={data.users.accounts} sub={`${data.users.active7} signed in this week · ${data.users.active30} this month`} /> : null}
        {data.users ? (
          <Stat
            label="People with a role"
            value={Object.values(data.users.roles).reduce((a, b) => a + b, 0)}
            sub={`${data.users.roles.admin ?? 0} admin · ${data.users.roles.editor ?? 0} editor · ${data.users.roles.viewer ?? 0} viewer`}
          />
        ) : null}
        {data.users && data.users.waiting ? <Stat label="Waiting for approval" value={data.users.waiting} sub="signed up, no role yet" link="#/users" /> : null}
        <Stat label="Tags" value={data.tags.total} sub={`${data.tags.categories} categories · ${fmt(data.tags.chaptersTagged)} chapters tagged`} />
        <Stat label="Dictionary" value={data.dictionary.total} sub="words, people, places and more" />
        {data.names.groups ? <Stat label="Search names" value={data.names.groups} sub={`${data.names.aliases} other names`} /> : null}
        {data.suggestions ? (
          <Stat label="Suggested edits" value={data.suggestions.pending} sub={`waiting · ${data.suggestions.accepted} accepted · ${data.suggestions.rejected} rejected`} link="#/suggestions" />
        ) : null}
      </div>

      <div className="two-col">
        <section className="card">
          <h2>Books by size</h2>
          <div className="bars">
            {data.perBook.slice(0, 15).map((b) => (
              <a key={b.id} className="bar-row" href={`#/book/${b.id}`}>
                <span className="bar-label">{b.title}</span>
                <span className="bar-track">
                  <span className="bar" style={{ width: `${(b.words / maxWords) * 100}%` }} />
                </span>
                <span className="bar-value muted small">
                  {fmt(b.words)} words · {b.chapters} ch.
                </span>
              </a>
            ))}
          </div>
        </section>
        <section className="card">
          <h2>Most used tags</h2>
          {data.tags.top.length ? (
            <div className="bars">
              {data.tags.top.map((t) => (
                <div key={t.name} className="bar-row">
                  <span className="bar-label">{t.name}</span>
                  <span className="bar-track">
                    <span className="bar alt" style={{ width: `${(t.n / maxTag) * 100}%` }} />
                  </span>
                  <span className="bar-value muted small">{t.n} chapters</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted small">No chapter has a tag yet.</p>
          )}
          <h2 className="mt">Dictionary by kind</h2>
          <div className="chips tight">
            {GLOSSARY_TYPES.filter(([v]) => data.dictionary.byType[v]).map(([v, en]) => (
              <span key={v} className="chip">
                {en} <strong>{data.dictionary.byType[v]}</strong>
              </span>
            ))}
            {!data.dictionary.total ? <span className="muted small">No entries yet.</span> : null}
          </div>
        </section>
      </div>

      <div className="two-col">
        <section className="card">
          <h2>Latest changes</h2>
          <ul className="recent">
            {data.recent.map((r) => (
              <li key={`${r.kind}-${r.chapterId ?? r.bookId}-${r.at}`}>
                <a href={r.chapterId ? `#/book/${r.bookId}/chapter/${r.chapterId}` : `#/book/${r.bookId}`}>
                  <span className="badge">{r.kind}</span> <span>{r.title}</span>
                </a>
                <span className="muted small">{ago(r.at)}</span>
              </li>
            ))}
          </ul>
        </section>
        {data.suggestions ? (
          <section className="card">
            <h2>Chapters with the most suggested edits</h2>
            {data.suggestions.topChapters.length ? (
              <ul className="recent">
                {data.suggestions.topChapters.map((c) => (
                  <li key={c.title}>
                    <span>{c.title}</span>
                    <span className="muted small">{c.n}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No suggestions yet.</p>
            )}
          </section>
        ) : null}
      </div>

      <p className="muted small note-box">
        Which books and chapters are opened most, and how long people read, are kept on each phone and not sent to the cloud, so they cannot show here. Showing them
        would need the app to send that information, which is not set up.
      </p>
    </>
  );
}

function Stat({ label, value, sub, link }: { label: string; value: number; sub?: string; link?: string }) {
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{fmt(value)}</span>
      {sub ? <span className="muted small">{sub}</span> : null}
    </>
  );
  return link ? (
    <a className="stat link" href={link}>
      {body}
    </a>
  ) : (
    <div className="stat">{body}</div>
  );
}
