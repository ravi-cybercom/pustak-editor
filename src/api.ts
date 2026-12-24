import { supabase } from './supabase';
import { countWords } from './chapterParser';
import { noteText } from './noteImages';
import { normalizeForSearch } from './phonetic';
import { applyCorrection } from './suggestedEdit';
import { aliasesWithMode, modeOfAliases, realAliases, type GlossaryMode } from './glossaryMatch';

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
  /** 0 = draft, seen only by admins and editors. Missing before the v1.5 server update. */
  published?: number;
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

/** The server answers "none" for someone who signed up but was not approved. */
const asRole = (v: unknown): Role => (v === 'admin' || v === 'editor' || v === 'viewer' ? v : null);

const ROLE_KEY = 'pustak-editor-role';
export function cachedRole(email: string): Role | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(ROLE_KEY) ?? 'null') as { email: string; role: Role } | null;
    return v && v.email === email ? asRole(v.role) : undefined;
  } catch {
    return undefined;
  }
}
export function rememberRole(email: string, role: Role) {
  localStorage.setItem(ROLE_KEY, JSON.stringify({ email, role }));
}

export function forgetRole() {
  localStorage.removeItem(ROLE_KEY);
}

/** This account's role; null when it has none. Throws when the cloud can't be asked, which is not the same thing. */
export async function myRole(): Promise<Role> {
  const rpc = await supabase.rpc('my_role');
  if (!rpc.error) return asRole(rpc.data);
  if (rpc.error.code !== 'PGRST202') fail(rpc.error);
  const { data: me, error: e1 } = await supabase.auth.getUser();
  fail(e1);
  const { data, error } = await supabase.from('user_roles').select('role').eq('email', me.user?.email?.toLowerCase() ?? '').maybeSingle();
  fail(error);
  return asRole(data?.role);
}

const BOOK_COLS =
  'id, publisher_id, title, title_gu, author, series, description, cover_uri, cover_color, language, sort_order, source, published, updated_at, deleted_at';
const HEAD_BASE = 'id, book_id, number, label, section, title, title_gu, word_count, updated_at';
let HEAD_COLS = `${HEAD_BASE}, published`;
/** Whether the server has had the v1.5 update (draft chapters, activity log). Learned on first use. */
export let draftsReady = true;
const missingColumn = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42703' || /column .*published.* does not exist/i.test(e.message ?? ''));
let probed: Promise<boolean> | null = null;
/** Finds out once whether the server has the draft column (v1.5 update). */
export function probeDrafts(): Promise<boolean> {
  probed ??= (async () => {
    const { error } = await supabase.from('chapters').select('published').limit(1);
    if (missingColumn(error)) {
      draftsReady = false;
      HEAD_COLS = HEAD_BASE;
    } else fail(error);
    return draftsReady;
  })().catch((e) => {
    // no answer is not an answer: ask again next time
    probed = null;
    throw e;
  });
  return probed;
}
/** Runs a chapter read; before the v1.5 server update it reads again without the draft column. */
async function readChapters<T>(run: (cols: string) => PromiseLike<{ data: T; error: { code?: string; message?: string } | null }>): Promise<T> {
  let r = await run(HEAD_COLS);
  if (missingColumn(r.error)) {
    draftsReady = false;
    HEAD_COLS = HEAD_BASE;
    r = await run(HEAD_COLS);
  }
  fail(r.error);
  return r.data;
}

export async function listBooks(deleted = false): Promise<Book[]> {
  let q = supabase.from('books').select(BOOK_COLS);
  q = deleted ? q.not('deleted_at', 'is', null).order('deleted_at', { ascending: false }) : q.is('deleted_at', null).order('sort_order').order('title');
  const { data, error } = await q;
  fail(error);
  return (data ?? []) as Book[];
}

/** The books on the shelf with how many chapters each has, in one request. */
export async function listShelf(): Promise<{ books: Book[]; counts: [string, number][] }> {
  const { data, error } = await supabase
    .from('books')
    .select(`${BOOK_COLS}, chapters(count)`)
    .is('deleted_at', null)
    .is('chapters.deleted_at', null)
    .order('sort_order')
    .order('title');
  if (error) {
    // a server that can't count inside the list: the list first, then one count per book
    const books = await listBooks();
    return { books, counts: [...(await chapterCounts(books.map((b) => b.id)))] };
  }
  const rows = (data ?? []) as unknown as (Book & { chapters: { count: number }[] })[];
  return { books: rows.map(({ chapters: _c, ...b }) => b), counts: rows.map((r) => [r.id, r.chapters[0]?.count ?? 0]) };
}

/** Chapters per book (not deleted), with one small count request per book. */
async function chapterCounts(bookIds: string[]): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  await Promise.all(
    bookIds.map(async (id) => {
      const { count, error } = await supabase.from('chapters').select('id', { count: 'exact', head: true }).eq('book_id', id).is('deleted_at', null);
      fail(error);
      m.set(id, count ?? 0);
    }),
  );
  return m;
}

