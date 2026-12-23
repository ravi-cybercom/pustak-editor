import {
  chapterCounts,
  getBook,
  getChapter,
  listAccounts,
  listBooks,
  listChapters,
  listGlossary,
  listNameGroups,
  listPublishers,
  listSuggestions,
  listTagData,
  listUserRoles,
  loadAnalytics,
  type Suggestion,
} from './api';
import { prefetch } from './cache';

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

export type Shelf = { books: Awaited<ReturnType<typeof listBooks>>; counts: [string, number][] };
export const loadShelf = async (): Promise<Shelf> => {
  const books = await listBooks();
  return { books, counts: [...(await chapterCounts(books.map((b) => b.id)))] };
};
export const loadBookPage = async (id: string) => {
  const [book, chapters, publishers] = await Promise.all([getBook(id), listChapters(id), listPublishers()]);
  return { book, chapters, publishers };
};
export const loadChapterPage = async (bookId: string, id: string) => {
  const [chapter, book, siblings] = await Promise.all([getChapter(id), getBook(bookId), listChapters(bookId)]);
  return { chapter, book, siblings };
};
export const loadTags = () => listTagData(false).then(({ categories, tags }) => ({ categories, tags }));
export const loadTagUsage = () => listTagData(true).then((d) => ({ ...d, usage: [...d.usage] as [string, number][] }));
export const loaders = {
  glossary: listGlossary,
  names: listNameGroups,
  roles: listUserRoles,
  accounts: listAccounts,
  suggestions: (f: Suggestion['status'] | 'all') => () => listSuggestions(f),
  analytics: (admin: boolean) => () => loadAnalytics(admin),
};

/** Pointing at a link loads its page ahead, so the click opens it with no wait. */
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
