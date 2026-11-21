# Studio app

Wedding photography SaaS: photographer dashboard, couple page, guest selfie search.

- `index.html` + `src/app/` — the app (plain JS, Vite). Pages in `src/app/pages/`: landing, auth (signup/login/invite), studio (photographer), couple, guest.
- `worker/index.js` — server code (Cloudflare Worker, API under `/api/*`), copied to `dist/_worker.js` on build.
- `migrations/` — D1 (SQLite) database. Never edit a published migration; add the next file.
- `prototype.html` + `src/main.js` + `src/style.css` — the earlier static design prototype, kept at `/prototype.html`.
- Face recognition runs in the browser (`@vladmandic/face-api`, models in `public/models`); the server only compares 128-number face codes (threshold in `worker/index.js`).
- Studio menu: Dashboard, Calendar (shoots + `calendar_items`: booking/event/reminder, colour-coded), Weddings (tabs: weddings, all photos, client picks, editing board), Storage (`/api/storage`), Team (`/api/crew` add/edit/role/active), Settings (studio profile, UPI, guest search/download switches, WhatsApp invite text, account, password). Payments live inside each wedding.
- Shareable gallery `/p/<gallery_token>` (`src/app/pages/gallery-page.js`, API `/api/gallery/:token`, photos via `?gk=`); set up in each wedding's Gallery tab (share on/off, name, subtitle, look ivory/sand/noir, banner + position, downloads).
- Photos are stored as blobs in D1 (fine for testing; move to R2/object storage before real customers).

- Install: `npm install`
- Start: `PORT=5173 npm run dev` (builds, applies migrations to the local database in `.wrangler/`, runs `wrangler dev`). No hot reload: restart after changes.
- Build: `npm run build` (output in `dist/`, including `_worker.js`)

Sample photos in `public/photos` are from Wikimedia Commons (CC BY-SA / CC BY / CC0).
