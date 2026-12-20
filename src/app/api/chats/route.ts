import { chatLanguages } from "@/lib/chat-languages";
import { chatApi } from "@/lib/chat-api";
import { createLinkChat } from "@/lib/link-chat";
import { ChatError, chatStore } from "@/lib/chat-store";
import { userSessions } from "@/lib/user-sessions";
import { notifyUsers } from "@/lib/chat-live";

export async function GET(request: Request) {
  return chatApi(request, false, async (user) => Response.json({ chats: await (await chatLanguages()).summaries(await (await chatStore()).listChats(user.id), user.id) }));
}
export async function POST(request: Request) {
  return chatApi(request, true, async (user) => {
    if (user.id.startsWith("guest:")) throw new ChatError("Sign in to create a chat.", 401);
    const body = request.body ? await request.json().catch(() => null) : {};
    if (!body || typeof body !== "object") throw new ChatError("Invalid chat request.");
    const chat = "key" in body ? await createLinkChat(user, body.key) : await (await chatStore()).createChat(user);
    await (await userSessions()).selectChat(user, chat.id);
    await notifyUsers([user.id]);
    return Response.json(chat, { status: 201 });
  });
}
