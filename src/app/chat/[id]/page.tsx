import { userSessions } from "@/lib/user-sessions";
import { cookies } from "next/headers";
import { guestUser, linkProfile, sharedChatKey } from "@/lib/link-chat";
import { JoinLink } from "@/components/link-chat";
import { chatLanguages } from "@/lib/chat-languages";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { currentChatUser } from "@/lib/chat-api";
import { isChatError, chatStore } from "@/lib/chat-store";
import { isGoogleAuthConfigured } from "@/lib/auth-config";
import { Welcome } from "@/components/welcome";
import { ChatWorkspace } from "@/components/chat-workspace";

async function Conversation({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const account = await currentChatUser();
  const user = account ?? guestUser((await cookies()).toString());
  const link = await linkProfile(id, user?.id ?? "");
  if (!link) {
    const key = await sharedChatKey(id);
    if (key && key !== id) redirect(`/chat/${encodeURIComponent(key)}`);
  }
  if (!link && await (await userSessions()).first("SELECT 1 FROM inactive_chats WHERE chat_id=?", [id])) {
    return <main className="p-8"><p>The owner has disabled this conversation.</p>
      <a className="underline" href="/">Return to WorldTalk</a></main>;
  }
  if (link && !link.handle) return <JoinLink key={id} id={id} />;
  if (!user || (!account && !link)) return <Welcome configured={isGoogleAuthConfigured()} returnTo={`/chat/${id}`} />;
  const store = await chatStore();
  try { await store.requireMember(id, user.id); }
  catch (error) { if (isChatError(error)) notFound(); throw error; }
  return <ChatWorkspace initialPreferredLanguage={await (await chatLanguages()).preferred(user.id)} user={user} initialChats={await (await chatLanguages()).summaries(await store.listChats(user.id), user.id)} selectedId={id} />;
}

export default function ChatPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<p className="p-8" role="status">Loading conversation…</p>}><Conversation {...props} /></Suspense>;
}
