-- Gallery layout templates chosen in the Gallery tab, and photo corners.
ALTER TABLE weddings ADD COLUMN gallery_layout TEXT NOT NULL DEFAULT 'masonry'; -- masonry | grid | portrait | mosaic | rows | editorial | story
ALTER TABLE weddings ADD COLUMN gallery_corner TEXT NOT NULL DEFAULT 'square';  -- square | soft
