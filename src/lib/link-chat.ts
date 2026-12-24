import { createHash, randomUUID } from "node:crypto";
import { ChatError } from "./chat-store";
import type { ChatUser } from "./chat-types";
import { userSessions } from "./user-sessions";

export function guestUser(cookie: string | null): ChatUser | null {
  const token = cookie?.match(/(?:^|;\s*)pchat_guest=([a-f0-9-]{36})(?:;|$)/)?.[1];
  if (!token) return null;
  return { id: "guest:" + createHash("sha256").update(token).digest("hex"), name: "Guest", email: "" };
}

function validate(value: unknown) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(value))
    throw new ChatError("Use 1–64 letters, numbers, hyphens or underscores.");
  return value;
}

function insertUser(user: ChatUser) {
  return { sql: "INSERT OR IGNORE INTO users VALUES(?,?,?)", values: [user.id, user.name, user.email] };
}

export async function createLinkChat(user: ChatUser, key: unknown) {
  const id = key === "" ? randomUUID() : validate(key);
  const db = await userSessions();
  try {
    await db.batch([
      insertUser(user),
      { sql: "INSERT INTO chats VALUES(?,?,?,?,?)", values: [id, user.id, randomUUID(), 0, Date.now()] },
      { sql: "INSERT INTO members VALUES(?,?)", values: [id, user.id] },
      { sql: "INSERT INTO link_profiles VALUES(?,?,?)", values: [id, user.id, id] },
    ]);
  } catch (error) {
    if (/unique constraint/i.test(String(error))) throw new ChatError("That key or default user ID is taken.", 409);
    throw error;
  }
  return { id };
}

export async function sharedChatKey(id: string) {
  const row = await (await userSessions()).first<{ id: string }>(
    `SELECT id FROM chats WHERE id=? COLLATE NOCASE
     AND EXISTS (SELECT 1 FROM link_profiles WHERE chat_id=chats.id)`, [id]);
  return row?.id;
}

export async function linkProfile(id: string, userId: string) {
  return (await userSessions()).first<{ handle: string | null }>(
    `SELECT (SELECT handle FROM link_profiles WHERE chat_id=? AND user_id=?) AS handle
     FROM link_profiles WHERE chat_id=? AND chat_id NOT IN (SELECT chat_id FROM inactive_chats) LIMIT 1`, [id, userId, id]);
}

export async function joinLinkChat(id: string, user: ChatUser) {
  const profile = await linkProfile(id, user.id);
  if (!profile) throw new ChatError("Link chat not found.", 404);
  if (profile.handle) return;
  const db = await userSessions();
  for (let attempt = 0; attempt < 3; attempt++) {
    const suffix = attempt ? randomUUID().slice(0, 8) : String((await db.first<{ n: number }>(
      "SELECT count(*)+1 AS n FROM link_profiles WHERE chat_id=?", [id]))!.n);
    try {
      await db.batch([
        insertUser(user),
        { sql: "INSERT OR IGNORE INTO members VALUES(?,?)", values: [id, user.id] },
        { sql: "INSERT INTO link_profiles VALUES(?,?,?) ON CONFLICT(chat_id,user_id) DO NOTHING",
          values: [id, user.id, id.slice(0, 63 - suffix.length) + "-" + suffix] },
      ]);
      return;
    } catch (error) {
      if (!/unique constraint/i.test(String(error))) throw error;
    }
  }
  throw new ChatError("Could not assign a user ID. Try again.", 409);
}

export async function renameLinkUser(id: string, user: ChatUser, value: unknown) {
  const handle = validate(value);
  const db = await userSessions();
  if (!(await linkProfile(id, user.id))?.handle) throw new ChatError("Link chat not found.", 404);
  try {
    await db.batch([{ sql: "UPDATE link_profiles SET handle=? WHERE chat_id=? AND user_id=?", values: [handle, id, user.id] }]);
  } catch (error) {
    if (/unique constraint/i.test(String(error))) throw new ChatError("That user ID is taken.", 409);
    throw error;
  }
}
