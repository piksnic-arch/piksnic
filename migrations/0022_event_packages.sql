-- Optional one-time packages. Existing projects keep their existing access rules.
-- Server validates values and project ownership; no existing rows are modified.
CREATE TABLE event_packages (
  wedding_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  photo_limit INTEGER NOT NULL,
  months INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  expires_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE package_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wedding_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  months INTEGER NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT
);
CREATE UNIQUE INDEX package_pending ON package_payments(wedding_id) WHERE paid_at IS NULL;
