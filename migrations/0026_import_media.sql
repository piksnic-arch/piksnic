ALTER TABLE photos ADD COLUMN original_mime TEXT NOT NULL DEFAULT 'image/jpeg';
ALTER TABLE gallery_videos ADD COLUMN folder_path TEXT NOT NULL DEFAULT '';
ALTER TABLE gallery_videos ADD COLUMN filename TEXT NOT NULL DEFAULT '';
ALTER TABLE gallery_videos ADD COLUMN content_hash TEXT NOT NULL DEFAULT '';
