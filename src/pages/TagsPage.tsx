import { useEffect, useState } from 'react';
import { canEdit, deleteCategory, deleteTag, listTagData, saveCategory, saveTag, type Role, type Tag, type TagCategory } from '../api';
import { confirmDialog, errorText, promptDialog, toast } from '../ui';

/** Tags for chapters, in categories. Search can filter by them. */
export function TagsPage({ role }: { role: Role }) {
  const editable = canEdit(role);
  const [data, setData] = useState<{ categories: TagCategory[]; tags: Tag[]; usage: Map<string, number> } | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState<Record<string, string>>({});
  const load = () =>
    listTagData()
      .then(setData)
      .catch((e) => setError(errorText(e)));
  useEffect(() => {
    load();
  }, []);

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
  const groups: { cat: TagCategory | null; tags: Tag[] }[] = [
    ...data.categories.map((c) => ({ cat: c, tags: data.tags.filter((t) => t.category_id === c.id) })),
    { cat: null, tags: data.tags.filter((t) => !t.category_id || !known.has(t.category_id)) },
  ];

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
                {tags.map((t) => (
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
