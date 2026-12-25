import {
  getBook,
  getChapter,
  listAccounts,
  listBooks,
  listChapters,
  listGlossary,
  listNameGroups,
  listPublishers,
  listShelf,
  listSuggestions,
  listTagData,
  listUserRoles,
  loadAnalytics,
  type Suggestion,
} from './api';
import { freshOrFetch, prefetch } from './cache';

/** Every page's data under one key, so pages, prefetching and saves agree on what is where. */
export const keys = {
  shelf: 'shelf',
  bin: 'bin',
  book: (id: string) => `book:${id}`,
  chapter: (id: string) => `chapter:${id}`,
  glossary: 'glossary',
  tags: 'tags',
  tagUsage: 'tags:usage',
  names: 'names',
  suggestions: (f: Suggestion['status'] | 'all') => `suggestions:${f}`,
  roles: 'roles',
  accounts: 'accounts',
  analytics: (admin: boolean) => `analytics:${admin ? 'admin' : 'editor'}`,
};

export type Shelf = Awaited<ReturnType<typeof listShelf>>;
export const loadShelf = listShelf;
export const loadBookPage = async (id: string) => {
  const [book, chapters, publishers] = await Promise.all([getBook(id), listChapters(id), listPublishers()]);
  return { book, chapters, publishers };
};
export const loadChapterPage = async (bookId: string, id: string) => {
  // coming from the book's page, its details and chapter list are already here: only the text is asked for
  const [chapter, page] = await Promise.all([getChapter(id), freshOrFetch(keys.book(bookId), () => loadBookPage(bookId))]);
  return { chapter, book: page.book, siblings: page.chapters };
};
export const loadTags = () => listTagData(false).then(({ categories, tags }) => ({ categories, tags }));
export const loadTagUsage = () => listTagData(true).then((d) => ({ ...d, usage: [...d.usage] as [string, number][] }));
export const loaders = {
  glossary: listGlossary,
  names: listNameGroups,
  roles: listUserRoles,
  accounts: listAccounts,
  suggestions: (f: Suggestion['status'] | 'all') => () => listSuggestions(f),
  analytics: (admin: boolean) => async () => loadAnalytics(admin, await freshOrFetch(keys.shelf, loadShelf)),
};

let resting: ReturnType<typeof setTimeout> | undefined;
/**
 * Loads a link's page when the pointer rests on it, so the click opens it with little or no wait.
 * Passing over a list, tabbing through it or scrolling it with a finger loads nothing.
 */
export function ahead(load: () => void) {
  const rest = () => {
    clearTimeout(resting);
    resting = setTimeout(load, 120);
  };
  const cancel = () => clearTimeout(resting);
  return { onMouseEnter: rest, onMouseLeave: cancel, onFocus: rest, onBlur: cancel, onTouchStart: rest, onTouchMove: cancel };
}

/** What to load ahead for each kind of link (see `ahead`). */
export const preload = {
  book: (id: string) => {
    import('./pages/BookPage').catch(() => {});
    prefetch(keys.book(id), () => loadBookPage(id));
  },
  chapter: (bookId: string, id: string) => {
    import('./pages/ChapterPage').catch(() => {});
    prefetch(keys.chapter(id), () => loadChapterPage(bookId, id));
  },
  section: (path: string, admin: boolean) => {
    if (path === '' ) prefetch(keys.shelf, loadShelf);
    if (path === 'dictionary') prefetch(keys.glossary, loaders.glossary);
    if (path === 'tags') prefetch(keys.tagUsage, loadTagUsage);
    if (path === 'names' && admin) prefetch(keys.names, loaders.names);
    if (path === 'suggestions' && admin) prefetch(keys.suggestions('pending'), loaders.suggestions('pending'));
    if (path === 'users' && admin) {
      prefetch(keys.roles, loaders.roles);
      prefetch(keys.accounts, loaders.accounts);
    }
    if (path === 'analytics') prefetch(keys.analytics(admin), loaders.analytics(admin));
    if (path === 'bin' && admin) prefetch(keys.bin, () => listBooks(true));
  },
};
