-- Private portfolio drafts belong to one studio.
CREATE TABLE IF NOT EXISTS portfolios (
  studio_id INTEGER PRIMARY KEY,
  document TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
