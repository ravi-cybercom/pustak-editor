import { useMemo, useState } from 'react';
import { invalidate, useCached } from '../cache';
import { keys, loaders } from '../loaders';
import { deleteAlias, deleteNameGroup, saveAlias, saveNameGroup, type NameGroup } from '../api';
import { normalizeForSearch } from '../phonetic';
import { confirmDialog, errorText, promptDialog, toast } from '../ui';

/** Search names: a main name and its other names. Searching any of them finds all of them. */
export function NamesPage() {
  const cached = useCached(keys.names, loaders.names);
  const groups = cached.data ?? null;
  const error = cached.error && !groups ? cached.error : '';
  const [q, setQ] = useState('');
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState<Record<string, string>>({});
  const load = () => {
    invalidate('analytics:');
    return cached.refresh();
  };

  const shown = useMemo(() => {
    const n = normalizeForSearch(q);
    if (!groups || !n) return groups ?? [];
    return groups.filter((g) => normalizeForSearch(g.primary_name).includes(n) || g.aliases.some((a) => a.normalized.includes(n)));
  }, [groups, q]);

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
  if (!groups) return <p className="muted">Loading…</p>;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Search names</h1>
          <p className="muted small">Searching any of a person's names also finds the others. {groups.length} {groups.length === 1 ? 'name' : 'names'}.</p>
        </div>
      </div>
      <form
        className="row gap-sm add-row big"
        onSubmit={(e) => {
          e.preventDefault();
          const name = newName.trim();
          if (name) run(async () => {
            await saveNameGroup(groups, { primary_name: name });
            setNewName('');
          }, `Added ${name}`);
        }}
      >
        <input className="gu" placeholder="New main name, e.g. મહારાણા પ્રતાપ" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New main name" />
        <button className="btn primary" disabled={!newName.trim()}>
          Add name
        </button>
      </form>
      <input className="search" type="search" placeholder="Find a name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a name" />
      {!shown.length ? <p className="muted empty">{q ? 'No name matches.' : 'No names yet.'}</p> : null}
      <div className="names">
        {shown.map((g) => (
          <section key={g.id} className="card name-card">
            <div className="row between">
              <h2 className="gu">{g.primary_name}</h2>
              <span className="row gap-sm">
                <button
                  className="btn ghost sm"
                  onClick={async () => {
                    const name = await promptDialog('Rename', g.primary_name);
                    if (name && name.trim() !== g.primary_name) run(() => saveNameGroup(groups, { id: g.id, primary_name: name }), 'Renamed');
                  }}
                >
                  Rename
                </button>
                <button
                  className="btn ghost sm danger-text"
                  onClick={async () => {
                    if (await confirmDialog(`Delete "${g.primary_name}" and its other names?`, { ok: 'Delete', danger: true })) run(() => deleteNameGroup(g.id), 'Deleted');
                  }}
                >
                  Delete
                </button>
              </span>
            </div>
            <div className="chips">
              {g.aliases.map((a) => (
                <span key={a.id} className="chip gu">
                  {a.alias}
                  <button
                    className="chip-x"
                    aria-label={`Remove ${a.alias}`}
                    title="Remove"
                    onClick={() => run(() => deleteAlias(a.id), `Removed ${a.alias}`)}
                  >
                    ×
                  </button>
                </span>
              ))}
              {!g.aliases.length ? <span className="muted small">No other names yet.</span> : null}
            </div>
            <form
              className="row gap-sm add-row"
              onSubmit={(e) => {
                e.preventDefault();
                const alias = (adding[g.id] ?? '').trim();
                if (alias) run(async () => {
                  await saveAlias(groups, { group_id: g.id, alias });
                  setAdding((x) => ({ ...x, [g.id]: '' }));
                }, `Added ${alias}`);
              }}
            >
              <input className="gu" placeholder="Another name or spelling" value={adding[g.id] ?? ''} onChange={(e) => setAdding((x) => ({ ...x, [g.id]: e.target.value }))} aria-label={`Another name for ${g.primary_name}`} />
              <button className="btn secondary" disabled={!(adding[g.id] ?? '').trim()}>
                Add
              </button>
            </form>
          </section>
        ))}
      </div>
    </>
  );
}
