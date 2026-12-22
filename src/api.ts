import { supabase } from './supabase';
import { countWords } from './chapterParser';

export type Role = 'admin' | 'editor' | 'viewer' | null;

export interface Book {
  id: string;
  publisher_id: string | null;
  title: string;
  title_gu: string | null;
  author: string | null;
  series: string | null;
  description: string | null;
  cover_uri: string | null;
  cover_color: string | null;
  language: string;
  sort_order: number;
  source: string;
  published: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface ChapterHead {
  id: string;
  book_id: string;
  number: number;
  label: string | null;
  section: string | null;
  title: string;
  title_gu: string | null;
  word_count: number;
  updated_at: number;
}

export interface Chapter extends ChapterHead {
  body: string;
  deleted_at: number | null;
}

export interface Publisher {
  id: string;
  name: string;
  name_gu: string | null;
}

/** Someone else saved this row after it was opened here. */
export class ConflictError extends Error {
  constructor() {
    super('Someone else saved this after you opened it.');
  }
}

const fail = (e: { message?: string } | null) => {
  if (e) throw new Error(e.message ?? 'Something went wrong');
};

export const canEdit = (r: Role) => r === 'admin' || r === 'editor';

export async function myRole(): Promise<Role> {
  const rpc = await supabase.rpc('my_role');
  if (!rpc.error) return (rpc.data as Role) ?? null;
  const email = (await supabase.auth.getUser()).data.user?.email?.toLowerCase();
  if (!email) return null;
  const { data } = await supabase.from('user_roles').select('role').eq('email', email).maybeSingle();
  return (data?.role as Role) ?? null;
}

const BOOK_COLS =
  'id, publisher_id, title, title_gu, author, series, description, cover_uri, cover_color, language, sort_order, source, published, updated_at, deleted_at';
const HEAD_COLS = 'id, book_id, number, label, section, title, title_gu, word_count, updated_at';

export async function listBooks(deleted = false): Promise<Book[]> {
  let q = supabase.from('books').select(BOOK_COLS);
  q = deleted ? q.not('deleted_at', 'is', null).order('deleted_at', { ascending: false }) : q.is('deleted_at', null).order('sort_order').order('title');
  const { data, error } = await q;
  fail(error);
  return (data ?? []) as Book[];
}

/** Chapters per book (not deleted), read in pages so a big catalog is counted whole. */
export async function chapterCounts(): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('chapters').select('book_id').is('deleted_at', null).range(from, from + 999);
    fail(error);
    for (const r of data ?? []) m.set(r.book_id, (m.get(r.book_id) ?? 0) + 1);
    if (!data || data.length < 1000) break;
  }
  return m;
}

export async function getBook(id: string): Promise<Book | null> {
  const { data, error } = await supabase.from('books').select(BOOK_COLS).eq('id', id).maybeSingle();
  fail(error);
  return data as Book | null;
}

export async function listPublishers(): Promise<Publisher[]> {
  const { data, error } = await supabase.from('publishers').select('id, name, name_gu').is('deleted_at', null).order('name');
  fail(error);
  return (data ?? []) as Publisher[];
}

export async function listChapters(bookId: string): Promise<ChapterHead[]> {
  const { data, error } = await supabase.from('chapters').select(HEAD_COLS).eq('book_id', bookId).is('deleted_at', null).order('number');
  fail(error);
  return (data ?? []) as ChapterHead[];
}

export async function getChapter(id: string): Promise<Chapter | null> {
  const { data, error } = await supabase.from('chapters').select(`${HEAD_COLS}, body, deleted_at`).eq('id', id).maybeSingle();
  fail(error);
  return data as Chapter | null;
}

/** Stops a save over someone else's newer one, unless `force`. */
async function checkFresh(table: 'books' | 'chapters', id: string, openedAt: number | null, force: boolean) {
  if (force || openedAt === null) return;
  const { data, error } = await supabase.from(table).select('updated_at').eq('id', id).maybeSingle();
  fail(error);
  if (data && Number(data.updated_at) !== Number(openedAt)) throw new ConflictError();
}

