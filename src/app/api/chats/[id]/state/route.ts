import { chatApi } from "@/lib/chat-api";
import { ChatError } from "@/lib/chat-store";
import { userSessions } from "@/lib/user-sessions";
import { notifyUsers } from "@/lib/chat-live";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return chatApi(request, true, async user => {
    const state = (await request.json().catch(() => null))?.state;
    if (!["enabled", "disabled", "deleted"].includes(state)) throw new ChatError("Invalid state.");
    const db = await userSessions();
    if (!await db.first(`SELECT 1 FROM chats WHERE id=? AND owner_id=?
      AND id NOT IN (SELECT chat_id FROM inactive_chats WHERE deleted=1)`, [id, user.id]))
      throw new ChatError("Conversation unavailable.", 403);
    await db.batch(state === "enabled" ? [
      { sql: "DELETE FROM inactive_chats WHERE chat_id=? AND deleted=0", values: [id] },
    ] : [
      { sql: `INSERT INTO inactive_chats(chat_id,deleted) VALUES(?,?)
          ON CONFLICT(chat_id) DO UPDATE SET deleted=excluded.deleted WHERE deleted=0`,
        values: [id, Number(state === "deleted")] },
      { sql: "UPDATE user_views SET selected_chat_id=NULL,revision=revision+1 WHERE selected_chat_id=?", values: [id] },
    ]);
    await notifyUsers(await db.memberIds(id));
    return Response.json({ state });
  });
}
