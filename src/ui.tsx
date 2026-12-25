import React, { useEffect, useRef, useState, type ReactNode } from 'react';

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

/** A whole number that can be cleared and typed again; leaving it empty puts the last number back. */
export function NumberInput({ value, min, onChange }: { value: number; min?: number; onChange: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={min}
      value={text ?? value}
      onChange={(e) => {
        setText(e.target.value);
        const n = Math.trunc(Number(e.target.value));
        if (e.target.value !== '' && Number.isFinite(n) && (min === undefined || n >= min)) onChange(n);
      }}
      onBlur={() => setText(null)}
    />
  );
}

/** The chosen file, with the box emptied, so the same file can be chosen again after it was changed. */
export function takeFile(e: React.ChangeEvent<HTMLInputElement>): File | undefined {
  const file = e.target.files?.[0];
  e.target.value = '';
  return file;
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

/** Like Field, but a plain box: for a Select, which must not sit inside a <label>. */
export function FieldBox({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );
}

/**
 * A book's cover: the uploaded picture, or, when there is none or it will not load (a cover still
 * on a phone, a broken link), the book's name on its colour, as in the app.
 */
export function Cover({ title, uri, color, size = 'md' }: { title: string; uri: string | null; color: string | null; size?: 'sm' | 'md' }) {
  const [failed, setFailed] = useState<string | null>(null);
  const usable = !!uri && /^https:\/\//i.test(uri) && failed !== uri;
  return (
    <div className={`cover ${size} ${usable ? '' : 'text'}`} style={{ background: color || '#7C2D12' }} aria-hidden>
      {usable ? (
        <img src={uri!} alt="" loading="lazy" decoding="async" onError={() => setFailed(uri)} />
      ) : (
        <>
          <span className="cover-rule" />
          <span className="cover-title">{title || 'Book'}</span>
          <span className="cover-rule" />
        </>
      )}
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

/**
 * A dropdown drawn by the site, in place of the browser's own list: a rounded panel with a tick on
 * the chosen option. Arrow keys move, Enter or Space picks, Escape closes, and typing a letter jumps.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
  className = '',
}: {
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<React.CSSProperties>({});
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const current = options.find((o) => o.value === value);
  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    // the list opens below the button, or above it when there is no room below
    const r = btn.current!.getBoundingClientRect();
    const room = window.innerHeight - r.bottom;
    const h = Math.min(300, options.length * 40 + 12);
    setPlace(room < h + 12 && r.top > room ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 6 } : { left: r.left, width: r.width, top: r.bottom + 6 });
    const away = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    // scrolling the page or resizing the window closes it, as the browser's own list does
    const close = (e: Event) => {
      if (!(e.target instanceof Node && list.current?.contains(e.target))) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);
  const pick = (i: number) => {
    const o = options[i];
    if (o) onChange(o.value);
    setOpen(false);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      return setOpen(true);
    }
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(options.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Tab') setOpen(false);
    else if (e.key.length === 1) {
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (i >= 0) setActive(i);
    }
  };
  return (
    <div className={`select ${open ? 'open' : ''} ${className}`} ref={wrap}>
      <button
        ref={btn}
        type="button"
        className="select-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? ''}`}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKey}
      >
        <span className="select-value">{current?.label ?? 'Choose'}</span>
        <svg className="chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden>
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <ul className="select-list" role="listbox" aria-label={label} ref={list} style={place}>
          {options.map((o, i) => (
            <li
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              className={`${i === active ? 'active' : ''} ${o.value === value ? 'chosen' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(i)}
            >
              <span className="grow">
                {o.label}
                {o.hint ? <span className="muted small"> · {o.hint}</span> : null}
              </span>
              {o.value === value ? (
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
                  <path d="M3 8.5l3.2 3L13 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
