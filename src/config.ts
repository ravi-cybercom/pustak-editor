/**
 * The Pustak cloud. The publishable key is meant to be in browser code (the app ships the same key):
 * on its own it can read or change nothing. The database rules decide what each signed-in account
 * may do: approved readers can read, and only admins and editors can change books.
 */
export const SUPABASE_URL = 'https://hailaeqivzzskcxvrnsc.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_r9Gqpm9OWul_41DswGr0kw_tiLJDZEn';
