import { isIP } from "node:net";
import { chatLanguages } from "@/lib/chat-languages";
import { chatApi } from "@/lib/chat-api";
import { ChatError, isChatError, chatStore, type StoredAttachment } from "@/lib/chat-store";
import { discardUpload, limitedFormData, saveUpload } from "@/lib/chat-media";
import { userSessions } from "@/lib/user-sessions";
import { notifyUsers } from "@/lib/chat-live";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return chatApi(request, false, async (user) => {
    const query = new URL(request.url).searchParams;
    const after = Number(query.get("after") || 0);
    const before = Number(query.get("before") || 0);
    if (![after, before].every((value) => Number.isSafeInteger(value) && value >= 0) || (after && before)) {
      throw new ChatError("Invalid message cursor.");
    }
    const rows = await (await chatStore()).messages(id, user.id, { after, before });
    const db = await userSessions();
    const showIp = !await db.first("SELECT 1 FROM hidden_ips WHERE chat_id=?", [id]);
    const updates = after ? await db.all(`SELECT m.id,CASE WHEN ? THEN m.sender_ip END AS senderIp,d.compose_ms,d.input_ms,d.send_ms,d.receipt_ms
      FROM (SELECT id,sender_ip FROM messages WHERE chat_id=? AND id<=? ORDER BY id DESC LIMIT 100) m
      LEFT JOIN message_metrics d ON d.message_id=m.id`, [Number(showIp), id, after]) : [];
    return Response.json({ messages: await (await chatLanguages()).decorate(rows, user.id), showIp, updates });
  });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return chatApi(request, true, async (user) => {
    const store = await chatStore();
    await store.requireMember(id, user.id);
    const form = await limitedFormData(request);
    const text = form.get("text");
    const clientKey = form.get("clientKey");
    if (typeof text !== "string" || text.length > 10000 || typeof clientKey !== "string" || !/^[\w-]{1,80}$/.test(clientKey)) {
      throw new ChatError("Invalid message.");
    }
    const sourceLanguage = form.get("sourceLanguage") || "en";
    if (sourceLanguage !== "en" && sourceLanguage !== "es") throw new ChatError("Invalid writing language.");
    const file = form.get("file");
    if (file !== null && !(file instanceof File)) throw new ChatError("Invalid attachment.");
    let attachment: StoredAttachment | undefined;
    try {
      if (file instanceof File) attachment = await saveUpload(file);
      // Trust the edge header only on the Worker, never a form field or X-Forwarded-For.
      const address = process.env.PCHAT_RUNTIME === "worker" ? request.headers.get("CF-Connecting-IP") : null;
      // Only Cloudflare's overwrite mode puts a reserved Class E address in
      // CF-Connecting-IP. Never trust a secondary header on normal requests.
      let senderIp = address && isIP(address) ? address : null;
      if (senderIp && isIP(senderIp) === 4 && Number(senderIp.split(".")[0]) >= 240) {
        const ipv6 = request.headers.get("CF-Connecting-IPv6");
        if (ipv6 && isIP(ipv6) === 6) senderIp = `${senderIp} - ${ipv6}`;
      }
      const result = await store.sendMessage(id, user, text, clientKey, attachment, sourceLanguage, senderIp);
      if (!result.inserted && attachment) await discardUpload(attachment);
      const sessions = await userSessions();
      let savedView;
      const revision = form.get("draftRevision");
      if (typeof revision === "string" && /^\d+$/.test(revision) && Number.isSafeInteger(Number(revision))) {
        if (form.get("directSend") === "1") {
          const pending = form.get("pendingDraft");
          savedView = await sessions.acknowledgeSend(id, user.id, Number(revision),
            typeof pending === "string" ? pending : null);
        } else await sessions.clearSentDraft(id, user.id, Number(revision), text);
      }
      await notifyUsers(await sessions.memberIds(id));
      return Response.json({ id: result.id, savedView }, { status: result.inserted ? 201 : 200 });
    } catch (error) {
      // A network failure can happen after D1 committed. Keep the object on an
      // uncertain outcome rather than breaking a message that already saved.
      if (attachment && isChatError(error)) await discardUpload(attachment);
      throw error;
    }
  });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return chatApi(request, true, async user => {
    const db = await userSessions();
    await (await chatStore()).requireMember(id, user.id);
    const body = await request.json().catch(() => null);
    if (typeof body?.showIp === "boolean") {
      if (!await db.first("SELECT 1 FROM chats WHERE id=? AND owner_id=?", [id, user.id]))
        throw new ChatError("Only the chat owner can change IP visibility.", 403);
      await db.batch([{ sql: body.showIp ? "DELETE FROM hidden_ips WHERE chat_id=?" :
        "INSERT OR IGNORE INTO hidden_ips(chat_id) VALUES(?)", values: [id] }]);
      await notifyUsers(await db.memberIds(id));
    } else if (Array.isArray(body?.received) && body.received.length && body.received.length <= 100 &&
      body.received.every((n: number) => Number.isSafeInteger(n) && n > 0)) {
      // Both endpoints use server time. Includes the acknowledgement trip back.
      await db.batch([{ sql: `INSERT INTO message_metrics(message_id,receipt_ms)
        SELECT id,max(0,?-created_at) FROM messages WHERE chat_id=? AND sender_id<>?
        AND id IN (SELECT value FROM json_each(?))
        ON CONFLICT(message_id) DO UPDATE SET receipt_ms=excluded.receipt_ms WHERE receipt_ms IS NULL`,
        values: [Date.now(), id, user.id, JSON.stringify(body.received)] }]);
    } else if (Number.isSafeInteger(body?.id) && [body.compose, body.input, body.send].every(
      n => Number.isSafeInteger(n) && n >= 0 && n <= 2147483647)) {
      await db.batch([{ sql: `INSERT INTO message_metrics(message_id,compose_ms,input_ms,send_ms)
        SELECT id,?,?,? FROM messages WHERE chat_id=? AND sender_id=? AND id=?
        ON CONFLICT(message_id) DO UPDATE SET compose_ms=excluded.compose_ms,input_ms=excluded.input_ms,
        send_ms=excluded.send_ms WHERE send_ms IS NULL`,
        values: [body.compose, body.input, body.send, id, user.id, body.id] }]);
    } else throw new ChatError("Invalid message update.");
    return Response.json({ ok: true });
  });
}
