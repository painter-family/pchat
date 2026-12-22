import { chatApi } from "@/lib/chat-api";
import { userSessions } from "@/lib/user-sessions";
import { ChatError } from "@/lib/chat-store";

export async function POST(request: Request) {
  return chatApi(request, true, async user => {
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 256) throw new ChatError("Invalid diagnostic size.");
    const data = await request.json().catch(() => null);
    if (!["slow-send", "draft", "send", "retry", "poll", "heartbeat", "connect"].includes(data?.stage)
      || !Number.isInteger(data.status) || data.status < 0 || data.status > 599
      || !Number.isSafeInteger(data.at)) throw new ChatError("Invalid diagnostic.");
    const db = await userSessions();
    const chatId = data.chatId ?? null;
    if (chatId !== null && (typeof chatId !== "string" || chatId.length > 64 ||
      !await db.first("SELECT 1 FROM members WHERE chat_id=? AND user_id=?", [chatId, user.id]))) {
      throw new ChatError("Invalid conversation.", 403);
    }
    const now = Date.now();
    await db.batch([
      { sql: "INSERT INTO client_diagnostics(received_at,client_at,chat_id,stage,status) VALUES(?,?,?,?,?)",
        values: [now, data.at, chatId, data.stage, data.status] },
      { sql: "DELETE FROM client_diagnostics WHERE received_at < ?", values: [now - 30 * 86400000] },
    ]);
    console.warn("pchat client", { stage: data.stage, status: data.status, at: data.at });
    return new Response(null, { status: 204 });
  });
}
