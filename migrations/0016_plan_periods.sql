-- Paid plans have two limits: photos stored at once, and photo uploads per billing period (reset on renewal).
-- Free: 1,000 stored and 1,000 uploads for life (uploads_used, never reset).
-- plan_status: active | cancelled (runs to period_end, no renewal) ; past period_end the account falls back to Free rules
-- (photos are never deleted). stored_limit is only used for Enterprise (custom), like upload_limit.
ALTER TABLE studios ADD COLUMN plan_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE studios ADD COLUMN period_start TEXT NOT NULL DEFAULT '';
ALTER TABLE studios ADD COLUMN period_end TEXT NOT NULL DEFAULT '';
ALTER TABLE studios ADD COLUMN period_uploads INTEGER NOT NULL DEFAULT 0;
ALTER TABLE studios ADD COLUMN stored_limit INTEGER NOT NULL DEFAULT 0;
-- Every plan change, renewal, cancellation and expiry, for support and audits.
CREATE TABLE plan_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  studio_id INTEGER NOT NULL,
  kind TEXT NOT NULL,            -- start | change | renew | cancel | expire
  plan TEXT NOT NULL,
  billing TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL DEFAULT 0,   -- rupees, excluding GST
  ref TEXT NOT NULL DEFAULT '',        -- payment reference
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX plan_events_studio ON plan_events (studio_id);
-- Enterprise "Contact Sales" messages (read them in the site's Database until a sales email is set up).
CREATE TABLE sales_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  contact TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
