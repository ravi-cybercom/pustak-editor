import { useEffect, useState } from 'react';
import { GLOSSARY_TYPES, loadAnalytics, type Analytics, type Role } from '../api';
import { errorText } from '../ui';

const fmt = (n: number) => n.toLocaleString();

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
  const bySize = [...data.perBook].sort((a, b) => b.chapters - a.chapters);
  const maxChapters = Math.max(1, ...bySize.map((b) => b.chapters));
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
        <Stat label="Books" value={data.books.total} sub={`${data.books.hidden} hidden · ${data.books.deleted} in recycle bin`} link="#/" />
        <Stat label="Chapters" value={data.chapters} sub={`${fmt(Math.round(data.chapters / Math.max(1, data.books.total)))} per book on average`} link="#/" />
        {data.users ? <Stat label="Accounts" value={data.users.accounts} sub={`${data.users.active7} signed in this week · ${data.users.active30} this month`} link="#/users" /> : null}
        {data.users ? (
          <Stat
            label="People with a role"
            value={Object.values(data.users.roles).reduce((a, b) => a + b, 0)}
            sub={`${data.users.roles.admin ?? 0} admin · ${data.users.roles.editor ?? 0} editor · ${data.users.roles.viewer ?? 0} viewer`}
            link="#/users"
          />
        ) : null}
        {data.users && data.users.waiting ? <Stat label="Waiting for approval" value={data.users.waiting} sub="signed up, no role yet" link="#/users" alert /> : null}
        <Stat label="Tags" value={data.tags.total} sub={`${data.tags.categories} categories · ${fmt(data.tags.chaptersTagged)} chapters tagged`} link="#/tags" />
        <Stat label="Dictionary" value={data.dictionary.total} sub="words, people, places and more" link="#/dictionary" />
        {role === 'admin' ? <Stat label="Search names" value={data.names.groups} sub={`${data.names.aliases} other names`} link="#/names" /> : null}
        {data.suggestions ? (
          <Stat
            label="Suggested edits"
            value={data.suggestions.pending}
            sub={`waiting · ${data.suggestions.accepted} accepted · ${data.suggestions.rejected} rejected`}
            link="#/suggestions"
            alert={data.suggestions.pending > 0}
          />
        ) : null}
      </div>

      <div className="two-col">
        <section className="card">
          <div className="row between">
            <h2>Books by size</h2>
            <span className="muted small">chapters</span>
          </div>
          <div className="bars">
            {bySize.slice(0, 15).map((b) => (
              <a key={b.id} className="bar-row" href={`#/book/${b.id}`} title={`Open ${b.title}`}>
                <span className="bar-label">{b.title}</span>
                <span className="bar-track">
                  <span className="bar" style={{ width: `${Math.max(2, (b.chapters / maxChapters) * 100)}%` }} />
                </span>
                <span className="bar-value">{fmt(b.chapters)}</span>
              </a>
            ))}
            {!bySize.length ? <p className="muted small">No books yet.</p> : null}
          </div>
          {bySize.length > 15 ? (
            <a className="btn ghost sm more-link" href="#/">
              See all {bySize.length} books
            </a>
          ) : null}
        </section>
        <section className="card">
          <div className="row between">
            <h2>Most used tags</h2>
            <span className="muted small">chapters</span>
          </div>
          {data.tags.top.length ? (
            <div className="bars">
              {data.tags.top.map((t) => (
                <a key={t.name} className="bar-row" href="#/tags" title="Open Tags">
                  <span className="bar-label">{t.name}</span>
                  <span className="bar-track">
                    <span className="bar alt" style={{ width: `${Math.max(2, (t.n / maxTag) * 100)}%` }} />
                  </span>
                  <span className="bar-value">{fmt(t.n)}</span>
                </a>
              ))}
            </div>
          ) : (
            <p className="muted small">No chapter has a tag yet.</p>
          )}
          <h2 className="mt">Dictionary by kind</h2>
          <div className="chips tight">
            {GLOSSARY_TYPES.filter(([v]) => data.dictionary.byType[v]).map(([v, en]) => (
              <a key={v} className="chip link-chip" href="#/dictionary">
                {en} <strong>{data.dictionary.byType[v]}</strong>
              </a>
            ))}
            {!data.dictionary.total ? <span className="muted small">No entries yet.</span> : null}
          </div>
        </section>
      </div>
    </>
  );
}

function Stat({ label, value, sub, link, alert }: { label: string; value: number; sub?: string; link?: string; alert?: boolean }) {
  const body = (
    <>
      <span className="stat-label">
        {label}
        {link ? (
          <svg className="stat-arrow" width="16" height="16" viewBox="0 0 16 16" aria-hidden>
            <path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : null}
      </span>
      <span className="stat-value">{fmt(value)}</span>
      {sub ? <span className="muted small">{sub}</span> : null}
    </>
  );
  return link ? (
    <a className={`stat link ${alert ? 'alert' : ''}`} href={link} aria-label={`${label}: ${fmt(value)}. Open ${label}`}>
      {body}
    </a>
  ) : (
    <div className="stat">{body}</div>
  );
}
