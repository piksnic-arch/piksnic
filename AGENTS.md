# piksnic (studio app)

Photography SaaS for any shoot (weddings first, also portraits, events, families, brands): photographer dashboard, client gallery, guest selfie search. A "project" in the UI is a `weddings` row (with `kind`), under `/studio/weddings`.

- `index.html` + `src/app/` — the app (plain JS, Vite). Pages in `src/app/pages/`: landing, auth (login/invite), onboarding (`/signup`: pick Photographer / Client or host / Guest, `?as=` skips the picker; also the home of a client not yet linked), studio (photographer), couple, guest.
- `worker/index.js` — server code (Cloudflare Worker, API under `/api/*`), copied to `dist/_worker.js` on build.
- `migrations/` — D1 (SQLite) database. Never edit a published migration; add the next file.
- `prototype.html` + `src/main.js` + `src/style.css` — the earlier static design prototype, kept at `/prototype.html`.
- Face recognition runs in the browser (`@vladmandic/face-api`, models in `public/models`); the server only compares 128-number face codes (threshold in `worker/index.js`).
- Studio menu: Dashboard, Calendar (wedding days + `calendar_items`), Projects (list shows each project's photos, client selections, editing progress and share buttons; tabs per project: Overview, Photos, Gallery, Tasks, Guests), Storage, Team, Settings. No functions/crew picking or payments in the UI any more (tables still exist).
- **Private sharing (migration 0006):** clients/hosts and guests enter only through an access link `/a/<key>` (`accessPage` in `auth.js`): quick sign-up or log in, then a row in `access_grants`. Each `access_links` row (per project, made in the Gallery tab "Who can access") sets can_view / can_download / can_select (favourites) / can_search (selfie), sections (`event_ids`), `max_uses` (people), `expires_on`, and can be turned off; each person can be removed. Every gallery, guest (`/g/CODE`) and photo request checks the logged-in person's live grant (`accessFor` in `worker/index.js`); there are no shareable photo tokens (`?gk`/`?gt` are gone). Old `/p/<token>?k=<invite>` links and guest codes redirect to `/a/<key>` (the old invite token and guest code are the default keys). Clients only ever see the gallery; logged-in clients are redirected to it. Security test: `~/.cache/e2e/sec.mjs`.
- Shareable gallery `/p/<gallery_token>` (`src/app/pages/gallery-page.js`, API `/api/gallery/:token`, photos need login + access); Pixieset-style design set in each project's Gallery tab with a live preview drawn in the tab ("Open full preview" uses `?embed&d_*` overrides): cover inset/full/split, font modern/classic, colour ivory/sand/noir, photo size regular/large, spacing airy/tight, cover photo + position, downloads (several photos download as one .zip, built in the browser by `downloadAll` in `src/app/gallery.js`). "Add sample photos" only shows with `?samples` in the address (for tests).
- Self-signed-up clients (`client_profiles`, migration 0005) are linked to a project the first time they open its private client link `/p/<token>?k=…` while logged in. Guests never sign up (code/link → `/g/CODE`).
- Photos are stored as blobs in D1 (fine for testing; move to R2/object storage before real customers).
- Brand: **piksnic** (always lowercase). Logo = `logoHtml()` in `src/app/ui.js` (cloud icon + drawn wordmark `public/piksnic-word.svg`, used as a CSS mask in currentColor by `.pk-word` and `.pk-name`); files `public/piksnic-icon.svg`, `public/favicon.svg`. Galleries stay in the studio's name with a small "Delivered with piksnic" footer credit.

- Install: `npm install`
- Start: `PORT=5173 npm run dev` (builds, applies migrations to the local database in `.wrangler/`, runs `wrangler dev`). No hot reload: restart after changes.
- Build: `npm run build` (output in `dist/`, including `_worker.js`)

Sample photos in `public/photos` are from Wikimedia Commons (CC BY-SA / CC BY / CC0).
