-- Rotating a key invalidates its old grants without confusing rotation with an individual ban.
ALTER TABLE access_links ADD COLUMN key_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE access_grants ADD COLUMN key_version INTEGER NOT NULL DEFAULT 0;
