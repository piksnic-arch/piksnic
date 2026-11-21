CREATE TABLE studios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  upi_id TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('photographer', 'client')),
  studio_id INTEGER,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE weddings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  studio_id INTEGER NOT NULL,
  couple TEXT NOT NULL,
  city TEXT DEFAULT '',
  venue TEXT DEFAULT '',
  start_date TEXT DEFAULT '',
  end_date TEXT DEFAULT '',
  client_name TEXT DEFAULT '',
  client_phone TEXT DEFAULT '',
  client_email TEXT DEFAULT '',
  client_user_id INTEGER,
  invite_token TEXT NOT NULL UNIQUE,
  guest_code TEXT NOT NULL UNIQUE,
  package_amount INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'booked',
  picks_submitted_at TEXT,
  album_status TEXT DEFAULT '',
  cover_photo_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX weddings_studio ON weddings(studio_id);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wedding_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  date TEXT DEFAULT '',
  time TEXT DEFAULT '',
  venue TEXT DEFAULT '',
  notes TEXT DEFAULT ''
);
CREATE INDEX events_wedding ON events(wedding_id);

CREATE TABLE crew (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  studio_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  role TEXT DEFAULT 'Photographer',
  phone TEXT DEFAULT ''
);

CREATE TABLE event_crew (
  event_id INTEGER NOT NULL,
  crew_id INTEGER NOT NULL,
  PRIMARY KEY (event_id, crew_id)
);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wedding_id INTEGER NOT NULL,
  crew_id INTEGER,
  title TEXT NOT NULL,
  due_date TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX tasks_wedding ON tasks(wedding_id);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wedding_id INTEGER NOT NULL,
  label TEXT NOT NULL,
  amount INTEGER NOT NULL,
  due_date TEXT DEFAULT '',
  paid_at TEXT,
  client_marked_paid_at TEXT
);
CREATE INDEX payments_wedding ON payments(wedding_id);

CREATE TABLE photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wedding_id INTEGER NOT NULL,
  event_id INTEGER,
  filename TEXT DEFAULT '',
  width INTEGER DEFAULT 0,
  height INTEGER DEFAULT 0,
  face_count INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX photos_wedding ON photos(wedding_id);

CREATE TABLE photo_blobs (
  photo_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (photo_id, kind)
);

CREATE TABLE faces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_id INTEGER NOT NULL,
  wedding_id INTEGER NOT NULL,
  descriptor BLOB NOT NULL
);
CREATE INDEX faces_wedding ON faces(wedding_id);

CREATE TABLE picks (
  wedding_id INTEGER NOT NULL,
  photo_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (wedding_id, photo_id)
);

CREATE TABLE guests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wedding_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  downloads INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX guests_wedding ON guests(wedding_id);

CREATE TABLE guest_faces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guest_id INTEGER NOT NULL,
  label TEXT DEFAULT 'me',
  descriptor BLOB NOT NULL
);

CREATE TABLE guest_matches (
  guest_id INTEGER NOT NULL,
  photo_id INTEGER NOT NULL,
  PRIMARY KEY (guest_id, photo_id)
);
