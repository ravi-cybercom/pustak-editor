import { useEffect, useRef, useState, type ReactNode } from 'react';

// ---- toasts: short notes at the bottom ("Saved")
type Toast = { id: number; text: string; tone: 'ok' | 'error' };
let push: ((t: Toast) => void) | null = null;
let seq = 0;
export function toast(text: string, tone: Toast['tone'] = 'ok') {
  push?.({ id: ++seq, text, tone });
}
export function ToastHost() {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => {
    push = (t) => {
      setList((l) => [...l, t]);
      setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), t.tone === 'error' ? 6000 : 2600);
    };
    return () => {
      push = null;
    };
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Cover({ title, uri, color, size = 'md' }: { title: string; uri: string | null; color: string | null; size?: 'sm' | 'md' }) {
  return (
    <div className={`cover ${size}`} style={{ background: color || '#B4441A' }}>
      {uri ? <img src={uri} alt="" loading="lazy" /> : <span>{title.slice(0, 18)}</span>}
    </div>
  );
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const COVER_COLORS = ['#9A3412', '#7C2D12', '#1E3A8A', '#166534', '#6B21A8', '#9D174D', '#0F766E', '#44403C'];

// ---- a dialog that asks, in place of the browser's plain confirm box
type Ask = { title: string; body?: string; ok: string; danger?: boolean; input?: string; resolve: (v: string | null) => void };
let ask: ((a: Ask) => void) | null = null;

/** Asks a yes or no question. Resolves true for the confirm button. */
export function confirmDialog(title: string, opts: { body?: string; ok?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    if (!ask) return resolve(window.confirm(title));
    ask({ title, body: opts.body, ok: opts.ok ?? 'OK', danger: opts.danger, resolve: (v) => resolve(v !== null) });
  });
}

/** Asks for one line of text. Resolves null when cancelled. */
export function promptDialog(title: string, value = '', ok = 'Save'): Promise<string | null> {
  return new Promise((resolve) => {
    if (!ask) return resolve(window.prompt(title, value));
    ask({ title, ok, input: value, resolve });
  });
}

export function DialogHost() {
  const [cur, setCur] = useState<Ask | null>(null);
  const [text, setText] = useState('');
  const okRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ask = (a) => {
      setText(a.input ?? '');
      setCur(a);
    };
    return () => {
      ask = null;
    };
  }, []);
  useEffect(() => {
    if (!cur) return;
    requestAnimationFrame(() => (cur.input !== undefined ? inputRef.current?.select() : okRef.current?.focus()));
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(null);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur]);
  if (!cur) return null;
  function close(v: string | null) {
    cur?.resolve(v);
    setCur(null);
  }
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && close(null)}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (cur.input !== undefined && !text.trim()) return;
          close(cur.input !== undefined ? text : 'yes');
        }}
      >
        <h2 id="dialog-title">{cur.title}</h2>
        {cur.body ? <p className="muted">{cur.body}</p> : null}
        {cur.input !== undefined ? <input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} aria-label={cur.title} /> : null}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={() => close(null)}>
            Cancel
          </button>
          <button ref={okRef} className={`btn ${cur.danger ? 'danger solid' : 'primary'}`}>
            {cur.ok}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Light, System and Dark, as one small switch. */
export function ThemeSwitch({ value, onChange }: { value: 'system' | 'light' | 'dark'; onChange: (v: 'system' | 'light' | 'dark') => void }) {
  const opts = [
    ['light', '☀', 'Light'],
    ['system', '◐', 'Follow this computer'],
    ['dark', '☾', 'Dark'],
  ] as const;
  return (
    <div className="seg theme" role="radiogroup" aria-label="Theme">
      {opts.map(([v, icon, label]) => (
        <button key={v} role="radio" aria-checked={value === v} title={label} aria-label={label} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {icon}
        </button>
      ))}
    </div>
  );
}
