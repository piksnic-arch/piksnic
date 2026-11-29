-- Piksnic Event Cloud reservations. Payment is not connected yet: every row waits as 'awaiting_payment'
-- until the team confirms it by hand (read them in the site's Database).
CREATE TABLE event_cloud_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pack TEXT NOT NULL,
  photos INTEGER NOT NULL,
  price INTEGER NOT NULL,
  months INTEGER NOT NULL,
  bonus_months INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  contact TEXT NOT NULL,
  studio TEXT NOT NULL DEFAULT '',
  event_date TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  user_id INTEGER,
  status TEXT NOT NULL DEFAULT 'awaiting_payment',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX event_cloud_requests_user ON event_cloud_requests (user_id);
