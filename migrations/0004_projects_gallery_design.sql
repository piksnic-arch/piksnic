-- Any kind of shoot (not only weddings), and Pixieset-style gallery design choices.
ALTER TABLE weddings ADD COLUMN kind TEXT NOT NULL DEFAULT 'Wedding';
ALTER TABLE weddings ADD COLUMN gallery_cover TEXT NOT NULL DEFAULT 'inset';   -- inset | full | split
ALTER TABLE weddings ADD COLUMN gallery_font TEXT NOT NULL DEFAULT 'modern';   -- modern | classic
ALTER TABLE weddings ADD COLUMN gallery_size TEXT NOT NULL DEFAULT 'regular';  -- regular | large
ALTER TABLE weddings ADD COLUMN gallery_gap TEXT NOT NULL DEFAULT 'airy';      -- airy | tight
