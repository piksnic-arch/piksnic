-- Key-based entry: a shared gallery link opens "Who are you?". A client/host gives name, email and the
-- project's host key; a guest gives name and the guest key. Each entry is a visitor with its own cookie.
CREATE TABLE access_visitors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id INTEGER NOT NULL,
  wedding_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('client', 'guest')),
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL UNIQUE,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX access_visitors_link ON access_visitors(link_id);
CREATE INDEX access_visitors_wedding ON access_visitors(wedding_id);

-- Selfie matches of a visitor guest (face recognition comes later).
ALTER TABLE guests ADD COLUMN visitor_id INTEGER;

-- New secure keys for every link: the old keys were the guest code printed on QR cards and old invite tokens.
UPDATE access_links SET key = upper(hex(randomblob(6)));
-- Guests now see the gallery (selfie search comes later).
UPDATE access_links SET can_view = 1 WHERE role = 'guest';
