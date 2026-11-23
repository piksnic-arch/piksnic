-- Free photographers get a lifetime allowance of photo uploads (1,000). uploads_used only ever goes up:
-- deleting photos does not give uploads back. Existing photos count as used (the demo's sample photos don't).
ALTER TABLE studios ADD COLUMN upload_limit INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE studios ADD COLUMN uploads_used INTEGER NOT NULL DEFAULT 0;
UPDATE studios SET uploads_used = (SELECT COUNT(*) FROM photos p JOIN weddings w ON w.id = p.wedding_id WHERE w.studio_id = studios.id)
  WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.studio_id = studios.id AND u.email LIKE '%@demo.local');
-- 1,000 compressed photos fit in 2 GB (most are well under 1 MB), so the storage meter has room for the full allowance.
UPDATE studios SET storage_gb = 2 WHERE storage_gb < 2;
