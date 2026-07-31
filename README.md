# Blu-ray Collection Tracker

A single-user web app to catalog a personal Blu-ray movie collection. Add movies
by title or by scanning the disc barcode, then browse them in a searchable poster
gallery. Deployed on Cloudflare's free tier (Pages + Functions + D1), protected by
a single password.

See [`PLAN.md`](./PLAN.md) for the phased build plan and [`CLAUDE.md`](./CLAUDE.md)
for architecture and conventions.

## Status

**All application code is complete (Phases 0-7).** Password-gated auth, a
D1-backed collection API, a poster gallery with search, sort (recently added /
title / year) and a genre filter, a movie detail view, an "Add movie" flow that
searches TMDB by title, a barcode scan flow (camera → UPC lookup via UPCitemdb
→ TMDB candidates → confirm), and unit tests for the function helpers
(`npm test`). Pushes to `master` auto-deploy via GitHub Actions once the two
repository secrets below are set. What's left is the one-time Cloudflare setup
below. See [`PLAN.md`](./PLAN.md) for the full phase checklist.

> **Upgrading from the OMDb version:** movies are now keyed by TMDB's numeric
> movie id instead of an IMDb id, and there is no offline mapping between the
> two, so `migrations/0002_switch_to_tmdb.sql` **rebuilds the `movies` table and
> drops any existing rows** — re-add those titles through the app. Replace the
> `OMDB_API_KEY` secret with `TMDB_API_KEY` before deploying.

Barcode lookups use UPCitemdb's keyless trial endpoint by default (rate-limited
to ~100/day); set `UPC_PROVIDER_KEY` to use the paid endpoint instead. If a
lookup fails, the UI falls back to manual title search and still saves the
scanned barcode with the movie you pick.

### Troubleshooting scanning

The scanner requests 1080p video, restricts decoding to UPC/EAN with zxing's
`TRY_HARDER` mode (handles rotated barcodes), and asks for continuous autofocus.
On multi-lens phones it picks the starting lens from the camera labels rather
than taking the browser default (which is often an ultra-wide that can't focus
at barcode distance): rear-facing first, ultra-wide/telephoto last, lowest
Android camera index first — so "camera2 0, facing back" wins. Whichever lens
actually decodes a barcode is remembered in `localStorage` and used first next
time, and the **Switch camera** button (which names the live lens) still cycles
through everything. If scanning still fails, tap the
small **Developer info** link at the bottom of the Add Movie panel: it shows
whether the page is a secure context (camera requires HTTPS), which camera and
resolution are in use, every decode/lookup event, and a **Copy report** button
for pasting the log into a bug report. Nothing in the panel is sent anywhere
automatically.

## Tech stack

- **Frontend:** React + Vite (static, served by Cloudflare Pages)
- **API:** Cloudflare Pages Functions (Workers runtime) in `functions/`
- **Database:** Cloudflare D1 (SQLite), bound as `env.DB`
- **Movie data:** TMDB API (called server-side)
- **Barcode scanning:** `@zxing/browser` (+ `@zxing/library` for decode hints)

## Local development

1. Install dependencies:

   ```sh
   npm install
   ```

2. Copy local secrets and fill them in (a real `TMDB_API_KEY` is required for
   search/add to work — request a free v3 API key at
   https://www.themoviedb.org/settings/api):

   ```sh
   cp .dev.vars.example .dev.vars
   ```

3. Run the app (Vite on :5173 proxies `/api` to `wrangler pages dev` on :8788):

   ```sh
   npm run dev
   ```

   Open http://localhost:5173 — log in, then browse/search/add/delete your
   collection.

## Deploying to Cloudflare

One-time setup:

```sh
wrangler d1 create bluray-tracker-db   # paste the database_id into wrangler.toml
npm run db:migrate                      # apply migrations to the production DB
wrangler pages secret put TMDB_API_KEY
wrangler pages secret put UPC_PROVIDER_KEY   # optional — omit to use the trial endpoint
wrangler pages secret put APP_PASSWORD
wrangler pages secret put SESSION_SECRET     # long random string, e.g. `openssl rand -hex 32`
```

Then either:

- **GitHub Actions (recommended):** every push to `master` auto-deploys via
  [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml), which runs
  the tests, builds, applies D1 migrations, and deploys with
  `wrangler pages deploy` (direct upload — no Cloudflare Git connection needed).
  One-time setup: add two repository secrets under
  **Settings → Secrets and variables → Actions**:
  - `CLOUDFLARE_ACCOUNT_ID` — shown in the Cloudflare dashboard sidebar under
    Workers & Pages.
  - `CLOUDFLARE_API_TOKEN` — create at **My Profile → API Tokens** with
    account-level **Cloudflare Pages: Edit** and **D1: Edit** permissions.

  The Pages project's production branch must be `master` (it is for projects
  first created by `wrangler pages deploy` from this repo).
- **Manual:** `npm run deploy` builds and pushes `dist/` + `functions/` with
  `wrangler pages deploy`.

Camera-based scanning requires HTTPS, which Pages provides by default.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Frontend + Functions/D1 locally |
| `npm run build` | Build the frontend to `dist/` |
| `npm test` | Run the vitest unit tests (auth/TMDB/UPC helpers) |
| `npm run deploy` | Build and deploy to Cloudflare Pages |
| `npm run db:migrate` | Apply D1 migrations (remote) |
| `npm run db:migrate:local` | Apply D1 migrations (local) |

## Attribution

This product uses the TMDB API but is not endorsed or certified by TMDB.
