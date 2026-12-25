import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { cachedRole, canEdit, forgetRole, myRole, pendingSuggestionCount, rememberRole, type Role } from './api';
import { hasUnsaved, useRoute } from './router';
import { confirmDialog } from './ui';
import { Login } from './pages/Login';
import { Books } from './pages/Books';
import { DialogHost, ThemeSwitch, ToastHost } from './ui';
import { useTheme } from './theme';
import { clearCache } from './cache';
import { ahead, preload } from './loaders';
import { PageGuard } from './PageGuard';

// each section's code loads the first time it is opened (or pointed at), so the site starts faster
const lazyPage = <K extends string>(load: () => Promise<Record<K, React.ComponentType<any>>>, name: K) => // eslint-disable-line @typescript-eslint/no-explicit-any
  lazy(() => load().then((m) => ({ default: m[name] })));
const pageCode = {
  book: () => import('./pages/BookPage'),
  chapter: () => import('./pages/ChapterPage'),
  dictionary: () => import('./pages/DictionaryPage'),
  tags: () => import('./pages/TagsPage'),
  names: () => import('./pages/NamesPage'),
  suggestions: () => import('./pages/SuggestionsPage'),
  import: () => import('./pages/ImportPage'),
  users: () => import('./pages/UsersPage'),
  analytics: () => import('./pages/AnalyticsPage'),
  replace: () => import('./pages/ReplacePage'),
  activity: () => import('./pages/ActivityPage'),
};
const BookPage = lazyPage(pageCode.book, 'BookPage');
const ChapterPage = lazyPage(pageCode.chapter, 'ChapterPage');
const DictionaryPage = lazyPage(pageCode.dictionary, 'DictionaryPage');
const TagsPage = lazyPage(pageCode.tags, 'TagsPage');
const NamesPage = lazyPage(pageCode.names, 'NamesPage');
const SuggestionsPage = lazyPage(pageCode.suggestions, 'SuggestionsPage');
const ImportPage = lazyPage(pageCode.import, 'ImportPage');
const UsersPage = lazyPage(pageCode.users, 'UsersPage');
const AnalyticsPage = lazyPage(pageCode.analytics, 'AnalyticsPage');
const ReplacePage = lazyPage(pageCode.replace, 'ReplacePage');
const ActivityPage = lazyPage(pageCode.activity, 'ActivityPage');

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [role, setRole] = useState<Role | undefined>(undefined);
  const route = useRoute();
  const [theme, setTheme] = useTheme();
  const [pending, setPending] = useState(0);
  const [roleError, setRoleError] = useState(false);
  const [roleAsk, setRoleAsk] = useState(0);
  // the header's real height, so bars that stick under it (the chapter toolbar) sit right below it
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = header.current;
    if (!el) return;
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--topbar-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, [session, role]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((e, s) => {
      // also when another tab signed out or the sign-in ended: nothing stays for the next person here
      if (e === 'SIGNED_OUT') clearCache();
      setSession(s);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  const email = session?.user.email;
  useEffect(() => {
    if (!email) return setRole(undefined);
    // the role last seen for this account shows the site at once; the cloud's answer follows
    const known = cachedRole(email);
    if (known !== undefined) setRole(known);
    else clearCache(); // another account was here last
    let alive = true;
    setRoleError(false);
    myRole()
      .then((r) => {
        if (!alive) return;
        setRole(r);
        rememberRole(email, r);
      })
      // no connection is not "no access": a known role goes on working, and an unknown one can be asked again
      .catch(() => alive && setRoleError(true));
    return () => {
      alive = false;
    };
  }, [email, roleAsk]);

  // the open section is always in sight, also when the tabs don't all fit (phones)
  useEffect(() => {
    const nav = header.current?.querySelector<HTMLElement>('.tabs');
    const on = nav?.querySelector<HTMLElement>('a.on');
    if (nav && on) nav.scrollLeft = on.offsetLeft - nav.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  }, [route[0], role]);

  // a click elsewhere or Escape closes the account menu
  const account = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const el = account.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);

  /** Signs out of this browser only: the app on the person's phone stays signed in. Works offline too. */
  const signOut = () => {
    clearCache();
    forgetRole();
    supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  };

  useEffect(() => {
    if (role !== 'admin') return;
    pendingSuggestionCount().then(setPending).catch(() => {});
  }, [role, route[0]]);

  const themeSwitch = <ThemeSwitch value={theme} onChange={setTheme} />;
  if (session && role === undefined && roleError)
    return (
      <div className="center">
        <div className="card narrow">
          <h1>No connection</h1>
          <p className="muted">The cloud could not be reached. Check the internet connection, then try again.</p>
          <button className="btn primary" onClick={() => setRoleAsk((n) => n + 1)}>
            Try again
          </button>
        </div>
      </div>
    );
  if (session === undefined || (session && role === undefined)) return <div className="center muted">Loading…</div>;
  if (!session)
    return (
      <>
        <div className="corner">{themeSwitch}</div>
        <Login />
      </>
    );
  if (!role)
    return (
      <div className="center">
        <div className="card narrow">
          <h1>Waiting for approval</h1>
          <p className="muted">
            {email} is signed in, but an admin has not given this account access yet. Ask an admin to add you in the app under Admin, Users.
          </p>
          <div className="row gap">
            <button className="btn primary" onClick={() => setRoleAsk((n) => n + 1)}>
              Check again
            </button>
            <button className="btn secondary" onClick={signOut}>
              Sign out
            </button>
          </div>
        </div>
      </div>
    );

  const [page, a, b, c] = route;
  const admin = role === 'admin';
  /** Pointing at a tab loads that section's code and data ahead of the click. */
  const warm = (path: string) => {
    const code = pageCode[path as keyof typeof pageCode];
    if (code) code().catch(() => {});
    preload.section(path, admin);
  };
  const editor = canEdit(role);
  let body;
  if (page === 'book' && a && b === 'chapter' && c) body = <ChapterPage key={`${a}/${c}`} bookId={a} chapterId={c} role={role} />;
  else if (page === 'book' && a) body = <BookPage key={a} bookId={a} role={role} />;
  else if (page === 'import' && editor) body = <ImportPage />;
  else if (page === 'dictionary') body = <DictionaryPage role={role} />;
  else if (page === 'tags') body = <TagsPage role={role} />;
  else if (page === 'names' && admin) body = <NamesPage />;
  else if (page === 'suggestions' && admin) body = <SuggestionsPage onCount={setPending} />;
  else if (page === 'users' && admin) body = <UsersPage me={email ?? ''} />;
  else if (page === 'analytics') body = <AnalyticsPage role={role} />;
  else if (page === 'replace' && editor) body = <ReplacePage />;
  else if (page === 'activity' && admin) body = <ActivityPage />;
  else body = <Books role={role} bin={page === 'bin' && admin} />;

  const tabs: [string, string, boolean][] = [
    ['', 'Books', true],
    ['analytics', 'Analytics', true],
    ['dictionary', 'Dictionary', true],
    ['tags', 'Tags', true],
    ['names', 'Search names', admin],
    ['suggestions', 'Suggested edits', admin],
    ['users', 'Users', admin],
    ['activity', 'Activity', admin],
    ['import', 'Import book', editor],
    ['replace', 'Find and replace', editor],
    ['bin', 'Recycle bin', admin],
  ];
  const here = page === 'book' || !page ? '' : page;
  return (
    <>
      <header className="topbar" ref={header}>
        <a className="brand" href="#/">
          <img className="logo" src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" aria-hidden />
          <span className="hide-sm">Pustak editor</span>
        </a>
        <nav className="tabs" aria-label="Sections">
          {tabs
            .filter(([, , show]) => show)
            .map(([path, label]) => (
              <a
                key={path}
                href={`#/${path}`}
                className={here === path ? 'on' : ''}
                aria-current={here === path ? 'page' : undefined}
                {...ahead(() => warm(path))}
              >
                {label}
                {path === 'suggestions' && pending ? <span className="count">{pending}</span> : null}
              </a>
            ))}
        </nav>
        <div className="topbar-right">
          {themeSwitch}
          <details className="account" ref={account}>
            <summary aria-label="Account">
              <span className="avatar">{(email ?? '?').slice(0, 1).toUpperCase()}</span>
            </summary>
            <div className="menu">
              <div className="small">{email}</div>
              <div className="muted small">Role: {role}</div>
              <button
                className="btn secondary sm wide"
                onClick={async () => {
                  if (hasUnsaved() && !(await confirmDialog('Sign out without saving?', { body: 'The changes on this page are not saved yet.', ok: 'Sign out', danger: true }))) return;
                  signOut();
                }}
              >
                Sign out
              </button>
            </div>
          </details>
        </div>
      </header>
      <main className="page">
        <PageGuard key={route.join('/')}>
          <Suspense fallback={<div className="muted">Loading…</div>}>{body}</Suspense>
        </PageGuard>
      </main>
      <ToastHost />
      <DialogHost />
    </>
  );
}
