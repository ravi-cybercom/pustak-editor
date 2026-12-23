import { useEffect, useRef, useState } from 'react';

/**
 * A small "show what we had, then refresh" cache for every page.
 *
 * - A page opens straight away with the data it had last time (kept in memory, and for the lists
 *   marked `persist`, in this browser too), and the cloud's answer replaces it a moment later.
 * - The same request asked twice at once is sent only once.
 * - Pointing at a link can load its page ahead (prefetch), so it opens with no wait.
 * - After a save, the page updates its own entry (setCached) or marks related ones old (invalidate).
 */
type Entry = { data: unknown; at: number };
const mem = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
const listeners = new Map<string, Set<() => void>>();
const STORE = 'pustak-editor-cache:';
/** Lists small enough to keep in the browser between visits (never chapter text). */
const PERSIST = /^(shelf|glossary|tags|names|roles|accounts|analytics:|publishers|suggestions:)/;
/** Younger than this, a page shows its data without asking the cloud again. */
const FRESH_MS = 20_000;

function load(key: string): Entry | undefined {
  const hit = mem.get(key);
  if (hit || !PERSIST.test(key)) return hit;
  try {
    const raw = localStorage.getItem(STORE + key);
    if (!raw) return undefined;
    const e = JSON.parse(raw) as Entry;
    mem.set(key, e);
    return e;
  } catch {
    return undefined;
  }
}

function save(key: string, data: unknown) {
  const e = { data, at: Date.now() };
  mem.set(key, e);
  if (PERSIST.test(key)) {
    try {
      localStorage.setItem(STORE + key, JSON.stringify(e));
    } catch {
      /* the browser's storage is full: this list just loads fresh next time */
    }
  }
  listeners.get(key)?.forEach((fn) => fn());
}

export function getCached<T>(key: string): T | undefined {
  return load(key)?.data as T | undefined;
}

/** Puts new data under a key (after a save), and every page showing it updates. */
export function setCached<T>(key: string, data: T | ((old: T | undefined) => T)) {
  const next = typeof data === 'function' ? (data as (o: T | undefined) => T)(getCached<T>(key)) : data;
  save(key, next);
}

/** Marks entries old, so the next visit asks the cloud first. A prefix ends with ':'. */
export function invalidate(...prefixes: string[]) {
  for (const k of [...mem.keys()]) if (prefixes.some((p) => k === p || (p.endsWith(':') && k.startsWith(p)))) mem.set(k, { ...mem.get(k)!, at: 0 });
}

/** Forgets everything (on sign-out). */
export function clearCache() {
  mem.clear();
  for (const k of Object.keys(localStorage)) if (k.startsWith(STORE)) localStorage.removeItem(k);
}

/** Fetches and stores; the same key asked again while it is on its way shares the answer. */
export function fetchCached<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const p = loader()
    .then((d) => {
      save(key, d);
      return d;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Loads a page ahead of a click, unless it is already fresh. */
export function prefetch<T>(key: string, loader: () => Promise<T>) {
  const e = load(key);
  if (e && Date.now() - e.at < FRESH_MS) return;
  fetchCached(key, loader).catch(() => {});
}

/**
 * Data for a page: what was there before at once, then the cloud's answer. `data` is undefined
 * only the very first time; `refreshing` is true while a newer copy is on its way.
 */
export function useCached<T>(key: string | null, loader: () => Promise<T>) {
  const [, bump] = useState(0);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    if (!key) return;
    const fn = () => bump((n) => n + 1);
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key)!.add(fn);
    return () => {
      listeners.get(key)?.delete(fn);
    };
  }, [key]);

  const refresh = (force = false) => {
    if (!key) return Promise.resolve();
    const e = load(key);
    if (!force && e && Date.now() - e.at < FRESH_MS) return Promise.resolve();
    setRefreshing(true);
    setError('');
    return fetchCached(key, () => loaderRef.current())
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setRefreshing(false));
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { data: key ? getCached<T>(key) : undefined, error, refreshing, refresh: () => refresh(true) };
}