/** Writes rows and checks they really changed: the database rules quietly skip rows you may not edit. */
async function write(table: 'books' | 'chapters', rows: Record<string, unknown>[]) {
  const { data, error } = await supabase.from(table).upsert(rows).select('id');
  fail(error);
  if ((data ?? []).length !== rows.length) throw new Error('This account is not allowed to change books. Ask an admin to make you an editor.');
}

export type BookInput = Omit<Book, 'updated_at' | 'deleted_at' | 'source' | 'language'> & { language?: string };

export async function saveBook(b: BookInput, openedAt: number | null, force = false): Promise<number> {
  await checkFresh('books', b.id, openedAt, force);
  const t = Date.now();
  await write('books', [
    {
      ...b,
      title: b.title.trim(),
      title_gu: b.title_gu?.trim() || null,
      author: b.author?.trim() || null,
      series: b.series?.trim() || null,
      description: b.description?.trim() || null,
      language: b.language ?? 'gu',
      source: 'admin',
      updated_at: t,
      deleted_at: null,
    },
  ]);
  return t;
}

/** Same as deleting in the app: the book and its chapters share one time, so a restore brings them back together. */
export async function deleteBook(id: string) {
  const t = Date.now();
  const { error: e1 } = await supabase.from('chapters').update({ deleted_at: t, updated_at: t }).eq('book_id', id).is('deleted_at', null);
  fail(e1);
  const { data, error } = await supabase.from('books').update({ deleted_at: t, updated_at: t }).eq('id', id).select('id');
  fail(error);
  if (!data?.length) throw new Error('Only admins can delete books.');
}

export async function restoreBook(id: string): Promise<string> {
  const { data, error } = await supabase.rpc('admin_restore_book', { p_book_id: id });
  if (error) throw new Error(/PGRST202|Could not find the function/i.test(error.message) ? 'The server needs the v1.3.1 update first.' : error.message);
  return String(data);
}

export type ChapterInput = Omit<Chapter, 'updated_at' | 'word_count' | 'deleted_at'>;

export async function saveChapter(c: ChapterInput, openedAt: number | null, force = false): Promise<number> {
  await checkFresh('chapters', c.id, openedAt, force);
  const t = Date.now();
  await write('chapters', [
    {
      ...c,
      label: c.label?.trim() || null,
      section: c.section?.trim() || null,
      title: c.title.trim(),
      title_gu: c.title_gu?.trim() || null,
      word_count: countWords(c.body),
      updated_at: t,
      deleted_at: null,
    },
  ]);
  return t;
}

export async function deleteChapter(id: string) {
  const t = Date.now();
  const { data, error } = await supabase.from('chapters').update({ deleted_at: t, updated_at: t }).eq('id', id).select('id');
  fail(error);
  if (!data?.length) throw new Error('This account is not allowed to delete chapters.');
}

/** Gives the chapters the numbers 1..N in the order given, changing only those that moved. */
export async function renumber(ordered: ChapterHead[]) {
  const t = Date.now();
  const moved = ordered.map((c, i) => ({ c, n: i + 1 })).filter(({ c, n }) => c.number !== n);
  for (const { c, n } of moved) {
    const { error } = await supabase.from('chapters').update({ number: n, updated_at: t }).eq('id', c.id);
    fail(error);
  }
}

export async function uploadCover(bookId: string, file: File): Promise<string> {
  const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase().slice(0, 4);
  const path = `${bookId}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('covers').upload(path, file, { contentType: file.type || 'image/jpeg', upsert: true });
  fail(error);
  return supabase.storage.from('covers').getPublicUrl(path).data.publicUrl;
}

export const newId = () => crypto.randomUUID();

/** A picture for inside a chapter: returns its public link, for a ![caption](link) line. */
export async function uploadChapterImage(file: File): Promise<string> {
  const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase().slice(0, 4);
  const path = `images/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from('covers').upload(path, file, { contentType: file.type || 'image/jpeg', upsert: true });
  fail(error);
  return supabase.storage.from('covers').getPublicUrl(path).data.publicUrl;
}
