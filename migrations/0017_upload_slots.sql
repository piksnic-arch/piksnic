-- Reserve active-photo capacity before uploading files, so concurrent uploads
-- across galleries cannot all take the last available slot. Abandoned slots expire.
CREATE TABLE upload_slots (
  token TEXT PRIMARY KEY,
  studio_id INTEGER NOT NULL REFERENCES studios(id),
  expires_at INTEGER NOT NULL
);
CREATE INDEX upload_slots_studio ON upload_slots(studio_id, expires_at);
