-- Watermark: the studio's logo (transparent PNG, one per studio) and per-project settings.
ALTER TABLE studios ADD COLUMN watermark BLOB;
ALTER TABLE studios ADD COLUMN watermark_v INTEGER NOT NULL DEFAULT 0;
ALTER TABLE weddings ADD COLUMN wm_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE weddings ADD COLUMN wm_size INTEGER NOT NULL DEFAULT 18;      -- logo width, % of the photo width
ALTER TABLE weddings ADD COLUMN wm_pos TEXT NOT NULL DEFAULT 'br';        -- tl tc tr ml c mr bl bc br
ALTER TABLE weddings ADD COLUMN wm_opacity INTEGER NOT NULL DEFAULT 70;   -- %
-- gallery_cover may now also be 'none' (gallery without a cover photo); no schema change needed.
