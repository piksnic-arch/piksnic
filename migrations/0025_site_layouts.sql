-- Page layout chosen by the site owner in edit mode (for example the WhatsApp Reminders box), shown to every customer.
CREATE TABLE IF NOT EXISTS site_layouts (
  layout_key TEXT PRIMARY KEY,
  layout TEXT NOT NULL,
  updated_by INTEGER,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
