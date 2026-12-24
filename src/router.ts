import { useEffect, useState } from 'react';

/** Pages with unsaved changes register a check here, so leaving asks first. */
let guard: (() => boolean) | null = null;
export function setLeaveGuard(fn: (() => boolean) | null) {
  guard = fn;
}
const LEAVE = 'You have changes that are not saved. Leave without saving?';
const mayLeave = () => !(guard && guard()) || window.confirm(LEAVE);

/** A link cut off in the middle of a letter can't be decoded: it is used as it is, and simply finds nothing. */
const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const read = () => window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decode);

/** Hash routes (#/book/123), which work on GitHub Pages without any server setup. */
export function useRoute(): string[] {
  const [parts, setParts] = useState(read);
  useEffect(() => {
    let current = window.location.hash;
    let undoing = false;
    const on = () => {
      if (undoing) {
        undoing = false;
        return;
      }
      // a link, the browser's back button or a typed address: ask before losing changes
      if (!mayLeave()) {
        undoing = true;
        window.location.hash = current;
        return;
      }
      guard = null;
      current = window.location.hash;
      setParts(read());
      window.scrollTo(0, 0);
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (guard && guard()) e.preventDefault();
    };
    window.addEventListener('hashchange', on);
    window.addEventListener('beforeunload', unload);
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener('beforeunload', unload);
    };
  }, []);
  return parts;
}

export function go(path: string) {
  window.location.hash = path;
}

/** True when the page open now has changes that are not saved. */
export const hasUnsaved = () => !!(guard && guard());
