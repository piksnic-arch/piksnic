-- A video takes one stored slot per 2 MB (photos always take one), so the photo count and the
-- storage space of each plan run out together. Reservations carry their slot count while uploading.
ALTER TABLE upload_slots ADD COLUMN units INTEGER NOT NULL DEFAULT 1;
