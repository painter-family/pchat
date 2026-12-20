import { NextResponse } from "next/server";
import { chatApi, currentChatUser, requireSameOrigin } from "@/lib/chat-api";
import { guestUser, joinLinkChat, renameLinkUser } from "@/lib/link-chat";
import { isChatError } from "@/lib/chat-store";
import { notifyUsers } from "@/lib/chat-live";
import { userSessions } from "@/lib/user-sessions";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    requireSameOrigin(request);
    const { id } = await params;
    const existing = await currentChatUser() ?? guestUser(request.headers.get("cookie"));
    const token = crypto.randomUUID();
    const user = existing ?? guestUser("pchat_guest=" + token)!;
    await joinLinkChat(id, user);
    const response = NextResponse.json({ id });
    if (!existing) response.cookies.set("pchat_guest", token, {
      httpOnly: true, secure: new URL(request.url).protocol === "https:", sameSite: "lax", path: "/", maxAge: 31536000,
    });
    return response;
  } catch (error) {
    if (!isChatError(error)) throw error;
    return Response.json({ error: error.message }, { status: error.status });
  }
}

export async function PATCH(request: Request, { params }: Context) {
  return chatApi(request, true, async user => {
    const { id } = await params;
    const body = await request.json().catch(() => null);
    await renameLinkUser(id, user, body?.handle);
    await notifyUsers(await (await userSessions()).memberIds(id));
    return Response.json({ handle: body.handle });
  });
}
