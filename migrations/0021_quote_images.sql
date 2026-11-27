-- Quotation photographs stored once and referenced by unguessable token, so a quotation can hold any number of photos.
CREATE TABLE quote_images (
  token TEXT PRIMARY KEY,
  studio_id INTEGER NOT NULL,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX quote_images_studio ON quote_images(studio_id);
