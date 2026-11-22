-- Private sharing: every client/host or guest enters through an access link (/a/<key>), logs in,
-- and gets a grant with the permissions the photographer chose. Galleries and photos need a valid grant.
CREATE TABLE access_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wedding_id INTEGER NOT NULL,
  key TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('client', 'guest')),
  label TEXT DEFAULT '',
  can_view INTEGER NOT NULL DEFAULT 1,      -- browse the gallery
  can_download INTEGER NOT NULL DEFAULT 1,  -- save photos
  can_select INTEGER NOT NULL DEFAULT 0,    -- heart and send favourites
  can_search INTEGER NOT NULL DEFAULT 1,    -- selfie search
  event_ids TEXT NOT NULL DEFAULT '',       -- allowed sections (comma list), '' = all
  max_uses INTEGER NOT NULL DEFAULT 0,      -- people who can join, 0 = no limit
  expires_on TEXT NOT NULL DEFAULT '',      -- last valid day (YYYY-MM-DD), '' = never
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX access_links_wedding ON access_links(wedding_id);

CREATE TABLE access_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id INTEGER NOT NULL,
  wedding_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (link_id, user_id)
);
CREATE INDEX access_grants_user ON access_grants(user_id);
CREATE INDEX access_grants_wedding ON access_grants(wedding_id);

-- Guests are now logged-in people; their selfie matches belong to their account.
ALTER TABLE guests ADD COLUMN user_id INTEGER;
CREATE INDEX guests_user ON guests(wedding_id, user_id);

-- Existing projects keep working: the old client link key and the guest code become access links.
INSERT INTO access_links (wedding_id, key, role, label, can_view, can_download, can_select, can_search)
  SELECT id, invite_token, 'client', 'Client / host', 1, 1, 1, 1 FROM weddings;
INSERT INTO access_links (wedding_id, key, role, label, can_view, can_download, can_select, can_search)
  SELECT id, guest_code, 'guest', 'Guests', 0, 1, 0, 1 FROM weddings;
-- Clients already linked to a project keep their access.
INSERT INTO access_grants (link_id, wedding_id, user_id)
  SELECT l.id, w.id, w.client_user_id FROM weddings w JOIN access_links l ON l.wedding_id = w.id AND l.role = 'client'
  WHERE w.client_user_id IS NOT NULL;
