import { useEffect, useRef, useState } from 'react';

/**
 * A small "show what we had, then refresh" cache for every page.
 *
 * - A page opens straight away with the data it had last time (kept in memory, and for the lists
 *   marked `persist`, in this browser too), and the cloud's answer replaces it a moment later.
 * - The same request asked twice at once is sent only once.
 * - Pointing at a link can load its page ahead (prefetch), so it opens with no wait.
 * - After a save, the page updates its own entry (setCached) or marks related ones old (invalidate).
 *   An answer that was already on its way before such a change is out of date: it is asked for again.
 */
type Entry = { data: unknown; at: number };
const mem = new Map<string, Entry>();
const inflight = new Map<string, { promise: Promise<unknown>; version: number }>();
/** Goes up with every change made here, so an answer asked for before the change can be told apart. */
const versions = new Map<string, number>();
const versionOf = (key: string) => versions.get(key) ?? 0;
const bumpVersion = (key: string) => versions.set(key, versionOf(key) + 1);
/** Goes up on sign-out: nothing asked for before it is kept. */
let session = 0;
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
    // from an earlier visit: shown at once, but always asked for again
    const e: Entry = { data: (JSON.parse(raw) as Entry).data, at: 0 };
    mem.set(key, e);
    return e;
  } catch {
    return undefined;
  }
}

function save(key: string, data: unknown) {
  if (PERSIST.test(key)) {
    const raw = JSON.stringify({ data });
    try {
      const old = mem.get(key);
      if (old && localStorage.getItem(STORE + key) === raw) {
        // the same list again: pages keep the one they have and need not be drawn again
        mem.set(key, { data: old.data, at: Date.now() });
        return;
      }
      localStorage.setItem(STORE + key, raw);
    } catch {
      // the browser's storage is full: this list just loads fresh next time
      try {
        localStorage.removeItem(STORE + key);
      } catch {
        /* no storage */
      }
    }
  }
  mem.set(key, { data, at: Date.now() });
  listeners.get(key)?.forEach((fn) => fn());
}

export function getCached<T>(key: string): T | undefined {
  return load(key)?.data as T | undefined;
}

/** Puts new data under a key (after a save), and every page showing it updates. */
export function setCached<T>(key: string, data: T | ((old: T | undefined) => T)) {
  const next = typeof data === 'function' ? (data as (o: T | undefined) => T)(getCached<T>(key)) : data;
  bumpVersion(key);
  save(key, next);
}

/** Marks entries old, so the next visit asks the cloud first. A prefix ends with ':'. */
export function invalidate(...prefixes: string[]) {
  for (const k of new Set([...mem.keys(), ...inflight.keys()])) {
    if (!prefixes.some((p) => k === p || (p.endsWith(':') && k.startsWith(p)))) continue;
    bumpVersion(k);
    const e = mem.get(k);
    if (e) mem.set(k, { ...e, at: 0 });
  }
}

/** Forgets everything (on sign-out). */
export function clearCache() {
  session++;
  mem.clear();
  inflight.clear();
  for (const k of Object.keys(localStorage)) if (k.startsWith(STORE)) localStorage.removeItem(k);
}

/** Fetches and stores; the same key asked again while it is on its way shares the answer. */
export function fetchCached<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const version = versionOf(key);
  const running = inflight.get(key);
  if (running && running.version === version) return running.promise as Promise<T>;
  const mine = session;
  const done = () => {
    if (inflight.get(key)?.promise === promise) inflight.delete(key);
  };
  const promise: Promise<T> = loader().then(
    (d) => {
      done();
      if (mine !== session) return d;
      // something was saved here while this was on its way: this copy may miss it
      if (versionOf(key) !== version) return fetchCached(key, loader);
      save(key, d);
      return d;
    },
    (e) => {
      done();
      throw e;
    },
  );
  inflight.set(key, { promise, version });
  return promise;
}

/** The remembered copy when it is fresh, else the cloud's answer. */
export function freshOrFetch<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const e = load(key);
  return e && Date.now() - e.at < FRESH_MS ? Promise.resolve(e.data as T) : fetchCached(key, loader);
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
  // kept with the key it is about, so one list's error never shows on another
  const [status, setStatus] = useState<{ key: string | null; error: string; refreshing: boolean }>({ key: null, error: '', refreshing: false });
  const keyRef = useRef(key);
  keyRef.current = key;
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
    // asked for after a change: an answer already on its way may not have it yet
    if (force) bumpVersion(key);
    const finish = (error: string) => {
      if (keyRef.current === key) setStatus({ key, error, refreshing: false });
    };
    setStatus({ key, error: '', refreshing: true });
    const load1 = loaderRef.current;
    return fetchCached(key, load1).then(
      () => finish(''),
      (err) => finish(err instanceof Error ? err.message : String(err)),
    );
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const mine = status.key === key;
  return { data: key ? getCached<T>(key) : undefined, error: mine ? status.error : '', refreshing: mine && status.refreshing, refresh: () => refresh(true) };
}
