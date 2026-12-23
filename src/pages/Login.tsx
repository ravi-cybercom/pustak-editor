import { useState, type FormEvent } from 'react';
import { supabase } from '../supabase';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    setBusy(false);
    if (error) setError(/invalid/i.test(error.message) ? 'That email and password do not match. Use the same ones as in the Pustak app.' : error.message);
  };
  return (
    <div className="center">
      <form className="card narrow" onSubmit={submit}>
        <img className="logo big" src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" aria-hidden />
        <h1>Pustak editor</h1>
        <p className="muted">Sign in with the account you use in the Pustak app. Admins and editors can change books here.</p>
        <label className="field">
          <span className="field-label">Email</span>
          <input type="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Password</span>
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button className="btn primary wide" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
