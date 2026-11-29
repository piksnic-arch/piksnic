-- Live Camera Upload: per-project camera logins (FTP/FTPS through the camera relay) and the live upload log.
CREATE TABLE live_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  studio_id INTEGER NOT NULL,
  wedding_id INTEGER NOT NULL,
  event_id INTEGER,
  label TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL UNIQUE,
  secret TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  uploads INTEGER NOT NULL DEFAULT 0,
  duplicates INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX live_sources_wedding ON live_sources (wedding_id);

-- One row per file that arrived live: via 'ftp' (camera) or 'folder' (desktop folder sync).
-- status: uploaded | duplicate | failed | skipped
CREATE TABLE live_uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wedding_id INTEGER NOT NULL,
  source_id INTEGER,
  via TEXT NOT NULL,
  filename TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  photo_id INTEGER,
  faces INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX live_uploads_wedding ON live_uploads (wedding_id, id);

-- SHA-256 of the original file (duplicate detection) and photos whose faces still need scanning.
ALTER TABLE photos ADD COLUMN content_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE photos ADD COLUMN faces_pending INTEGER NOT NULL DEFAULT 0;
CREATE INDEX photos_content_hash ON photos (wedding_id, content_hash);
