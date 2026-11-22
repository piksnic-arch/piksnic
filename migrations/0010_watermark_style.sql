-- Watermark: free position (dragged), colour and invert.
ALTER TABLE weddings ADD COLUMN wm_x INTEGER NOT NULL DEFAULT -1;      -- 0 = left edge … 100 = right edge; -1 = use wm_pos
ALTER TABLE weddings ADD COLUMN wm_y INTEGER NOT NULL DEFAULT -1;      -- 0 = top … 100 = bottom; -1 = use wm_pos
ALTER TABLE weddings ADD COLUMN wm_color TEXT NOT NULL DEFAULT '';     -- '' = logo's own colours, or #rrggbb
ALTER TABLE weddings ADD COLUMN wm_invert INTEGER NOT NULL DEFAULT 0;  -- negative colours (dark ↔ light)
