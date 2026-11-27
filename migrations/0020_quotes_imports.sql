CREATE TABLE quotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  studio_id INTEGER NOT NULL REFERENCES studios(id),
  document TEXT NOT NULL,
  share_token TEXT UNIQUE,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX quotations_studio ON quotations(studio_id);
ALTER TABLE photos ADD COLUMN folder_path TEXT NOT NULL DEFAULT '';
CREATE INDEX events_folder ON events(wedding_id, name);
