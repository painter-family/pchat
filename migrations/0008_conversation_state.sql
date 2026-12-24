CREATE TABLE IF NOT EXISTS inactive_chats (
  chat_id TEXT PRIMARY KEY REFERENCES chats(id),
  deleted INTEGER NOT NULL CHECK(deleted IN (0,1))
);
CREATE VIEW IF NOT EXISTS active_members AS SELECT * FROM members
WHERE chat_id NOT IN (SELECT chat_id FROM inactive_chats);
