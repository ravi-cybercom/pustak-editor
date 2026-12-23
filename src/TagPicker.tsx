import { useMemo, useState } from 'react';
import { saveTag, type Tag, type TagCategory } from './api';
import { normalizeForSearch } from './phonetic';
import { errorText, Select, toast } from './ui';

const PAGE = 40;
const OTHER = '__other';

/**
 * Picks a chapter's tags, as in the app: the chosen tags on top, a search over every tag, and the
 * categories to open one by one, so hundreds of tags never show all at once.
 */
export function TagPicker({
  categories,
  tags,
  selected,
  onChange,
  disabled,
  onCreated,
}: {
  categories: TagCategory[];
  tags: Tag[];
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  onCreated: (t: Tag) => void;
}) {
  const [q, setQ] = useState('');
  const [openCat, setOpenCat] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [adding, setAdding] = useState<{ name: string; cat: string } | null>(null);
  const chosen = useMemo(() => new Set(selected), [selected]);
  const catName = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const catOf = (t: Tag) => (t.category_id && catName.has(t.category_id) ? t.category_id : OTHER);
  const cats = useMemo(() => {
    const list = categories.map((c) => ({ id: c.id, name: c.name, count: tags.filter((t) => t.category_id === c.id).length }));
    const other = tags.filter((t) => catOf(t) === OTHER).length;
    return [...list, ...(other ? [{ id: OTHER, name: 'Other', count: other }] : [])].filter((c) => c.count);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, tags]);
  const query = normalizeForSearch(q);
  const matches = useMemo(() => {
    if (!query) return [];
    const starts: Tag[] = [];
    const inside: Tag[] = [];
    for (const t of tags) {
      const n = normalizeForSearch(t.name);
      if (n.startsWith(query)) starts.push(t);
      else if (n.includes(query)) inside.push(t);
    }
    return [...starts, ...inside];
  }, [tags, query]);
  const catTags = useMemo(() => (openCat ? tags.filter((t) => catOf(t) === openCat) : []), [tags, openCat]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = query ? matches : catTags;
  const exact = !!query && tags.some((t) => normalizeForSearch(t.name) === query);
  const toggle = (id: string) => onChange(chosen.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const allInCat = catTags.length > 0 && catTags.every((t) => chosen.has(t.id));
  const byId = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  const create = async () => {
    if (!adding?.name.trim()) return;
    try {
      const id = crypto.randomUUID();
      const tag = { id, name: adding.name.trim(), category_id: adding.cat || null, sort_order: 0 };
      await saveTag(tag);
      onCreated(tag);
      onChange([...selected, id]);
      setAdding(null);
      setQ('');
      toast(`Added the tag ${tag.name}`);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <div className={`tagpicker ${disabled ? 'off' : ''}`}>
      {selected.length ? (
        <div className="chips tight">
          {selected.map((id) => {
            const t = byId.get(id);
            return t ? (
              <button key={id} type="button" className="chip pick on" onClick={() => toggle(id)} disabled={disabled} aria-label={`Remove ${t.name}`}>
                {t.name} <span aria-hidden>×</span>
              </button>
            ) : null;
          })}
        </div>
      ) : (
        <p className="muted small">No tags on this chapter yet.</p>
      )}
      <div className="search-box">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
          <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          placeholder={`Search ${tags.length} tags`}
          value={q}
          disabled={disabled}
          onChange={(e) => {
            setQ(e.target.value);
            setLimit(PAGE);
          }}
          onKeyDown={(e) => {
            // Enter picks the first match
            if (e.key === 'Enter') {
              e.preventDefault();
              if (matches[0]) toggle(matches[0].id);
            }
          }}
          aria-label="Search tags"
        />
      </div>
      {!query && cats.length ? (
        <div className="chips tight cats" role="tablist" aria-label="Tag categories">
          {cats.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={openCat === c.id}
              className={`chip pick ${openCat === c.id ? 'cat-on' : ''}`}
              onClick={() => {
                setOpenCat(openCat === c.id ? null : c.id);
                setLimit(PAGE);
              }}
            >
              {c.name} <span className="muted small">{c.count}</span>
            </button>
          ))}
        </div>
      ) : null}
      {query || openCat ? (
        <div className="tag-results">
          {!query && openCat ? (
            <button
              type="button"
              className="btn ghost sm"
              disabled={disabled}
              onClick={() =>
                onChange(allInCat ? selected.filter((id) => !catTags.some((t) => t.id === id)) : [...selected, ...catTags.filter((t) => !chosen.has(t.id)).map((t) => t.id)])
              }
            >
              {allInCat ? 'Unselect all in this category' : 'Select all in this category'}
            </button>
          ) : null}
          <div className="chips tight">
            {shown.slice(0, limit).map((t) => (
              <button key={t.id} type="button" className={`chip pick ${chosen.has(t.id) ? 'on' : ''}`} aria-pressed={chosen.has(t.id)} disabled={disabled} onClick={() => toggle(t.id)}>
                {chosen.has(t.id) ? '✓ ' : ''}
                {t.name}
                {query && catOf(t) !== OTHER ? <span className="chip-cat"> · {catName.get(t.category_id!)}</span> : null}
              </button>
            ))}
          </div>
          {shown.length > limit ? (
            <button type="button" className="btn ghost sm" onClick={() => setLimit((n) => n + PAGE)}>
              Show more ({shown.length - limit})
            </button>
          ) : null}
          {query && !matches.length ? <p className="muted small">No tag matches “{q.trim()}”.</p> : null}
        </div>
      ) : cats.length ? (
        <p className="muted small">Search a tag, or open a category to see its tags.</p>
      ) : null}
      {!disabled ? (
        adding ? (
          <form
            className="new-tag"
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <input autoFocus value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder="New tag name" aria-label="New tag name" />
            <Select label="Category" value={adding.cat} onChange={(v) => setAdding({ ...adding, cat: v })} options={[{ value: '', label: 'No category' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]} />
            <button className="btn primary sm" disabled={!adding.name.trim()}>
              Add tag
            </button>
            <button type="button" className="btn ghost sm" onClick={() => setAdding(null)}>
              Cancel
            </button>
          </form>
        ) : (
          <button type="button" className="btn ghost sm add-tag" onClick={() => setAdding({ name: exact ? '' : q.trim(), cat: openCat && openCat !== OTHER ? openCat : '' })}>
            + {query && !exact ? `New tag “${q.trim()}”` : 'New tag'}
          </button>
        )
      ) : null}
    </div>
  );
}
