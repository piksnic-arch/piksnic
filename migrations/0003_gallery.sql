-- Shareable photo gallery for each wedding (/p/<gallery_token>).
ALTER TABLE weddings ADD COLUMN gallery_token TEXT;
ALTER TABLE weddings ADD COLUMN gallery_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE weddings ADD COLUMN gallery_title TEXT DEFAULT '';
ALTER TABLE weddings ADD COLUMN gallery_subtitle TEXT DEFAULT '';
ALTER TABLE weddings ADD COLUMN gallery_style TEXT NOT NULL DEFAULT 'ivory';
ALTER TABLE weddings ADD COLUMN gallery_focus INTEGER NOT NULL DEFAULT 50;
ALTER TABLE weddings ADD COLUMN gallery_download INTEGER NOT NULL DEFAULT 1;
UPDATE weddings SET gallery_token = lower(hex(randomblob(12))) WHERE gallery_token IS NULL;
CREATE UNIQUE INDEX weddings_gallery_token ON weddings(gallery_token);