// an older copy of the books list (before the shared cache) is no longer used
try {
  localStorage.removeItem('pustak-editor-shelf');
} catch {
  /* no storage */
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
  const out: ChapterHead[] = [];
  // the server sends at most 1000 rows at a time; the id settles the order of chapters that share a number
  for (let from = 0; ; from += 1000) {
    const data = await readChapters((cols) =>
      supabase.from('chapters').select(cols).eq('book_id', bookId).is('deleted_at', null).order('number').order('id').range(from, from + 999),
    );
    const rows = (data ?? []) as unknown as ChapterHead[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

export async function getChapter(id: string): Promise<Chapter | null> {
  const data = await readChapters((cols) => supabase.from('chapters').select(`${cols}, body, deleted_at`).eq('id', id).maybeSingle());
  return data as unknown as Chapter | null;
}

/** Every chapter of a book with its text, in order: for the health check and export. */
export async function listChapterBodies(bookId: string): Promise<Chapter[]> {
  const out: Chapter[] = [];
  for (let from = 0; ; from += 200) {
    const data = await readChapters((cols) =>
      supabase.from('chapters').select(`${cols}, body, deleted_at`).eq('book_id', bookId).is('deleted_at', null).order('number').order('id').range(from, from + 199),
    );
    const rows = (data ?? []) as unknown as Chapter[];
    out.push(...rows);
    if (rows.length < 200) return out;
  }
}

/** Marks chapters as drafts (hidden from readers) or published. */
export async function setChaptersPublished(ids: string[], published: boolean) {
  if (!draftsReady) throw new Error('Drafts need the v1.5 server update first.');
  const t = Date.now();
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    const { data, error } = await supabase.from('chapters').update({ published: published ? 1 : 0, updated_at: t }).in('id', part).select('id');
    fail(error);
    if ((data ?? []).length !== part.length) throw new Error('This account is not allowed to change chapters.');
  }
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
  // the book first: if that is refused, no chapter has been touched
  const { data, error } = await supabase.from('books').update({ deleted_at: t, updated_at: t }).eq('id', id).is('deleted_at', null).select('id');
  fail(error);
  if (!data?.length) throw new Error('This book could not be deleted. It may already be in the recycle bin, or this account may not delete books.');
  const { error: e1 } = await supabase.from('chapters').update({ deleted_at: t, updated_at: t }).eq('book_id', id).is('deleted_at', null);
  fail(e1);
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
  // before the v1.5 server update there is no draft column to send
  const { published, ...rest } = c;
  await write('chapters', [
    {
      ...rest,
      ...(draftsReady && published !== undefined ? { published } : {}),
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

/** Brings a deleted chapter back as it was. */
export async function restoreChapter(id: string) {
  const { data, error } = await supabase.from('chapters').update({ deleted_at: null, updated_at: Date.now() }).eq('id', id).select('id');
  fail(error);
  if (!data?.length) throw new Error('This account is not allowed to change chapters.');
}

/** Gives the chapters the numbers 1..N in the order given, changing only those that moved. */
export async function renumber(ordered: ChapterHead[]) {
  const t = Date.now();
  const moved = ordered.map((c, i) => ({ c, n: i + 1 })).filter(({ c, n }) => c.number !== n);
  for (let i = 0; i < moved.length; i += 8) {
    await Promise.all(
      moved.slice(i, i + 8).map(async ({ c, n }) => {
        const { data, error } = await supabase.from('chapters').update({ number: n, updated_at: t }).eq('id', c.id).select('id');
        fail(error);
        if (!data?.length) throw new Error('This account is not allowed to change chapters.');
      }),
    );
  }
}

const IMAGE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
/** Only real pictures go up (never a web page or script dressed as one), at most 8 MB. */
function checkImage(file: File): { ext: string; type: string } {
  const ext = IMAGE_TYPES[file.type];
  if (!ext) throw new Error('Choose a JPG, PNG, WebP or GIF picture.');
  if (file.size > 8 * 1024 * 1024) throw new Error('That picture is larger than 8 MB. Choose a smaller one.');
  return { ext, type: file.type };
}

export async function uploadCover(bookId: string, file: File): Promise<string> {
  const { ext, type } = checkImage(file);
  const path = `${bookId.replace(/[^a-zA-Z0-9-]/g, '')}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('covers').upload(path, file, { contentType: type, upsert: false });
  fail(error);
  return supabase.storage.from('covers').getPublicUrl(path).data.publicUrl;
}

export const newId = () => crypto.randomUUID();

/** A picture for inside a chapter: returns its public link, for a ![caption](link) line. */
export async function uploadChapterImage(file: File): Promise<string> {
  const { ext, type } = checkImage(file);
  const path = `images/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  const { error } = await supabase.storage.from('covers').upload(path, file, { contentType: type, upsert: false });
  fail(error);
  return supabase.storage.from('covers').getPublicUrl(path).data.publicUrl;
}

// ======================================================================= admin tools

/** A clearer message for the database's "already exists" refusals. */
function friendly(e: { message?: string; code?: string } | null, dup: string) {
  if (!e) return;
  if (e.code === '23505' || /duplicate key/i.test(e.message ?? '')) throw new Error(dup);
  fail(e);
}
const clean = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ');

/** Reads every row of a table (in pages of 1000), not deleted, ordered; the id settles ties, so no row is missed or read twice. */
async function readAll<T>(table: string, cols: string, order: string): Promise<T[]> {
  const page = async (from: number, count?: 'exact') => {
    const r = await supabase.from(table).select(cols, { count }).is('deleted_at', null).order(order).order('id').range(from, from + 999);
    fail(r.error);
    return { rows: (r.data ?? []) as T[], total: r.count ?? 0 };
  };
  // the first page says how many rows there are; the others then come side by side
  const first = await page(0, 'exact');
  const starts: number[] = [];
  for (let from = 1000; from < first.total; from += 1000) starts.push(from);
  const rest = await Promise.all(starts.map((from) => page(from)));
  return [first, ...rest].flatMap((p) => p.rows);
}

// ---- dictionary (the glossary: words, people, places... that a chapter word can open)
export const GLOSSARY_TYPES = [
  ['word', 'Word', 'શબ્દ'],
  ['person', 'Person', 'વ્યક્તિ'],
  ['place', 'Place', 'સ્થળ'],
  ['shastra', 'Scripture', 'શાસ્ત્ર'],
  ['shlok', 'Shlok', 'શ્લોક'],
  ['incident', 'Incident', 'પ્રસંગ'],
  ['analogy', 'Analogy', 'દૃષ્ટાંત'],
  ['other', 'Other', 'અન્ય'],
] as const;
export type GlossaryType = (typeof GLOSSARY_TYPES)[number][0];

export interface GlossaryEntry {
  id: string;
  type: GlossaryType;
  term: string;
  term_latin: string | null;
  aliases: string;
  search_keys: string;
  body: string;
  updated_at: number;
}

export const parseAliases = (json: string): string[] => {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

export const listGlossary = () => readAll<GlossaryEntry>('glossary', 'id, type, term, term_latin, aliases, search_keys, body, updated_at', 'term');

/** Same rules as the app: an id from the Latin letters of the term (chapters point at it as {g:id}). */
function newGlossaryId(term: string) {
  const latin = term.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
  return `${latin.length >= 3 ? latin : 'g'}-${crypto.randomUUID().slice(0, 6)}`;
}

/** How the entry's word may change in chapter text, and its other spellings without the mark. */
export const entryMode = (e: { aliases: string }): GlossaryMode => modeOfAliases(parseAliases(e.aliases));
export const entryAliases = (e: { aliases: string }): string[] => realAliases(parseAliases(e.aliases));

export async function saveGlossaryEntry(input: {
  id?: string;
  type: GlossaryType;
  term: string;
  term_latin: string;
  aliases: string[];
  body: string;
  mode: GlossaryMode;
}): Promise<string> {
  const term = clean(input.term);
  if (!term) throw new Error('Type the word or name first.');
  const spellings = realAliases(Array.from(new Set(input.aliases.map(clean).filter((a) => a && a !== term))));
  const aliases = aliasesWithMode(spellings, input.mode);
  const keys = Array.from(new Set([term, ...spellings].map(normalizeForSearch).filter(Boolean)));
  const id = input.id ?? newGlossaryId(term);
  const t = Date.now();
  const body = input.body.normalize('NFC').trim();
  const { error } = await supabase.from('glossary').upsert({
    id,
    type: input.type,
    term,
    term_latin: input.term_latin.trim() || null,
    aliases: JSON.stringify(aliases),
    search_keys: keys.length ? `|${keys.join('|')}|` : '',
    body,
    updated_at: t,
    deleted_at: null,
  });
  fail(error);
  // older app versions read only the dictionary table: a Word is kept there too, anything else is removed
  if (input.type === 'word') {
    const { error: e2 } = await supabase
      .from('dictionary')
      .upsert({ id, word: term, normalized: normalizeForSearch(term), meaning: noteText(body) || body, updated_at: t, deleted_at: null });
    fail(e2);
  } else {
    const { error: e2 } = await supabase.from('dictionary').update({ deleted_at: t, updated_at: t }).eq('id', id).is('deleted_at', null);
    fail(e2);
  }
  return id;
}

export async function deleteGlossaryEntry(id: string) {
  const t = Date.now();
  const { error } = await supabase.from('glossary').update({ deleted_at: t, updated_at: t }).eq('id', id);
  fail(error);
  const { error: e2 } = await supabase.from('dictionary').update({ deleted_at: t, updated_at: t }).eq('id', id).is('deleted_at', null);
  fail(e2);
}

// ---- tags
export interface TagCategory {
  id: string;
  name: string;
  sort_order: number;
}
export interface Tag {
  id: string;
  category_id: string | null;
  name: string;
  sort_order: number;
}

/** Categories and tags; with `usage`, also how many chapters use each tag. */
export async function listTagData(usage = true): Promise<{ categories: TagCategory[]; tags: Tag[]; usage: Map<string, number> }> {
  const [categories, tags, counts] = await Promise.all([
    readAll<TagCategory>('tag_categories', 'id, name, sort_order', 'sort_order'),
    readAll<Tag>('tags', 'id, category_id, name, sort_order', 'name'),
    usage ? tagUsage() : Promise.resolve(new Map<string, number>()),
  ]);
  return { categories, tags, usage: counts };
}

/** How many chapters use each tag, counted by the server. */
async function tagUsage(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('tags').select('id, chapter_tags(count)').is('deleted_at', null).is('chapter_tags.deleted_at', null).order('id').range(from, from + 999);
    if (error) break;
    const rows = data as unknown as { id: string; chapter_tags: { count: number }[] }[];
    rows.forEach((r) => counts.set(r.id, r.chapter_tags[0]?.count ?? 0));
    if (rows.length < 1000) return counts;
  }
  // a server that can't count inside the list: read every link
  counts.clear();
  (await readAll<{ tag_id: string }>('chapter_tags', 'tag_id', 'tag_id')).forEach((u) => counts.set(u.tag_id, (counts.get(u.tag_id) ?? 0) + 1));
  return counts;
}

export async function saveCategory(c: { id?: string; name: string; sort_order?: number }) {
  const name = clean(c.name);
  if (!name) throw new Error('Enter a category name.');
  const { error } = await supabase.from('tag_categories').upsert({ id: c.id ?? newId(), name, sort_order: c.sort_order ?? 0, updated_at: Date.now(), deleted_at: null });
  friendly(error, `There is already a category called "${name}".`);
}

/** Deletes a category; its tags stay, without a category (as in the app). */
export async function deleteCategory(id: string) {
  const t = Date.now();
  const { error: e1 } = await supabase.from('tags').update({ category_id: null, updated_at: t }).eq('category_id', id).is('deleted_at', null);
  fail(e1);
  const { error } = await supabase.from('tag_categories').update({ deleted_at: t, updated_at: t }).eq('id', id);
  fail(error);
}

export async function saveTag(tag: { id?: string; name: string; category_id: string | null; sort_order?: number }) {
  const name = clean(tag.name);
  if (!name) throw new Error('Enter a tag name.');
  const { error } = await supabase
    .from('tags')
    .upsert({ id: tag.id ?? newId(), name, category_id: tag.category_id, sort_order: tag.sort_order ?? 0, updated_at: Date.now(), deleted_at: null });
  friendly(error, `"${name}" already exists in this category.`);
}

/** Deletes a tag and takes it off every chapter. */
export async function deleteTag(id: string) {
  const t = Date.now();
  const { error: e1 } = await supabase.from('chapter_tags').update({ deleted_at: t, updated_at: t }).eq('tag_id', id).is('deleted_at', null);
  fail(e1);
  const { error } = await supabase.from('tags').update({ deleted_at: t, updated_at: t }).eq('id', id);
  fail(error);
}

export async function chapterTagIds(chapterId: string): Promise<string[]> {
  const { data, error } = await supabase.from('chapter_tags').select('tag_id').eq('chapter_id', chapterId).is('deleted_at', null);
  fail(error);
  return (data ?? []).map((r) => r.tag_id as string);
}

/** Makes a chapter's tags exactly `tagIds`. Rows keep the id "<chapter>:<tag>", as in the app. */
export async function setChapterTags(chapterId: string, bookId: string, tagIds: string[]) {
  const { data, error } = await supabase.from('chapter_tags').select('id, tag_id, deleted_at').eq('chapter_id', chapterId);
  fail(error);
  const t = Date.now();
  const want = new Set(tagIds);
  const rows: Record<string, unknown>[] = [];
  for (const r of data ?? []) {
    const keep = want.has(r.tag_id);
    if (keep && r.deleted_at) rows.push({ id: r.id, chapter_id: chapterId, tag_id: r.tag_id, book_id: bookId, updated_at: t, deleted_at: null });
    if (!keep && !r.deleted_at) rows.push({ id: r.id, chapter_id: chapterId, tag_id: r.tag_id, book_id: bookId, updated_at: t, deleted_at: t });
    want.delete(r.tag_id);
  }
  for (const tagId of want) rows.push({ id: `${chapterId}:${tagId}`, chapter_id: chapterId, tag_id: tagId, book_id: bookId, updated_at: t, deleted_at: null });
  if (!rows.length) return;
  const { error: e2 } = await supabase.from('chapter_tags').upsert(rows);
  fail(e2);
}

// ---- search names
export interface NameAlias {
  id: string;
  group_id: string;
  alias: string;
  normalized: string;
}
export interface NameGroup {
  id: string;
  primary_name: string;
  aliases: NameAlias[];
}

export async function listNameGroups(): Promise<NameGroup[]> {
  const [groups, aliases] = await Promise.all([
    readAll<Omit<NameGroup, 'aliases'>>('name_groups', 'id, primary_name', 'primary_name'),
    readAll<NameAlias>('name_aliases', 'id, group_id, alias, normalized', 'alias'),
  ]);
  const by = new Map<string, NameAlias[]>();
  aliases.forEach((a) => by.set(a.group_id, [...(by.get(a.group_id) ?? []), a]));
  return groups.map((g) => ({ ...g, aliases: by.get(g.id) ?? [] }));
}

/** Who already uses this name (as a main name or another name), other than the row being changed. */
function nameOwner(groups: NameGroup[], n: string, except: { groupId?: string; aliasId?: string }): string | null {
  for (const g of groups) {
    if (g.id !== except.groupId && normalizeForSearch(g.primary_name) === n) return g.primary_name;
    for (const a of g.aliases) if (a.id !== except.aliasId && a.normalized === n) return g.primary_name;
  }
  return null;
}

export async function saveNameGroup(groups: NameGroup[], input: { id?: string; primary_name: string }) {
  const name = clean(input.primary_name);
  const n = normalizeForSearch(name);
  if (!n) throw new Error('Enter a name.');
  const used = nameOwner(groups, n, { groupId: input.id });
  if (used) throw new Error(`"${name}" is already used by ${used}.`);
  let id = input.id;
  if (!id) {
    // a deleted name typed again comes back with its old id, as in the app
    const { data } = await supabase.from('name_groups').select('id, primary_name').not('deleted_at', 'is', null);
    id = (data ?? []).find((g) => normalizeForSearch(g.primary_name) === n)?.id ?? newId();
  }
  const { error } = await supabase.from('name_groups').upsert({ id, primary_name: name, updated_at: Date.now(), deleted_at: null });
  friendly(error, `"${name}" is already in the list.`);
}

export async function deleteNameGroup(id: string) {
  const t = Date.now();
  const { error: e1 } = await supabase.from('name_aliases').update({ deleted_at: t, updated_at: t }).eq('group_id', id).is('deleted_at', null);
  fail(e1);
  const { error } = await supabase.from('name_groups').update({ deleted_at: t, updated_at: t }).eq('id', id);
  fail(error);
}

export async function saveAlias(groups: NameGroup[], input: { id?: string; group_id: string; alias: string }) {
  const alias = clean(input.alias);
  const n = normalizeForSearch(alias);
  if (!n) throw new Error('Enter the other name.');
  const used = nameOwner(groups, n, { aliasId: input.id });
  if (used) throw new Error(`"${alias}" is already used by ${used}.`);
  let id = input.id;
  if (!id) {
    const { data } = await supabase.from('name_aliases').select('id').eq('normalized', n).not('deleted_at', 'is', null).limit(1);
    id = data?.[0]?.id ?? newId();
  }
  const { error } = await supabase.from('name_aliases').upsert({ id, group_id: input.group_id, alias, normalized: n, updated_at: Date.now(), deleted_at: null });
  friendly(error, `"${alias}" is already in the list.`);
}

export async function deleteAlias(id: string) {
  const t = Date.now();
  const { error } = await supabase.from('name_aliases').update({ deleted_at: t, updated_at: t }).eq('id', id);
  fail(error);
}

// ---- suggested edits
export interface Suggestion {
  id: string;
  book_id: string;
  chapter_id: string;
  book_title: string | null;
  chapter_title: string | null;
  block_index: number | null;
  original: string;
  suggestion: string;
  comment: string | null;
  user_email: string;
  status: 'pending' | 'accepted' | 'rejected';
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export async function listSuggestions(status: Suggestion['status'] | 'all'): Promise<Suggestion[]> {
  let q = supabase.from('suggested_edits').select('*').order('created_at', { ascending: false }).limit(300);
  if (status !== 'all') q = q.eq('status', status);
  const { data, error } = await q;
  fail(error);
  return (data ?? []) as Suggestion[];
}

export async function reviewSuggestion(id: string, status: Suggestion['status'], note: string) {
  const email = (await supabase.auth.getUser()).data.user?.email ?? null;
  const { error } = await supabase
    .from('suggested_edits')
    .update({ status, review_note: note.trim() || null, reviewed_by: status === 'pending' ? null : email, reviewed_at: status === 'pending' ? null : new Date().toISOString() })
    .eq('id', id);
  fail(error);
}

export async function deleteSuggestion(id: string) {
  const { error } = await supabase.from('suggested_edits').delete().eq('id', id);
  fail(error);
}

/** Puts the reader's correction into the chapter in the cloud. */
export async function applySuggestion(s: Suggestion): Promise<'applied' | 'not-found' | 'no-chapter'> {
  const ch = await getChapter(s.chapter_id);
  if (!ch || ch.deleted_at) return 'no-chapter';
  const body = applyCorrection(ch.body, s.block_index, s.original, s.suggestion);
  if (body === null) return 'not-found';
  const { word_count: _w, updated_at, deleted_at: _d, ...rest } = ch;
  await saveChapter({ ...rest, body }, updated_at);
  return 'applied';
}

export async function pendingSuggestionCount(): Promise<number> {
  const { count } = await supabase.from('suggested_edits').select('id', { count: 'exact', head: true }).eq('status', 'pending');
  return count ?? 0;
}

// ---- import a book from a .txt, .md or .json file
export interface ImportedBook {
  title: string;
  title_gu?: string;
  author?: string;
  series?: string;
  description?: string;
  chapters: { title: string; title_gu?: string; section?: string; label?: string; body: string; draft?: boolean }[];
}

/** Same format as the app: "# " starts a chapter, "## " stays a heading, a first line "Title: ..." names the book. */
export function parseBookText(text: string, fileName: string): ImportedBook {
  if (/\.json$/i.test(fileName)) {
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error('This file is not valid JSON, so it cannot be read.');
    }
    // whatever the file holds, only text goes on from here: a number or a missing title must not stop an import halfway
    const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : undefined);
    const title = str(raw?.title) || str(raw?.titleGu ?? raw?.title_gu);
    if (!title || !Array.isArray(raw.chapters)) throw new Error('The JSON file needs "title" and "chapters".');
    return {
      title,
      title_gu: str(raw.titleGu ?? raw.title_gu),
      author: str(raw.author),
      series: str(raw.series),
      description: str(raw.description),
      chapters: raw.chapters
        .filter((c: unknown) => !!c && typeof c === 'object')
        .map((c: Record<string, unknown>, i: number) => {
          const gu = str(c.titleGu ?? c.title_gu);
          return { title: str(c.title)?.trim() || gu?.trim() || `Chapter ${i + 1}`, title_gu: gu, section: str(c.section), label: str(c.label), body: str(c.body) ?? '', draft: c.draft === true };
        }),
    };
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let title = fileName.replace(/\.[^.]+$/, '');
  if (/^title:/i.test(lines[0] ?? '')) title = lines.shift()!.replace(/^title:\s*/i, '').trim();
  const chapters: ImportedBook['chapters'] = [];
  let cur: { title: string; body: string[] } | null = null;
  for (const l of lines) {
    if (/^#\s+/.test(l)) {
      if (cur) chapters.push({ title: cur.title, body: cur.body.join('\n').trim() });
      cur = { title: l.replace(/^#\s+/, '').trim(), body: [] };
    } else {
      // empty lines above the first chapter are not a chapter
      if (!cur && !l.trim()) continue;
      if (!cur) cur = { title: 'Chapter 1', body: [] };
      cur.body.push(l);
    }
  }
  if (cur) chapters.push({ title: cur.title, body: cur.body.join('\n').trim() });
  return { title, chapters: chapters.filter((c) => c.title || c.body) };
}

export async function importBook(b: ImportedBook, onProgress?: (done: number, total: number) => void, drafts = false): Promise<string> {
  await probeDrafts();
  const id = newId();
  await saveBook(
    { id, publisher_id: null, title: b.title, title_gu: b.title_gu ?? null, author: b.author ?? null, series: b.series ?? null, description: b.description ?? null, cover_uri: null, cover_color: '#7C2D12', sort_order: 0, published: 1 },
    null,
  );
  const t = Date.now();
  const rows = b.chapters.map((c, i) => ({
    id: newId(),
    book_id: id,
    number: i + 1,
    label: c.label ?? String(i + 1),
    section: c.section?.trim() || null,
    title: c.title.trim() || `Chapter ${i + 1}`,
    title_gu: c.title_gu?.trim() || null,
    body: c.body,
    word_count: countWords(c.body),
    updated_at: t,
    deleted_at: null,
    ...(draftsReady ? { published: drafts || c.draft ? 0 : 1 } : {}),
  }));
  // sent in parts of at most 20 chapters or about 400 KB, so long chapters never make one request too big
  let done = 0;
  let part: typeof rows = [];
  let size = 0;
  const flush = async () => {
    if (!part.length) return;
    await write('chapters', part);
    done += part.length;
    onProgress?.(done, rows.length);
    part = [];
    size = 0;
  };
  for (const r of rows) {
    const n = new Blob([r.body]).size;
    if (part.length && (part.length >= 20 || size + n > 400_000)) await flush();
    part.push(r);
    size += n;
  }
  await flush();
  return id;
}

/** Puts many chapters in one section at once; an empty name takes them out of their section. */
export async function setChaptersSection(ids: string[], section: string) {
  if (!ids.length) return;
  const value = section.trim() || null;
  const t = Date.now();
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200);
    const { data, error } = await supabase.from('chapters').update({ section: value, updated_at: t }).in('id', part).select('id');
    fail(error);
    if ((data ?? []).length !== part.length) throw new Error('This account is not allowed to change chapters.');
  }
}

// ---- users and roles (admins)
export type UserRole = 'admin' | 'editor' | 'viewer';
export interface RoleRow {
  email: string;
  role: UserRole;
  name: string | null;
  updated_at: string;
}
export interface Account {
  email: string;
  created_at: string;
  last_sign_in_at: string | null;
}

export async function listUserRoles(): Promise<RoleRow[]> {
  const { data, error } = await supabase.from('user_roles').select('email, role, name, updated_at').order('email');
  fail(error);
  return (data ?? []) as RoleRow[];
}

export async function listAccounts(): Promise<Account[]> {
  const { data, error } = await supabase.rpc('admin_list_accounts');
  fail(error);
  return (data ?? []) as Account[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export async function saveUserRole(row: { email: string; role: UserRole; name: string }) {
  const email = row.email.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new Error('Enter a full email address.');
  const { error } = await supabase.from('user_roles').upsert({ email, role: row.role, name: row.name.trim() || null });
  if (error && /At least one admin/i.test(error.message)) throw new Error('There has to be at least one admin.');
  fail(error);
}

/** Takes away the person's role: they can no longer read or edit, but their account stays. */
export async function removeUserRole(email: string) {
  const { error } = await supabase.from('user_roles').delete().eq('email', email);
  if (error && /At least one admin/i.test(error.message)) throw new Error('There has to be at least one admin.');
  fail(error);
}

/** Removes the role and deletes the sign-in account for good. */
export async function deleteUserAccount(email: string) {
  const { error } = await supabase.rpc('admin_delete_user', { target_email: email });
  if (error && /yourself/i.test(error.message)) throw new Error('You cannot delete your own account.');
  if (error && /At least one admin/i.test(error.message)) throw new Error('There has to be at least one admin.');
  fail(error);
}

// ---- analytics: what the cloud knows. Reading time and opens stay on each phone and are not here.
export interface Analytics {
  books: { total: number; hidden: number; deleted: number };
  chapters: number;
  perBook: { id: string; title: string; chapters: number }[];
  tags: { total: number; categories: number; top: { name: string; n: number }[]; chaptersTagged: number };
  dictionary: { total: number; byType: Record<string, number> };
  names: { groups: number; aliases: number };
  suggestions: { pending: number; accepted: number; rejected: number } | null;
  users: { roles: Record<string, number>; accounts: number; waiting: number; active7: number; active30: number; neverSignedIn: number } | null;
}

/** How many rows a query finds, without reading them. */
async function countOf(q: PromiseLike<{ count: number | null; error: { message?: string } | null }>): Promise<number> {
  const { count, error } = await q;
  fail(error);
  return count ?? 0;
}

/** Counts only: no chapter text, meanings or titles are read for it. */
export async function loadAnalytics(admin: boolean, shelf: { books: Book[]; counts: [string, number][] }): Promise<Analytics> {
  const { books } = shelf;
  const suggestionCount = (status: Suggestion['status']) => countOf(supabase.from('suggested_edits').select('id', { count: 'exact', head: true }).eq('status', status));
  const [deleted, tagData, links, words, names, suggestions, people] = await Promise.all([
    countOf(supabase.from('books').select('id', { count: 'exact', head: true }).not('deleted_at', 'is', null)),
    listTagData(),
    readAll<{ chapter_id: string }>('chapter_tags', 'chapter_id', 'id'),
    readAll<{ type: string }>('glossary', 'type', 'id'),
    admin ? listNameGroups() : Promise.resolve([] as NameGroup[]),
    admin ? Promise.all([suggestionCount('pending'), suggestionCount('accepted'), suggestionCount('rejected')]) : null,
    admin ? Promise.all([listUserRoles(), listAccounts().catch(() => [] as Account[])]) : null,
  ]);
  const chapters = new Map(shelf.counts);
  const perBook = books.map((b) => ({ id: b.id, title: b.title_gu || b.title, chapters: chapters.get(b.id) ?? 0 }));
  const byName = new Map(tagData.tags.map((t) => [t.id, t.name]));
  const top = [...tagData.usage.entries()]
    .filter(([id, n]) => n && byName.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([id, n]) => ({ name: byName.get(id)!, n }));
  const byType: Record<string, number> = {};
  words.forEach((g) => (byType[g.type] = (byType[g.type] ?? 0) + 1));

  let users: Analytics['users'] = null;
  if (people) {
    const [roles, accounts] = people;
    const roleCount: Record<string, number> = {};
    roles.forEach((r) => (roleCount[r.role] = (roleCount[r.role] ?? 0) + 1));
    const withRole = new Set(roles.map((r) => r.email));
    const now = Date.now();
    const seen = (a: Account, days: number) => !!a.last_sign_in_at && now - new Date(a.last_sign_in_at).getTime() < days * 86400_000;
    users = {
      roles: roleCount,
      accounts: accounts.length,
      waiting: accounts.filter((a) => a.email && !withRole.has(a.email)).length,
      active7: accounts.filter((a) => seen(a, 7)).length,
      active30: accounts.filter((a) => seen(a, 30)).length,
      neverSignedIn: roles.filter((r) => !accounts.some((a) => a.email === r.email)).length,
    };
  }
  return {
    books: { total: books.length, hidden: books.filter((b) => !b.published).length, deleted },
    chapters: perBook.reduce((n, b) => n + b.chapters, 0),
    perBook,
    tags: { total: tagData.tags.length, categories: tagData.categories.length, top, chaptersTagged: new Set(links.map((t) => t.chapter_id)).size },
    dictionary: { total: words.length, byType },
    names: { groups: names.length, aliases: names.reduce((n, g) => n + g.aliases.length, 0) },
    suggestions: suggestions && { pending: suggestions[0], accepted: suggestions[1], rejected: suggestions[2] },
    users,
  };
}

// ---------------------------------------------------------------- find and replace

export interface FoundChapter {
  id: string;
  book_id: string;
  number: number;
  label: string | null;
  title: string;
  title_gu: string | null;
  body: string;
  updated_at: number;
}

/**
 * Chapters whose text or title contains the words (ignoring case), in one book or all books.
 * The exact matching (whole words, case) is done afterwards on these.
 */
export async function findInChapters(find: string, bookId: string | null): Promise<FoundChapter[]> {
  const like = `%${find.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  const cols = 'id, book_id, number, label, title, title_gu, body, updated_at';
  const found = new Map<string, FoundChapter>();
  await Promise.all(
    (['body', 'title', 'title_gu'] as const).map(async (col) => {
      for (let from = 0; ; from += 500) {
        let q = supabase.from('chapters').select(cols).is('deleted_at', null).ilike(col, like);
        if (bookId) q = q.eq('book_id', bookId);
        const { data, error } = await q.order('id').range(from, from + 499);
        fail(error);
        for (const r of (data ?? []) as FoundChapter[]) found.set(r.id, r);
        if ((data ?? []).length < 500) break;
      }
    }),
  );
  return [...found.values()].sort((a, b) => a.book_id.localeCompare(b.book_id) || a.number - b.number);
}

/** Saves a replaced title and text, unless someone saved the chapter since it was searched. */
export async function saveReplaced(c: FoundChapter, patch: { title: string; title_gu: string | null; body: string }) {
  await checkFresh('chapters', c.id, c.updated_at, false);
  const t = Date.now();
  const { data, error } = await supabase
    .from('chapters')
    .update({ ...patch, word_count: countWords(patch.body), updated_at: t })
    .eq('id', c.id)
    .select('id');
  fail(error);
  if (!data?.length) throw new Error('This account is not allowed to change chapters.');
  return t;
}

// ---------------------------------------------------------------- activity log

export interface Activity {
  id: number;
  at: string;
  email: string | null;
  action: 'added' | 'edited' | 'deleted' | 'restored';
  kind: string;
  item_id: string | null;
  book_id: string | null;
  label: string | null;
}

/** The latest lines of the activity log, newest first. null when the server has not had the v1.5 update. */
export async function listActivity(opts: { before?: number; email?: string; kind?: string; bookId?: string; limit?: number } = {}): Promise<Activity[] | null> {
  let q = supabase.from('activity_log').select('id, at, email, action, kind, item_id, book_id, label');
  if (opts.before) q = q.lt('id', opts.before);
  if (opts.email) q = q.eq('email', opts.email);
  if (opts.kind) q = q.eq('kind', opts.kind);
  if (opts.bookId) q = q.eq('book_id', opts.bookId);
  const { data, error } = await q.order('id', { ascending: false }).limit(opts.limit ?? 300);
  if (error && /42P01|PGRST205|does not exist|Could not find the table/i.test(`${error.code} ${error.message}`)) return null;
  fail(error);
  return (data ?? []) as Activity[];
}
