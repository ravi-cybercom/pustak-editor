import { useMemo, useState } from 'react';
import { invalidate, useCached } from '../cache';
import { keys, loadTagUsage } from '../loaders';
import { canEdit, deleteCategory, deleteTag, saveCategory, saveTag, type Role, type Tag, type TagCategory } from '../api';
import { normalizeForSearch } from '../phonetic';
import { confirmDialog, errorText, promptDialog, toast } from '../ui';

/** Tags for chapters, in categories. Search can filter by them. */
export function TagsPage({ role }: { role: Role }) {
  const editable = canEdit(role);
  const cached = useCached(keys.tagUsage, loadTagUsage);
  const data = useMemo(() => (cached.data ? { ...cached.data, usage: new Map(cached.data.usage) } : null), [cached.data]);
  const error = cached.error && !data ? cached.error : '';
  const [adding, setAdding] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const load = () => {
    invalidate(keys.tags, 'analytics:');
    return cached.refresh();
  };

  const run = async (fn: () => Promise<void>, done: string) => {
    try {
      await fn();
      toast(done);
      await load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const known = new Set(data.categories.map((c) => c.id));
  const query = normalizeForSearch(q);
  const fits = (t: Tag) => !query || normalizeForSearch(t.name).includes(query);
  const allGroups: { cat: TagCategory | null; tags: Tag[] }[] = [
    ...data.categories.map((c) => ({ cat: c, tags: data.tags.filter((t) => t.category_id === c.id) })),
    { cat: null, tags: data.tags.filter((t) => !t.category_id || !known.has(t.category_id)) },
  ];
  // while searching: only the matching tags, and categories whose name matches or that hold a match
  const groups = query
    ? allGroups
        .map((g) => (g.cat && normalizeForSearch(g.cat.name).includes(query) ? g : { ...g, tags: g.tags.filter(fits) }))
        .filter((g) => g.tags.length || (g.cat && normalizeForSearch(g.cat.name).includes(query)))
    : allGroups;
  const found = groups.reduce((n, g) => n + g.tags.length, 0);

  const addTag = (catId: string | null) => {
    const key = catId ?? '';
    const name = (adding[key] ?? '').trim();
    if (!name) return;
    run(async () => {
      await saveTag({ name, category_id: catId });
      setAdding((a) => ({ ...a, [key]: '' }));
    }, `Added ${name}`);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Tags</h1>
          <p className="muted small">Put tags on chapters in the chapter editor. {data.tags.length} tags in {data.categories.length} categories.</p>
        </div>
        {editable ? (
          <button
            className="btn primary"
            onClick={async () => {
              const name = await promptDialog('New category', '', 'Add');
              if (name) run(() => saveCategory({ name, sort_order: data.categories.length }), `Added ${name.trim()}`);
            }}
          >
            + New category
          </button>
        ) : null}
      </div>
      <div className="search-box big">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
          <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <input type="search" placeholder={`Search ${data.tags.length} tags and categories`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tags" autoFocus />
        {q ? <span className="muted small">{found} found</span> : null}
      </div>
      {query && !groups.length ? <p className="muted empty">No tag or category matches “{q.trim()}”.</p> : null}
      <div className="tag-groups">
        {groups.map(({ cat, tags }) =>
          !cat && !tags.length ? null : (
            <section key={cat?.id ?? 'none'} className="card">
              <div className="row between">
                <h2>{cat?.name ?? 'No category'}</h2>
                {cat && editable ? (
                  <span className="row gap-sm">
                    <button
                      className="btn ghost sm"
                      onClick={async () => {
                        const name = await promptDialog('Rename category', cat.name);
                        if (name && name.trim() !== cat.name) run(() => saveCategory({ ...cat, name }), 'Category renamed');
                      }}
                    >
                      Rename
                    </button>
                    <button
                      className="btn ghost sm danger-text"
                      onClick={async () => {
                        if (await confirmDialog(`Delete the category "${cat.name}"?`, { body: 'Its tags stay, without a category.', ok: 'Delete', danger: true }))
                          run(() => deleteCategory(cat.id), 'Category deleted');
                      }}
                    >
                      Delete
                    </button>
                  </span>
                ) : null}
              </div>
              <div className="chips">
                {(query || expanded.has(cat?.id ?? '') ? tags : tags.slice(0, 60)).map((t) => (
                  <span key={t.id} className="chip">
                    <span>{t.name}</span>
                    <span className="muted small">{data.usage.get(t.id) ?? 0}</span>
                    {editable ? (
                      <>
                        <button
                          className="chip-x"
                          aria-label={`Rename ${t.name}`}
                          title="Rename"
                          onClick={async () => {
                            const name = await promptDialog('Rename tag', t.name);
                            if (name && name.trim() !== t.name) run(() => saveTag({ ...t, name }), 'Tag renamed');
                          }}
                        >
                          ✎
                        </button>
                        <button
                          className="chip-x"
                          aria-label={`Delete ${t.name}`}
                          title="Delete"
                          onClick={async () => {
                            const n = data.usage.get(t.id) ?? 0;
                            if (await confirmDialog(`Delete the tag "${t.name}"?`, { body: n ? `It comes off ${n} ${n === 1 ? 'chapter' : 'chapters'}.` : undefined, ok: 'Delete', danger: true }))
                              run(() => deleteTag(t.id), 'Tag deleted');
                          }}
                        >
                          ×
                        </button>
                      </>
                    ) : null}
                  </span>
                ))}
                {!tags.length ? <span className="muted small">No tags yet.</span> : null}
                {!query && tags.length > 60 && !expanded.has(cat?.id ?? '') ? (
                  <button className="btn ghost sm" onClick={() => setExpanded((x) => new Set([...x, cat?.id ?? '']))}>
                    Show all {tags.length}
                  </button>
                ) : null}
              </div>
              {editable ? (
                <form
                  className="row gap-sm add-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addTag(cat?.id ?? null);
                  }}
                >
                  <input
                    placeholder="New tag"
                    value={adding[cat?.id ?? ''] ?? ''}
                    onChange={(e) => setAdding((a) => ({ ...a, [cat?.id ?? '']: e.target.value }))}
                    aria-label={`New tag in ${cat?.name ?? 'no category'}`}
                  />
                  <button className="btn secondary" disabled={!(adding[cat?.id ?? ''] ?? '').trim()}>
                    Add
                  </button>
                </form>
              ) : null}
            </section>
          ),
        )}
      </div>
    </>
  );
}
