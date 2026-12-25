import { Component, type ReactNode } from 'react';

/**
 * Keeps the header and a way out when a page can't be shown, instead of a blank screen. The usual cause
 * is a new version of the website: a tab opened before it asks for files that are no longer there.
 */
export class PageGuard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const missingFile = /dynamically imported module|importing a module|module script/i.test(error.message);
    return (
      <section className="card">
        <h1>This page could not open</h1>
        <p className="muted">
          {missingFile ? 'The website was updated since you opened it, or the connection dropped. Reload to go on.' : `Something went wrong: ${error.message}`}
        </p>
        <button className="btn primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </section>
    );
  }
}
