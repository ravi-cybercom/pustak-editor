import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { cachedRole, canEdit, forgetShelf, myRole, pendingSuggestionCount, rememberRole, type Role } from './api';
import { hasUnsaved, useRoute } from './router';
import { confirmDialog } from './ui';
import { Login } from './pages/Login';
import { Books } from './pages/Books';
import { BookPage } from './pages/BookPage';
import { ChapterPage } from './pages/ChapterPage';
import { DialogHost, ThemeSwitch, ToastHost } from './ui';
import { useTheme } from './theme';
import { DictionaryPage } from './pages/DictionaryPage';
import { TagsPage } from './pages/TagsPage';
import { NamesPage } from './pages/NamesPage';
import { SuggestionsPage } from './pages/SuggestionsPage';
import { ImportPage } from './pages/ImportPage';
import { UsersPage } from './pages/UsersPage';
import { AnalyticsPage } from './pages/AnalyticsPage';

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [role, setRole] = useState<Role | undefined>(undefined);
  const route = useRoute();
  const [theme, setTheme] = useTheme();
  const [pending, setPending] = useState(0);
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
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  const email = session?.user.email;
  useEffect(() => {
    if (!email) return setRole(undefined);
    // the role last seen for this account shows the site at once; the cloud's answer follows
    const known = cachedRole(email);
    if (known !== undefined) setRole(known);
    myRole()
      .then((r) => {
        setRole(r);
        rememberRole(email, r);
      })
      .catch(() => setRole((old) => (old === undefined ? null : old)));
  }, [email]);

  useEffect(() => {
    if (role !== 'admin') return;
    pendingSuggestionCount().then(setPending).catch(() => {});
  }, [role, route[0]]);

  const themeSwitch = <ThemeSwitch value={theme} onChange={setTheme} />;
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
          <button className="btn secondary" onClick={() => supabase.auth.signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );

  const [page, a, b, c] = route;
  const admin = role === 'admin';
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
  else body = <Books role={role} bin={page === 'bin'} />;

  const tabs: [string, string, boolean][] = [
    ['', 'Books', true],
    ['analytics', 'Analytics', true],
    ['dictionary', 'Dictionary', true],
    ['tags', 'Tags', true],
    ['names', 'Search names', admin],
    ['suggestions', 'Suggested edits', admin],
    ['users', 'Users', admin],
    ['import', 'Import book', editor],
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
              <a key={path} href={`#/${path}`} className={here === path ? 'on' : ''} aria-current={here === path ? 'page' : undefined}>
                {label}
                {path === 'suggestions' && pending ? <span className="count">{pending}</span> : null}
              </a>
            ))}
        </nav>
        <div className="topbar-right">
          {themeSwitch}
          <details className="account">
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
                  forgetShelf();
                  localStorage.removeItem('pustak-editor-role');
                  supabase.auth.signOut();
                }}
              >
                Sign out
              </button>
            </div>
          </details>
        </div>
      </header>
      <main className="page">{body}</main>
      <ToastHost />
      <DialogHost />
    </>
  );
}
