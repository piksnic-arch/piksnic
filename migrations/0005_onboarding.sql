-- Clients/hosts can sign up on their own (before a photographer links them) and keep their event details here.
CREATE TABLE client_profiles (
  user_id INTEGER PRIMARY KEY,
  event_name TEXT DEFAULT '',
  event_kind TEXT DEFAULT '',
  event_date TEXT DEFAULT '',
  city TEXT DEFAULT '',
  photographer TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
