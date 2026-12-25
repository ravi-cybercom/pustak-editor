import { useState } from 'react';
import { deleteUserAccount, removeUserRole, saveUserRole, type UserRole } from '../api';
import { invalidate, useCached } from '../cache';
import { keys, loaders } from '../loaders';
import { confirmDialog, errorText, Field, FieldBox, Select, toast } from '../ui';

const ROLES: { value: UserRole; label: string; hint: string }[] = [
  { value: 'admin', label: 'Admin', hint: 'Adds and edits books, and manages users' },
  { value: 'editor', label: 'Editor', hint: 'Adds and edits books' },
  { value: 'viewer', label: 'Viewer', hint: 'Reads books only' },
];
type Draft = { email: string; name: string; role: UserRole; isNew: boolean };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString() : '');

/** Who can use the app and what they may do, the same list as Admin, Users in the app. */
export function UsersPage({ me }: { me: string }) {
  const rolesC = useCached(keys.roles, loaders.roles);
  const accountsC = useCached(keys.accounts, loaders.accounts);
  const roles = rolesC.data ?? null;
  const accounts = accountsC.data ?? (accountsC.error ? [] : null);
  const error = rolesC.error && !roles ? rolesC.error : '';
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const load = () => {
    invalidate('analytics:');
    rolesC.refresh();
    accountsC.refresh();
  };

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast(done);
      setDraft(null);
      load();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (error) return <p className="error">{error}</p>;
  if (!roles) return <p className="muted">Loading…</p>;
  const withRole = new Set(roles.map((r) => r.email));
  const account = new Map((accounts ?? []).map((a) => [a.email, a]));
  const waiting = (accounts ?? []).filter((a) => a.email && !withRole.has(a.email));
  const t = q.trim().toLowerCase();
  const shownRoles = roles.filter((r) => !t || r.email.includes(t) || (r.name ?? '').toLowerCase().includes(t));
  const shownWaiting = waiting.filter((a) => !t || a.email.includes(t));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Users and roles</h1>
          <p className="muted small">
            Only people listed here can use the app. Add someone's email with a role; they then sign up with that same email in the app.
          </p>
        </div>
        <button className="btn primary" onClick={() => setDraft({ email: '', name: '', role: 'editor', isNew: true })}>
          + Add user
        </button>
      </div>
      <input className="search" type="search" placeholder="Find by name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a user" />

      <h2 className="list-title">People with a role · {roles.length}</h2>
      <div className="list">
        {shownRoles.map((r) => {
          const a = account.get(r.email);
          return (
            <button key={r.email} className="list-row" onClick={() => setDraft({ email: r.email, name: r.name ?? '', role: r.role, isNew: false })}>
              <span className="avatar sm">{(r.name || r.email).slice(0, 1).toUpperCase()}</span>
              <span className="grow">
                <span className="strong">
                  {r.name || r.email}
                  {r.email === me ? ' (you)' : ''}
                </span>
                <span className="muted small">
                  {r.name ? `${r.email} · ` : ''}
                  {accounts && !a ? 'has not signed up yet' : a?.last_sign_in_at ? `last seen ${day(a.last_sign_in_at)}` : ''}
                </span>
              </span>
              <span className={`badge role-${r.role}`}>{r.role}</span>
            </button>
          );
        })}
        {!shownRoles.length ? <p className="muted empty">No one matches.</p> : null}
      </div>

      {shownWaiting.length ? (
        <>
          <h2 className="list-title">Waiting for approval · {waiting.length}</h2>
          <p className="muted small">They signed up but have no role yet, so they cannot read anything.</p>
          <div className="list">
            {shownWaiting.map((a) => (
              <button key={a.email} className="list-row" onClick={() => setDraft({ email: a.email, name: '', role: 'viewer', isNew: true })}>
                <span className="avatar sm muted-avatar">{a.email.slice(0, 1).toUpperCase()}</span>
                <span className="grow">
                  <span>{a.email}</span>
                  <span className="muted small">
                    Joined {day(a.created_at)}
                    {a.last_sign_in_at ? ` · last seen ${day(a.last_sign_in_at)}` : ''}
                  </span>
                </span>
                <span className="btn secondary sm">Give a role</span>
              </button>
            ))}
          </div>
        </>
      ) : null}

      {draft ? (
        <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && setDraft(null)}>
          <form
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label={draft.isNew ? 'Add user' : 'Edit user'}
            onKeyDown={(e) => e.key === 'Escape' && !busy && setDraft(null)}
            onSubmit={(e) => {
              e.preventDefault();
              const email = draft.email.trim().toLowerCase();
              // adding someone who is already here would quietly change their role, your own included
              if (draft.isNew && withRole.has(email)) return toast(`${email} already has a role. Choose them in the list to change it.`, 'error');
              act(async () => {
                await saveUserRole(draft);
                // your own role changed: open the site again with what it may show
                if (email === me && draft.role !== 'admin') window.location.reload();
              }, draft.isNew ? `${draft.email.trim()} can now use the app as ${draft.role}` : 'Saved');
            }}
          >
            <h2>{draft.isNew ? 'Add user' : 'Edit user'}</h2>
            <fieldset disabled={busy}>
              <Field label="Email">
                <input type="email" autoFocus={draft.isNew} readOnly={!draft.isNew} value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
              </Field>
              <Field label="Name (optional)">
                <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </Field>
              <FieldBox label="Role">
                <Select label="Role" value={draft.role} onChange={(v) => setDraft({ ...draft, role: v })} options={ROLES} />
              </FieldBox>
            </fieldset>
            {!draft.isNew && draft.email === me && draft.role !== 'admin' ? (
              <p className="error small">You are changing your own role. You will lose admin pages after saving.</p>
            ) : null}
            <div className="dialog-actions spread">
              {!draft.isNew && draft.email !== me ? (
                <span className="row gap-sm">
                  <button
                    type="button"
                    className="btn ghost sm danger-text"
                    disabled={busy}
                    onClick={async () => {
                      if (await confirmDialog(`Take away ${draft.email}'s access?`, { body: 'Their account stays, but they can no longer read or edit until you give them a role again.', ok: 'Remove access', danger: true }))
                        act(() => removeUserRole(draft.email), 'Access removed');
                    }}
                  >
                    Remove access
                  </button>
                  {account.has(draft.email) ? (
                    <button
                      type="button"
                      className="btn ghost sm danger-text"
                      disabled={busy}
                      onClick={async () => {
                        if (await confirmDialog(`Delete ${draft.email}'s account for good?`, { body: 'Their sign-in is deleted and cannot be brought back. Their role is removed too.', ok: 'Delete account', danger: true }))
                          act(() => deleteUserAccount(draft.email), 'Account deleted');
                      }}
                    >
                      Delete account
                    </button>
                  ) : null}
                </span>
              ) : (
                <span />
              )}
              <span className="row gap-sm">
                <button type="button" className="btn ghost" onClick={() => setDraft(null)} disabled={busy}>
                  Cancel
                </button>
                <button className="btn primary" disabled={busy || !draft.email.trim()}>
                  {busy ? 'Saving…' : 'Save'}
                </button>
              </span>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
