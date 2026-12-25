# Pustak editor

A website for seeing and editing Pustak books in a browser. It has no server of its own: it talks
straight to the Pustak Supabase project, the same way the app does.

- Sign in with the same email and password as in the app.
- Approved readers can look; only **admins and editors** can change books. The database rules in
  Supabase enforce this, so it holds even though this code is public.
- Saves go straight to the cloud. Phones get them the same way they get changes uploaded from
  another phone.

## What it does

- Books: list with covers and chapter counts, search, new book.
- Book page: title, author, series, publisher, description, cover upload or colour, shelf order,
  hide from readers, delete (admins; goes to the recycle bin).
- Chapters: add, reorder, delete; the editor has a live preview with the app's own chapter parser
  (`src/chapterParser.ts`, copied from `shared/chapterParser.ts` in the app; keep them the same).
- A save warns when someone else saved the same book or chapter after you opened it.
- Recycle bin (admins): restore deleted books.
- Dictionary, Tags, Search names (admins), Suggested edits (admins) and Import book (.txt, .md, .json),
  with the same rules as the app. `src/phonetic.ts` and `src/noteImages.ts` are copied from the app's
  `shared/` folder.
- Book tools: check a book for problems, export it (.md, .txt, .json), find and replace, draft chapters, and
  the activity log (admins). Drafts and the activity log need `supabase/v1.5-update.sql` from the app's
  repository to be run once in Supabase; the rest of the site works without it.
- `src/suggestedEdit.ts` follows `shared/suggestedEdit.ts` in the app; keep the rule the same.
- Signing out here signs out this browser only, not the app on a phone.
- There is no "Upload to cloud": every save here already goes to the cloud.
- Light, Dark or follow the computer (top right), remembered in each browser.

## Run it on your computer

```bash
npm install
npm run dev
```

## Publish

`.github/workflows/pages.yml` builds and publishes on every push to `main`. One-time setup in the
repo: Settings > Pages > Source: **GitHub Actions**.
