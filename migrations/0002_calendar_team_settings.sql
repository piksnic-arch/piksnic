-- Calendar items the photographer adds by hand: bookings, events and reminders.
CREATE TABLE calendar_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  studio_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('booking', 'event', 'reminder')),
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  wedding_id INTEGER,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX calendar_items_studio ON calendar_items(studio_id, date);

-- Team members: email, notes and whether they are currently working with you.
ALTER TABLE crew ADD COLUMN email TEXT DEFAULT '';
ALTER TABLE crew ADD COLUMN notes TEXT DEFAULT '';
ALTER TABLE crew ADD COLUMN active INTEGER NOT NULL DEFAULT 1;

-- Studio settings.
ALTER TABLE studios ADD COLUMN email TEXT DEFAULT '';
ALTER TABLE studios ADD COLUMN city TEXT DEFAULT '';
ALTER TABLE studios ADD COLUMN address TEXT DEFAULT '';
ALTER TABLE studios ADD COLUMN website TEXT DEFAULT '';
ALTER TABLE studios ADD COLUMN gstin TEXT DEFAULT '';
ALTER TABLE studios ADD COLUMN guest_search INTEGER NOT NULL DEFAULT 1;
ALTER TABLE studios ADD COLUMN guest_download INTEGER NOT NULL DEFAULT 1;
ALTER TABLE studios ADD COLUMN invite_message TEXT DEFAULT '';
ALTER TABLE studios ADD COLUMN storage_gb INTEGER NOT NULL DEFAULT 10;
