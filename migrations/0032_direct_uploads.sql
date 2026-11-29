-- High-speed uploads: the browser puts each photo's files straight into the bucket with presigned URLs,
-- then confirms. One row per started upload until it is confirmed; leftovers are swept (files removed) after 6 hours.
CREATE TABLE direct_uploads (
  token TEXT PRIMARY KEY,
  studio_id INTEGER NOT NULL,
  wedding_id INTEGER NOT NULL,
  blob_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX direct_uploads_studio ON direct_uploads (studio_id, created_at);
