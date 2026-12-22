import { useEffect, useState, type ReactNode } from 'react';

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
