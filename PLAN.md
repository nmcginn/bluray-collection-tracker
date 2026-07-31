# PLAN.md — Blu-ray Collection Tracker

A phased plan to build a single-user web app for tracking a Blu-ray movie
collection, deployed on Cloudflare's free tier behind a password gate. See
`CLAUDE.md` for stack and conventions.

## Goals

- Add movies by **title** (search TMDB, pick the right result).
- Add movies by **scanning a barcode** with the device camera.
- Browse owned titles in a **poster gallery**.
- **Search/filter** and **delete** from the gallery.
- Persist everything in Cloudflare D1; protect the app with one password.

## Key decisions

- **Platform:** responsive web app (desktop + mobile browser).
- **Hosting:** Cloudflare Pages (static frontend) + Pages Functions (API). Free
  tier, no cold starts.
- **Database:** Cloudflare D1 (SQLite-compatible), via the `env.DB` binding.
- **Auth:** single password (`APP_PASSWORD`) → signed (HMAC) session cookie.
  Stateless, no accounts, no session store.
- **Metadata:** TMDB, called from the Worker so the key stays server-side.
- **Barcode reality check:** A Blu-ray barcode is a **UPC/EAN** that identifies a
  retail product, not a movie title. TMDB cannot look up a UPC. So the scan flow is:
  `camera → barcode digits → UPC provider → product title → TMDB search → user
  confirms match → save`. The UPC step is imperfect, so the UI must let the user
  correct/confirm the matched title before saving.

### UPC provider (picked in Phase 5: UPCitemdb)

- **UPCitemdb** — the keyless free-trial endpoint (rate-limited, ~100 req/day) is
  used when `UPC_PROVIDER_KEY` is unset; setting the key switches to the paid
  endpoint. Fine for personal use.
- Alternatives (Barcode Lookup / go-upc) can be swapped in behind
  `functions/_lib/upc.js` without touching route handlers.
- If a lookup fails, the scan flow falls back to: show the decoded barcode and let
  the user search by title manually (the barcode is still saved with the pick).

## Data model

D1 `movies` table (one row per owned title):

| column        | type    | notes                                    |
|---------------|---------|------------------------------------------|
| id            | INTEGER | primary key                              |
| tmdb_id       | INTEGER | TMDB movie id, UNIQUE (prevents dupes)   |
| title         | TEXT    |                                          |
| year          | TEXT    | from TMDB `release_date`                 |
| rated         | TEXT    | US certification, nullable               |
| runtime       | TEXT    | e.g. "170 min"                           |
| genre         | TEXT    | comma-joined TMDB genre names            |
| director      | TEXT    | from credits crew                        |
| actors        | TEXT    | top 4 billed cast                        |
| plot          | TEXT    | TMDB `overview`                          |
| poster_url    | TEXT    | nullable; absolute TMDB image CDN URL    |
| tmdb_rating   | TEXT    | `vote_average`, one decimal              |
| barcode       | TEXT    | nullable; UPC if added via scan          |
| added_at      | TEXT    | ISO timestamp                            |

## API surface (Pages Functions)

All data routes require a valid session cookie (401 otherwise).

- `POST /api/login` — check password, set signed session cookie.
- `POST /api/logout` — clear the cookie.
- `GET  /api/movies?q=<search>` — list owned movies, optional filter.
- `POST /api/movies` — add a movie by `tmdb_id` (function fetches full TMDB details).
- `DELETE /api/movies/:id` — remove a movie.
- `GET  /api/search?title=<title>` — proxy TMDB title search (returns candidates).
- `GET  /api/lookup?barcode=<upc>` — UPC provider → product title → TMDB candidates.

---

## Phases

### Phase 0 — Scaffolding
- [x] Init `package.json`; install Vite + React, `wrangler`, `@zxing/browser`.
- [x] Vite + React frontend; `functions/` with a hello `/api` route.
- [x] `wrangler.toml` with D1 binding; create the D1 database.
- [x] `.gitignore` (`node_modules`, `.dev.vars`, `dist`), `.dev.vars` for local secrets.
- [x] `npm run dev` runs Vite + `wrangler pages dev`; a placeholder page loads.

### Phase 1 — Auth (password gate)
- [x] `functions/_lib/auth.js`: HMAC-sign/verify session cookie with `SESSION_SECRET`.
- [x] `POST /api/login` (check `APP_PASSWORD`, set cookie), `POST /api/logout`.
- [x] Middleware/helper that rejects unauthenticated data requests with 401.
- [x] Login page; unauthenticated UI redirects to it; logout button.

### Phase 2 — Database & collection API
- [x] D1 migration for `movies` (with UNIQUE `tmdb_id`).
- [x] `functions/_lib/db.js` helpers over `env.DB`.
- [x] `GET /api/movies`, `DELETE /api/movies/:id`, `POST /api/movies`.
- [x] Adding a duplicate is a no-op / clear error.

### Phase 3 — Gallery view (read + delete)
- [x] Poster grid of owned titles, responsive.
- [x] Client-side **search box** to filter the gallery.
- [x] Delete button per card with confirm.
- [x] Empty state ("No movies yet — add one").

### Phase 4 — Add by title
- [x] TMDB helper (`functions/_lib/tmdb.js`) + `GET /api/search`.
- [x] "Add movie" UI: type title → candidate results (poster, year) → pick →
      `POST /api/movies` → appears in gallery.
