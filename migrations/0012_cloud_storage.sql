-- Photos kept in the cloud storage bucket: where they are and how big they are.
-- blob_key is empty for photos still inside the database (photo_blobs).
ALTER TABLE photos ADD COLUMN blob_key TEXT NOT NULL DEFAULT '';
ALTER TABLE photos ADD COLUMN full_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photos ADD COLUMN thumb_bytes INTEGER NOT NULL DEFAULT 0;
