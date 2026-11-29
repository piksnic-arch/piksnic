-- Launch safety: password recovery, rate limits, recoverable deletes, backups and full-resolution originals.

-- One-time password reset links (only the SHA-256 of the token is stored; they expire after an hour).
CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX password_resets_user ON password_resets(user_id);

-- Fixed-window counters for logins, key entry, resets and sign-ups (key = action:subject).
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL
);

-- Deleted photos and projects are kept here for 30 days (their bucket files stay until then) so they can be restored.
CREATE TABLE trash (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,              -- 'photo' or 'project'
  studio_id INTEGER NOT NULL,
  wedding_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,        -- photo id or wedding id
  blob_key TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,              -- the row (and faces/events) as JSON
  deleted_at TEXT NOT NULL DEFAULT (datetime('now')),
  purged_at TEXT
);
CREATE INDEX trash_wedding ON trash(wedding_id, kind);
CREATE INDEX trash_deleted ON trash(deleted_at);

-- Small key/value state for background jobs (backup progress, last runs).
CREATE TABLE app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Uploads keep the untouched original file next to the 2048 px display copy; backups mark copied photos.
ALTER TABLE photos ADD COLUMN original_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photos ADD COLUMN backed_up INTEGER NOT NULL DEFAULT 0;
