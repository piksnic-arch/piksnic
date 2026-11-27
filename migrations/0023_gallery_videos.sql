CREATE TABLE gallery_videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wedding_id INTEGER NOT NULL,
  event_id INTEGER,
  title TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  blob_key TEXT NOT NULL
);
CREATE INDEX gallery_videos_project ON gallery_videos(wedding_id, event_id);
ALTER TABLE upload_slots ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0;
