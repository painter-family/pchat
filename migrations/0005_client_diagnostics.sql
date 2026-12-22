CREATE TABLE IF NOT EXISTS client_diagnostics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at INTEGER NOT NULL,
  client_at INTEGER NOT NULL,
  chat_id TEXT,
  stage TEXT NOT NULL,
  status INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS diagnostics_time ON client_diagnostics(received_at);
