CREATE TABLE IF NOT EXISTS link_profiles (
  chat_id TEXT NOT NULL REFERENCES chats(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  handle TEXT NOT NULL COLLATE NOCASE UNIQUE,
  PRIMARY KEY(chat_id,user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_key_nocase ON chats(id COLLATE NOCASE);
