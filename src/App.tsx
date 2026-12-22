import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { myRole, type Role } from './api';
import { useRoute } from './router';
import { Login } from './pages/Login';
import { Books } from './pages/Books';
import { BookPage } from './pages/BookPage';
import { ChapterPage } from './pages/ChapterPage';
import { ToastHost } from './ui';

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [role, setRole] = useState<Role | undefined>(undefined);
  const route = useRoute();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  const email = session?.user.email;
  useEffect(() => {
    if (!email) return setRole(undefined);
    myRole()
      .then(setRole)
      .catch(() => setRole(null));
  }, [email]);

  if (session === undefined || (session && role === undefined)) return <div className="center muted">Loading…</div>;
  if (!session) return <Login />;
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
  let body;
  if (page === 'book' && a && b === 'chapter' && c) body = <ChapterPage key={`${a}/${c}`} bookId={a} chapterId={c} role={role} />;
  else if (page === 'book' && a) body = <BookPage key={a} bookId={a} role={role} />;
  else body = <Books role={role} bin={page === 'bin'} />;

  return (
    <>
      <header className="topbar">
        <a className="brand" href="#/">
          <span className="logo" aria-hidden>
            પ
          </span>
          Pustak editor
        </a>
        <div className="topbar-right">
          <span className="muted small hide-sm">
            {email} · {role}
          </span>
          <button className="btn ghost sm" onClick={() => supabase.auth.signOut()}>
            Sign out
          </button>
        </div>
      </header>
      <main className="page">{body}</main>
      <ToastHost />
    </>
  );
}