- [x] Handle no-results, TMDB errors, duplicate-already-owned.

### Phase 5 — Add by barcode scan
- [x] Choose + integrate UPC provider (`functions/_lib/upc.js`) + `GET /api/lookup`.
      Chose **UPCitemdb**: the keyless trial endpoint works out of the box; setting
      `UPC_PROVIDER_KEY` switches to the paid endpoint.
- [x] Camera scanner UI with `@zxing/browser` (request permission, handle
      denial / no camera). Lazy-loaded so the decoder isn't in the main bundle.
- [x] Scan → barcode → lookup → matched candidates → user confirms → save.
- [x] Fallback: if UPC lookup fails, show the barcode and route to title search
      (the barcode stays attached to whatever is added next).
- [x] Store the `barcode` on the saved row.
- [x] **Scan reliability (mobile):** request 1080p-ideal video (default 640×480 is
      too coarse for EAN-13 bars), set zxing `TRY_HARDER` (scans more rows and the
      90°-rotated frame) with formats restricted to UPC/EAN, ask for continuous
      autofocus where the browser exposes it, and add a "Switch camera" button for
      multi-lens phones that start on a lens that can't focus up close.
- [x] **Initial camera choice (`src/lib/cameras.js`):** enumerate cameras before
      starting the reader (probing for permission first, since labels are blank
      until it's granted) and rank them by label — rear before front, plain lens
      before ultra-wide/telephoto, lowest Android camera index first — instead of
      accepting the browser's `facingMode: environment` default. A lens that
      successfully decodes is remembered in `localStorage` and wins the next
      time; a rejected `deviceId` falls back to the browser default.
- [x] **Scan diagnostics:** scanner + lookup events are logged to an in-memory ring
      buffer (`src/lib/diag.js`) and surfaced by a subtle "Developer info" panel in
      the Add Movie view (`src/components/DevInfo.jsx`) with a copy-report button,
      so failures can be reported from a phone without remote debugging.

### Phase 6 — Deploy & polish
- [x] Auto-deploy on push to `master` via GitHub Actions
      (`.github/workflows/deploy.yml`: test → build → D1 migrations →
      `wrangler pages deploy`). *(Owner action remaining: add the
      `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` repo secrets — steps in
      README's deploy section.)*
- [ ] Set production secrets (`wrangler pages secret put` for TMDB/UPC/password/session).
      *(Owner action — documented in README; UPC key is optional.)*
- [ ] Apply D1 migrations to the production database (`npm run db:migrate` once,
      or let the deploy workflow do it). *(Owner action — documented in README.)*
- [x] Loading / error states across all flows; movie detail view (click a card
      for plot, genre, director, cast, rating, barcode, date added).
- [x] Sort options (title, year, date added) and genre filter.
- [x] Basic tests for functions/helpers (`npm test`, vitest — auth, TMDB, UPC);
      README with setup + deploy steps.

### Phase 7 — Migrate metadata source to TMDB
- [x] Replace the OMDb helper with `functions/_lib/tmdb.js` (search, details with
      `append_to_response=credits,release_dates`, absolute poster CDN URLs) and
      repoint `/api/search`, `/api/lookup`, `POST /api/movies`.
- [x] Rekey the collection on `tmdb_id` (`migrations/0002_switch_to_tmdb.sql`
      rebuilds `movies`; `imdb_rating` → `tmdb_rating`) and update the frontend's
      owned-set, list keys and detail labels to match.
- [x] Swap the `OMDB_API_KEY` secret for `TMDB_API_KEY` across config and docs.
- [x] Add the TMDB attribution line required by their API terms.

## Out of scope (for now)

- Multi-user accounts / cloud sync across users.
- Native mobile app.
- Lending tracker, wishlist, user ratings/reviews.
- Non-movie media (TV box sets, edition tracking) — revisit later.

## Risks / open questions

- **UPC match quality:** product databases return noisy names; the confirmation
  step is essential. May need fuzzy-matching product titles against TMDB results.
- **TMDB limits:** no published daily cap on the free key, but requests are rate
  limited (~50/sec) — far above what a personal collection needs. Their API terms
  require the attribution line rendered in the app footer.
- **Workers runtime constraints:** no Node built-ins; keep deps Workers-compatible
  and use Web APIs (`fetch`, `crypto.subtle`).
- **Camera needs HTTPS:** browsers require HTTPS (or `localhost`) for camera access;
  Cloudflare Pages serves HTTPS by default, so this is covered in production.
  Testing from a phone against a LAN dev server over `http://` will fail — the
  Developer info panel shows `Secure context: false` in that case.
- **Phone camera/lens quirks:** `facingMode: environment` can land on a fixed-focus
  or ultra-wide rear lens on multi-camera phones. The scanner now ranks cameras by
  label and starts on the most likely one (`src/lib/cameras.js`); the "Switch
  camera" button and the `camera-picked` / `camera-started` diagnostics events
  (choice, available labels, resolution, focus modes) cover the devices whose
  labels don't fit the heuristic.
- **UPCitemdb trial from Workers:** the keyless trial endpoint rate-limits by IP,
  and Cloudflare egress IPs are shared, so trial lookups may 403/429 in production
  even on first use. The lookup error now includes the provider's status/message;
  setting `UPC_PROVIDER_KEY` avoids the shared-IP pool.
- **D1 free tier:** generous for personal use (rows read/written per day); revisit
  if usage grows.
