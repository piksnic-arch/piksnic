-- Event Cloud goes live: a confirmed reservation becomes a project with its own photo allowance,
-- guests may add their own photos, and expiry reminders are tracked. Additive only.
ALTER TABLE event_cloud_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'new';
ALTER TABLE event_cloud_requests ADD COLUMN wedding_id INTEGER;
ALTER TABLE event_cloud_requests ADD COLUMN confirmed_at TEXT;
ALTER TABLE weddings ADD COLUMN cloud_pack TEXT NOT NULL DEFAULT '';
ALTER TABLE weddings ADD COLUMN guest_uploads INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photos ADD COLUMN uploader_user_id INTEGER;
ALTER TABLE photos ADD COLUMN uploader_name TEXT NOT NULL DEFAULT '';
ALTER TABLE event_packages ADD COLUMN reminded TEXT NOT NULL DEFAULT '';
CREATE INDEX event_cloud_requests_wedding ON event_cloud_requests (wedding_id);
