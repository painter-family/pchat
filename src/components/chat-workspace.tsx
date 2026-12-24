"use client";

import { useMemo, useId, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { LinkControls, NewLinkChat } from "./link-chat";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { signOutOfApp } from "@/app/auth/actions";
import type { ChatMessage, ChatSummary, ChatUser, ChatView, UserView, Language } from "@/lib/chat-types";

import { api, diagnose, transient, ChatRequestError, refreshConnections, flushDrafts } from "@/lib/chat-client";
import { useLiveUpdates } from "./use-live-updates";

const languageLabels = { en: "English", es: "Español" };
const button = "rounded-xl border border-foreground/20 px-4 py-2 text-sm font-medium hover:bg-foreground/5 disabled:cursor-not-allowed disabled:opacity-50";

function mergeMessages(previous: ChatMessage[], incoming: ChatMessage[]) {
  const messages = new Map(previous.map((message) => [message.id, message]));
  for (const message of incoming) messages.set(message.id, message);
  return [...messages.values()].sort((a, b) => a.id - b.id);
}

export function ChatWorkspace({ user, initialChats, selectedId, initialPreferredLanguage = "en" }: {
  user: ChatUser; initialChats: ChatSummary[]; selectedId?: string; initialPreferredLanguage?: Language;
}) {
  const router = useRouter();
  const guest = user.id.startsWith("guest:");
  const directLink = initialChats.some(chat => chat.id === selectedId && chat.handle);
  const [viewer, setViewer] = useState(user);
  const connection = useLiveUpdates(viewer.id);
  const [chats, setChats] = useState(initialChats);
  const [preferredLanguage, setPreferredLanguage] = useState<Language>(initialPreferredLanguage);
  const [showNewChat, setShowNewChat] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let busy = false;
    let again = false;
    async function poll() {
      if (busy) { again = true; return; }
      busy = true;
      clearTimeout(timer);
      try {
        const [data, view] = await Promise.all([
          api<{ chats: ChatSummary[] }>("/api/chats", { signal: controller.signal }),
          api<UserView & { user: ChatUser }>("/api/view", { signal: controller.signal }),
        ]);
        if (controller.signal.aborted) return;
        setChats(data.chats);
        setPreferredLanguage(view.preferredLanguage || "en");
        for (const chat of data.chats) {
          if (chat.previewMessage?.translation?.status === "pending") {
            void api<{ messages: ChatMessage[] }>(`/api/chats/${chat.id}/translations`, { method: "POST", signal: controller.signal,
              headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [chat.previewMessage.id] })
            }).then(result => { if (result.messages.some(m => m.translation?.status !== "pending")) refreshConnections(); }).catch(() => {});
          }
        }
        if (view.user) setViewer(view.user);
        if (directLink) { setError(""); return; }
        if (view.selectedChatId && view.selectedChatId !== selectedId) {
          await flushDrafts(); router.replace(`/chat/${view.selectedChatId}`);
        } else if (!view.selectedChatId && selectedId && view.revision > 0) {
          await flushDrafts(); router.replace("/");
        }
        else if (!view.selectedChatId && selectedId && view.revision === 0) await chooseChat(selectedId, true);
        setError("");
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Unable to refresh chats.");
      } finally {
        busy = false;
        if (!controller.signal.aborted) { timer = setTimeout(poll, again ? 0 : 15000); again = false; }
      }
    }
    async function chooseChat(id: string, initialize: boolean) {
      await api("/api/view", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selectedChatId: id, initialize }) });
    }
    const update = () => { void poll(); };
    window.addEventListener("pchat:invalidate", update);
    void poll();
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener("pchat:invalidate", update); };
  }, [user.id, selectedId, router, directLink]);

  async function selectChat(id: string | null) {
    try {
      await flushDrafts();
      await api("/api/view", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selectedChatId: id }) });
      router.push(id ? `/chat/${id}` : "/");
      refreshConnections();
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to select chat."); }
  }

  async function changeReadingLanguage(language: Language) {
    try {
      await api("/api/view", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ preferredLanguage: language }) });
      setPreferredLanguage(language); refreshConnections();
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to save language."); }
  }

  const selected = chats.find((chat) => chat.id === selectedId);
  return (
    <main className="flex h-dvh min-h-0 flex-col bg-background sm:flex-row">
      <aside className="flex max-h-[32dvh] w-full shrink-0 flex-col overflow-y-auto sm:max-h-none border-b border-foreground/10 bg-foreground/[0.025] sm:w-72 sm:border-r sm:border-b-0" aria-label="Chat navigation">
        <div className="flex items-center justify-between p-4">
          <Link href="/" onClick={event => { event.preventDefault(); void selectChat(null); }} className="text-2xl font-semibold tracking-tight">WorldTalk</Link>
          {!guest && <button className={button} aria-expanded={showNewChat} onClick={() => setShowNewChat(open => !open)}>New chat</button>}
        </div>
        <p aria-live="polite" className="px-4 pb-2 text-xs">
          <span aria-hidden="true" className={connection === "Connected" ? "text-teal-600" : "text-amber-600"}>● </span>
          {connection}
        </p>
        {!guest && showNewChat && <NewLinkChat onClose={() => setShowNewChat(false)} />}
        <nav aria-label="Active chats" className="flex max-h-40 shrink-0 sm:flex-1 flex-col gap-1 overflow-y-auto px-3 pb-3 sm:max-h-none">
          {chats.length === 0 && <p className="p-3 text-sm text-foreground/60">Your conversations will appear here.</p>}
          {chats.map((chat) => (
            <div key={chat.id} className={`relative rounded-xl ${selectedId === chat.id ? "bg-teal-700 text-white" : "hover:bg-foreground/5"}`}>
                <Link href={`/chat/${chat.id}`} onClick={event => { event.preventDefault(); if (!chat.disabled) void selectChat(chat.id); }} aria-current={selectedId === chat.id ? "page" : undefined} className="block min-w-0 p-3 pr-14">
                  <span className="block truncate font-medium">{chat.title}</span>
                  <span className="mt-1 block truncate text-xs opacity-75">{chat.previewMessage?.translation?.status === "failed" ? chat.previewMessage.text : chat.lastMessage}</span>
                </Link>
                <ConversationOptions chat={chat} onSaved={refreshConnections} onError={setError} />
            </div>
          ))}
        </nav>
        <label className="px-4 pb-3 text-sm">Reading language
          <select aria-label="Reading language" value={preferredLanguage} onChange={event => { void changeReadingLanguage(event.target.value as Language); }} className="mt-1 w-full rounded-lg border border-foreground/20 bg-background p-2 text-foreground">
            <option value="en">English</option><option value="es">Español</option>
          </select>
        </label>
        <div className="flex items-center justify-between gap-2 border-t border-foreground/10 p-4">
          <p className="min-w-0 truncate text-sm" title={viewer.email}>{selected?.handle || viewer.name}</p>
          {!guest && <form action={signOutOfApp}><button className={button} type="submit">Sign out</button></form>}
        </div>
        {error && <p className="px-4 pb-4 text-sm text-red-600" role="alert">{error} <Link href="/" className="underline">Return home</Link></p>}
      </aside>
      {selectedId && (!selected || selected.disabled) ? <p className="p-8">The owner has disabled this conversation.</p> : selectedId ? <Conversation key={`${selectedId}:${viewer.id}`} chatId={selectedId} chat={selected} user={viewer} preferredLanguage={preferredLanguage} /> : (
        <section className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <h1 className="text-3xl font-semibold">Start a conversation</h1>
          <p className="mt-4 max-w-md text-foreground/60">Create a chat, share its link, and exchange messages, images, and videos with a friend.</p>
          <button className={`${button} mt-6`} aria-expanded={showNewChat} onClick={() => setShowNewChat(true)}>New chat</button>
        </section>
      )}
    </main>
  );
}

// Keep the original payload and key across chat switches, never in persistent browser storage.
function updateMessage(chatId: string, body: object) {
  return api(`/api/chats/${chatId}/messages`, { method: "PATCH",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

type PageData = { messages: ChatMessage[]; updates?: ChatMessage[]; showIp?: boolean };
type Outgoing = { compose: number; input: number; text: string; file: File | null; key: string; revision: number; pending?: string; language: Language };
const outbox = new Map<string, Outgoing>();

function Conversation({ chatId, chat, user, preferredLanguage }: { chatId: string; chat?: ChatSummary; user: ChatUser; preferredLanguage: Language }) {
  const messageId = useId();
  const [showIp, setShowIp] = useState(true);
  const typing = useRef({ start: 0, peak: 0 });
  const inputAt = useRef(0);
  useLayoutEffect(() => {
    if (inputAt.current) {
      typing.current.peak = Math.max(typing.current.peak, performance.now() - inputAt.current);
      inputAt.current = 0;
    }
  });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [moreHistory, setMoreHistory] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [text, setText] = useState("");
  const [inputLanguage, setInputLanguage] = useState<Language>(chat?.inputLanguage || "en");
  const readingLanguage = useRef(preferredLanguage);
  useEffect(() => { readingLanguage.current = preferredLanguage; }, [preferredLanguage]);
  const translationAttempts = useRef(new Map<number, number>());
  const [draftStatus, setDraftStatus] = useState("Loading draft…");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [invitation, setInvitation] = useState("");
  const [inviting, setInviting] = useState(false);
  const [copied, setCopied] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const nearBottom = useRef(true);
  const [delivery, setDelivery] = useState("");
  const inFlight = useRef(false);
  const outboxId = JSON.stringify([user.id, chatId]);
  const observedKey = useRef<string | undefined>(undefined);
  const outstanding = useRef<string | undefined>(undefined);
  const generation = useRef(0);
  const editBase = useRef<number | null>(null);
  const savedKey = useRef<string | null>(null);
  const localEdit = useRef(false);
  const [alternate, setAlternate] = useState<string | null>(null);
  const newest = messages.at(-1)?.id;

  const view = useRef<ChatView>({ draft: "", draftRevision: 0, anchorId: null, anchorOffset: 0, revision: 0 });
  const draft = useRef("");
  const dirty = useRef(false);
  const writeCount = useRef(0);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const restore = useRef<ChatView | undefined>(undefined);
  const suppressScroll = useRef(0);

  const saveView = useCallback(async (patch: Partial<ChatView>, keepalive = false) => {
    const epoch = generation.current;
    writeCount.current++;
    const task = writes.current.catch(() => {}).then(async () => {
      try {
        // Discard superseded edits rather than queueing a timeout per keystroke.
        if (epoch !== generation.current || inFlight.current) return;
        if (patch.draft !== undefined && patch.draft !== draft.current) return;
        outstanding.current = patch.draft;
        const result = await api<ChatView>(`/api/chats/${chatId}/view`, { method: "PATCH", keepalive, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...patch, revision: view.current.revision }) }, 8000);
        if (epoch !== generation.current) return;
        view.current = result;
        setInputLanguage(result.inputLanguage || "en");
        if (patch.draft !== undefined && draft.current === patch.draft && result.draft === patch.draft) {
          editBase.current = result.draftRevision;
          savedKey.current = `draft-${chatId}-${result.draftRevision}`;
          dirty.current = false; setDraftStatus("Draft saved"); }
        return result;
      } catch (error) {
        if (epoch !== generation.current) return;
        if (error instanceof ChatRequestError && error.status === 409) {
          const latest = await api<ChatView>(`/api/chats/${chatId}/view`);
          if (epoch !== generation.current) return;
          view.current = latest;
          setInputLanguage(latest.inputLanguage || "en");
          // A timed-out PATCH may have committed before its response was lost.
          if (patch.draft !== undefined && latest.draft === patch.draft) {
            if (draft.current === latest.draft) { dirty.current = false; setDraftStatus("Draft saved"); }
            return latest;
          }
          restore.current = latest;
        }
        if (patch.draft !== undefined) {
          diagnose("draft", error, chatId);
          setDraftStatus("Draft not saved. Your text is still here.");
        }
        setError(error instanceof Error ? error.message : "Unable to save view.");
        throw error;
      } finally { outstanding.current = undefined; writeCount.current--; refreshConnections(); }
    });
    writes.current = task;
    return task;
  }, [chatId]);
  function editDraft(value: string, at: number) {
    if (!value) typing.current = { start: 0, peak: 0 };
    else {
      typing.current.start ||= performance.now();
      inputAt.current = at > 0 && at <= performance.now() ? at : performance.now();
    }
    setDelivery("");
    editBase.current ??= view.current.draftRevision;
    setAlternate(null); savedKey.current = null; localEdit.current = true;
    draft.current = value; dirty.current = true; setText(value); outbox.delete(outboxId);
    setDraftStatus("Saving draft…");
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => { void saveView({ draft: draft.current }).catch(() => {}); }, 350);
  }
  const flushDraft = useCallback(async () => {
    if (inFlight.current || outbox.has(outboxId)) return;
    clearTimeout(draftTimer.current);
    await writes.current.catch(() => {});
    if (dirty.current) await saveView({ draft: draft.current });
  }, [saveView, outboxId]);

  useEffect(() => {
    const controller = new AbortController();
    translationAttempts.current.clear();
    let timer: ReturnType<typeof setTimeout>;
    let cursor = 0;
    let oldest = 0;
    let first = true;
    let busy = false;
    let again = false;
    async function poll() {
      if (busy) { again = true; return; }
      busy = true; clearTimeout(timer);
      try {
        const saved = await api<ChatView & { inviteToken?: string }>(`/api/chats/${chatId}/view`, { signal: controller.signal });
        if (saved.inviteToken) setInvitation(`${window.location.origin}/invite/${saved.inviteToken}`);
        else if ("inviteToken" in saved) setInvitation("");
        const pending = outbox.get(outboxId);
        if (first && pending && !inFlight.current) {
          draft.current = pending.text; setText(pending.text); setFile(pending.file);
          setDelivery("Send not confirmed. Press Send to retry.");
        }
        if (!inFlight.current && !dirty.current && !writeCount.current && saved.revision >= view.current.revision) {
          if (first || saved.anchorId !== view.current.anchorId || saved.anchorOffset !== view.current.anchorOffset) restore.current = saved;
          view.current = saved; setInputLanguage(saved.inputLanguage || "en");
          if (pending || (localEdit.current && draft.current && saved.draft !== draft.current)) {
            setAlternate(saved.draft !== draft.current ? saved.draft : null);
          } else {
            setAlternate(null);
            if (saved.draft !== draft.current) setDelivery("");
            draft.current = saved.draft; setText(saved.draft); setDraftStatus("Draft saved");
          }
        }
        let nextCursor = cursor;
        let data = await api<PageData>(`/api/chats/${chatId}/messages${cursor ? `?after=${cursor}` : ""}`, { signal: controller.signal });
        const updates = new Map(data.updates?.map(row => [row.id, row]));
        setShowIp(data.showIp !== false);
        const incoming = [...data.messages];
        if (data.messages.length) nextCursor = data.messages.at(-1)!.id;
        if (first) { oldest = data.messages[0]?.id || 0; setMoreHistory(data.messages.length === 100); }
        while (data.messages.length === 100 && !first) {
          data = await api<PageData>(`/api/chats/${chatId}/messages?after=${nextCursor}`, { signal: controller.signal });
          incoming.push(...data.messages);
          if (data.messages.length) nextCursor = data.messages.at(-1)!.id;
        }
        const anchor = restore.current?.anchorId;
        while (anchor && oldest && anchor < oldest) {
          const older = await api<PageData>(`/api/chats/${chatId}/messages?before=${oldest}`, { signal: controller.signal });
          if (!older.messages.length) break;
          incoming.push(...older.messages); oldest = older.messages[0].id;
          setMoreHistory(older.messages.length === 100);
        }
        if (controller.signal.aborted) return;
        // A second device may have sent the shared draft. Only clear it on message evidence.
        const confirmed = outbox.get(outboxId);
        if (confirmed && incoming.some(m => m.senderId === user.id && m.clientKey === confirmed.key)) {
          observedKey.current = confirmed.key;
        }
        if (!inFlight.current && confirmed && observedKey.current === confirmed.key) {
          outbox.delete(outboxId);
          dirty.current = false; editBase.current = null; localEdit.current = false; draft.current = "";
          setText(""); setFile(null); setAlternate(null); setDelivery("Sent"); setError("");
        }
        if (!first && !dirty.current && !inFlight.current && !outbox.has(outboxId) &&
          localEdit.current && !saved.draft && incoming.some(m => m.senderId === user.id && m.clientKey === savedKey.current && m.text === draft.current.trim())) {
          editBase.current = null; localEdit.current = false; draft.current = ""; setText(""); setAlternate(null);
        }
        if (!first) {
          const received = incoming.filter(m => m.senderId !== user.id && m.id > cursor && m.receipt_ms == null).map(m => m.id);
          while (received.length) void updateMessage(chatId, { received: received.splice(0, 100) }).catch(() => {});
        }
        cursor = nextCursor;
        const initialLoad = first;
        setMessages(previous => mergeMessages(initialLoad ? [] : previous.map(m => updates.has(m.id) ? { ...m, ...updates.get(m.id) } : m), incoming));
        first = false; setLoaded(true); setConnectionError("");
      } catch (error) {
        if (!controller.signal.aborted) {
          diagnose("poll", error, chatId);
          setConnectionError("Chat refresh interrupted. Retrying automatically.");
        }
      } finally {
        busy = false;
        if (!controller.signal.aborted) { timer = setTimeout(poll, again ? 0 : 15000); again = false; }
      }
    }
    const update = () => { void poll(); };
    const flush = (event: Event) => { (event as CustomEvent<Promise<unknown>[]>).detail.push(flushDraft()); };
    const recoverDraft = () => {
      if (dirty.current && !writeCount.current && !inFlight.current && !outbox.has(outboxId)) void flushDraft().catch(() => {});
    };
    const saveBeforeLeaving = () => {
      if (!dirty.current || writeCount.current || inFlight.current || outbox.has(outboxId)) return;
      // Browser keepalive allows the final small text edit to finish on handoff.
      clearTimeout(draftTimer.current);
      void saveView({ draft: draft.current }, true).catch(() => {});
    };
    const hidden = () => { if (document.visibilityState === "hidden") saveBeforeLeaving(); };
    window.addEventListener("pchat:invalidate", update);
    window.addEventListener("pchat:flush", flush);
    window.addEventListener("online", recoverDraft);
    window.addEventListener("pagehide", saveBeforeLeaving);
    document.addEventListener("visibilitychange", hidden);
    void poll();
    return () => {
      controller.abort(); clearTimeout(timer); clearTimeout(draftTimer.current); clearTimeout(scrollTimer.current);
      window.removeEventListener("pchat:invalidate", update);
      window.removeEventListener("pchat:flush", flush);
      window.removeEventListener("online", recoverDraft);
      window.removeEventListener("pagehide", saveBeforeLeaving);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [chatId, preferredLanguage, flushDraft, saveView, user.id, outboxId]);

  const requestTranslation = useCallback(async (ids: number[], retry = false, signal?: AbortSignal) => {
    const requestedLanguage = readingLanguage.current;
    const result = await api<{ messages: ChatMessage[] }>(`/api/chats/${chatId}/translations`, { method: "POST", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, retry }) });
    if (requestedLanguage !== readingLanguage.current) return;
    setMessages(previous => previous.map(message => {
      const updated = result.messages.find(row => row.id === message.id);
      return updated && (!updated.translation || updated.translation.targetLanguage === readingLanguage.current) ? { ...message, translation: updated.translation } : message;
    }));
  }, [chatId]);

  useEffect(() => {
    const ids = messages.filter(message => message.translation?.status === "pending" &&
      Date.now() - (translationAttempts.current.get(message.id) || 0) > 15000).slice(0, 3).map(message => message.id);
    if (!ids.length) return;
    ids.forEach(id => translationAttempts.current.set(id, Date.now()));
    void requestTranslation(ids).catch(() => {});
    // Persisted results are also picked up by other connections.
  }, [messages, requestTranslation]);

  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const saved = restore.current;
    if (saved) {
      suppressScroll.current = Date.now() + 200;
      if (saved.anchorId === null) { element.scrollTop = element.scrollHeight; nearBottom.current = true; }
      else {
        const message = element.querySelector<HTMLElement>(`[data-message-id="${saved.anchorId}"]`);
        if (message) {
          element.scrollTop += message.getBoundingClientRect().top - element.getBoundingClientRect().top + saved.anchorOffset * message.offsetHeight;
          nearBottom.current = false;
        }
      }
      restore.current = undefined;
    } else if (nearBottom.current) { suppressScroll.current = Date.now() + 200; element.scrollTop = element.scrollHeight; }
  }, [newest, messages]);

  function recordPosition() {
    const element = scroll.current;
    if (!element || !loaded || Date.now() < suppressScroll.current) return;
    nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 120;
    const top = element.getBoundingClientRect().top;
    const message = [...element.querySelectorAll<HTMLElement>("[data-message-id]")].find(node => node.getBoundingClientRect().bottom > top);
    const anchorId = nearBottom.current || !message ? null : Number(message.dataset.messageId);
    const anchorOffset = !message || anchorId === null ? 0 : Math.max(0, Math.min(1, (top - message.getBoundingClientRect().top) / (message.offsetHeight || 1)));
    if (anchorId === view.current.anchorId && Math.abs(anchorOffset - view.current.anchorOffset) < 0.02) return;
    clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => { void saveView({ anchorId, anchorOffset }).catch(() => {}); }, 350);
  }

  async function invite() {
    setInviting(true);
    setError("");
    try {
      const { token } = await api<{ token: string }>(`/api/chats/${chatId}/invite`, { method: "POST" });
      setInvitation(`${window.location.origin}/invite/${token}`);
      setCopied(false);
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to create an invitation."); }
    finally { setInviting(false); }
  }

  async function copyInvite() {
    try { await navigator.clipboard.writeText(invitation); setCopied(true); }
    catch { setError("Select and copy the invitation link below."); }
  }

  async function loadOlder() {
    if (!messages.length) return;
    setHistoryLoading(true);
    try {
      const height = scroll.current?.scrollHeight || 0;
      const top = scroll.current?.scrollTop || 0;
      const data = await api<PageData>(`/api/chats/${chatId}/messages?before=${messages[0].id}`);
      nearBottom.current = false;
      setMessages((previous) => mergeMessages(data.messages, previous));
      setMoreHistory(data.messages.length === 100);
      requestAnimationFrame(() => { if (scroll.current) scroll.current.scrollTop = top + scroll.current.scrollHeight - height; });
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to load older messages."); }
    finally { setHistoryLoading(false); }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || sending || !loaded || (!text.trim() && !file)) return;
    inFlight.current = true;
    setSending(true);
    setDelivery("Sending...");
    setError("");
    clearTimeout(draftTimer.current);
    generation.current++;
    const slow = setTimeout(() => diagnose("slow-send", undefined, chatId), 5000);
    try {
      const item = outbox.get(outboxId) ?? {
        compose: typing.current.start ? Math.round(performance.now() - typing.current.start) : 0,
        input: Math.round(typing.current.peak),
        text, file, revision: editBase.current ?? view.current.draftRevision,
        key: !file && !dirty.current && text === view.current.draft
          ? `draft-${chatId}-${view.current.draftRevision}` : crypto.randomUUID(),
        pending: outstanding.current, language: inputLanguage,
      };
      observedKey.current = undefined;
      outbox.set(outboxId, item);
      const form = new FormData();
      form.set("directSend", "1");
      form.set("draftRevision", String(item.revision));
      if (item.pending !== undefined) form.set("pendingDraft", item.pending);
      form.set("clientKey", item.key);
      form.set("text", item.text);
      form.set("sourceLanguage", item.language);
      if (item.file) form.set("file", item.file);
      for (let attempt = 0; ; attempt++) {
        try {
          const started = performance.now();
          const ack = await api<{ id: number; savedView?: ChatView }>(
            `/api/chats/${chatId}/messages`, { method: "POST", body: form }, item.file ? 120000 : 15000);
          if (!Number.isSafeInteger(ack.id) || ack.id <= 0) throw new Error("Invalid send confirmation.");
          void updateMessage(chatId, { id: ack.id, compose: item.compose, input: item.input,
            send: Math.round(performance.now() - started) }).catch(() => {});
          if (ack.savedView) view.current = ack.savedView;
          break;
        } catch (error) {
          if (observedKey.current === item.key) break;
          diagnose("send", error, chatId);
          if (attempt >= 1 || !transient(error)) throw error;
          diagnose("retry", error, chatId);
          setDelivery("Connection interrupted. Retrying...");
          await new Promise(resolve => setTimeout(resolve, 750));
        }
      }
      if (outbox.get(outboxId) === item) outbox.delete(outboxId);
      editBase.current = null; localEdit.current = false; setAlternate(null);
      dirty.current = false; draft.current = ""; setText(""); setFile(null);
      typing.current = { start: 0, peak: 0 };
      setError(""); setDelivery("Sent");
      refreshConnections();
      if (input.current) input.current.value = "";
      nearBottom.current = true;
    } catch (error) {
      setDelivery("Send not confirmed. Press Send to retry.");
      setError(error instanceof Error ? error.message : "Message was not sent. Try again.");
    } finally { clearTimeout(slow); inFlight.current = false; setSending(false); }
  }

  const canSend = loaded && !sending && Boolean(text.trim() || file);

  // Draft edits should not reformat every timestamp or reconcile the history.
  const history = useMemo(() => (
        <ol className="space-y-4">
          {messages.map((message) => <li key={message.id} data-message-id={message.id} className={`flex ${message.senderId === user.id ? "justify-end" : "justify-start"}`}>
            <article className={`max-w-[90%] rounded-2xl px-4 py-3 sm:max-w-[75%] ${message.senderId === user.id ? "bg-teal-700 text-white" : "bg-foreground/5"}`}>
              <p className="mb-1 text-xs font-medium break-all opacity-75">
                {message.senderId === user.id ? chat?.handle || "You" : message.senderName}
              </p>
              {message.text && <MessageText message={message} retry={() => requestTranslation([message.id], true)} />}
              {message.attachment && <div className="mt-2">
                {message.attachment.mime.startsWith("image/") ? <Image src={`/api/media/${message.attachment.id}`} alt={message.attachment.name} width={640} height={480} unoptimized className="h-auto max-h-80 w-auto max-w-full rounded-lg object-contain" /> :
                  <video src={`/api/media/${message.attachment.id}`} controls preload="metadata" className="max-h-80 max-w-full rounded-lg" aria-label={message.attachment.name} />}
                <a className="mt-2 block break-all text-xs underline" href={`/api/media/${message.attachment.id}`} target="_blank" rel="noopener noreferrer">{message.attachment.name}</a>
              </div>}
              <footer className="mt-2 flex flex-wrap items-baseline gap-x-2 text-[11px] opacity-65">
                <time dateTime={new Date(message.createdAt).toISOString()}>{new Date(message.createdAt).toLocaleString()}</time>
                {showIp && message.senderIp && <span className="min-w-0 break-all" dir="ltr"
                  title={message.senderIp.includes(" - ") ? "Cloudflare pseudo IPv4 - IPv6" : "Public IP address"}>
                  ({message.senderIp})
                </span>}
                {message.send_ms != null && <span title="First edit to Send, slowest input event to UI update, and send request round trip">
                  Compose {((message.compose_ms ?? 0)/1000).toFixed(1)}s · Input peak {message.input_ms}ms · Send RTT {message.send_ms}ms
                </span>}
                {message.receipt_ms != null && <span title="Server save to peer browser acknowledgement, including return trip">Peer ACK {message.receipt_ms}ms</span>}
              </footer>
            </article>
          </li>)}
        </ol>
  ), [messages, user.id, chat?.handle, requestTranslation, showIp]);

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Conversation">
      <header className="border-b border-foreground/10 px-5 py-4">
        <h1 className="text-xl font-semibold">{chat?.title || "Conversation"}</h1>
        {chat?.owned && <label className="text-xs"><input type="checkbox" checked={showIp}
          onChange={async event => {
            const enabled = event.target.checked;
            try {
              await updateMessage(chatId, { showIp: enabled });
              setShowIp(enabled);
              refreshConnections();
            } catch { setError("Could not change IP visibility."); }
          }} /> Show IP addresses for everyone</label>}
        {chat?.handle ? <LinkControls id={chatId} handle={chat.handle} /> : <>
        <p className="mt-1 text-xs text-foreground/60">{chat?.joined ? "Private conversation · live updates" : "Invite a friend to join this chat"}</p>
        {!chat?.joined && chat?.owned !== false && <button className={`${button} mt-3`} onClick={invite} disabled={inviting}>{inviting ? "Creating link…" : "Get invitation link"}</button>}
        {invitation && !chat?.joined && <div className="mt-3 flex flex-wrap items-center gap-2">
          <input aria-label="Invitation link" readOnly value={invitation} className="min-w-0 flex-1 rounded-lg border border-foreground/20 bg-background px-3 py-2 text-sm" onFocus={(event) => event.target.select()} />
          <button className={button} onClick={copyInvite}>{copied ? "Copied" : "Copy link"}</button>
          <p className="w-full text-xs text-foreground/60">Valid for 7 days. The first friend to join becomes the second participant. This link belongs to the chat and is the same on every device. Renewing it extends its validity.</p>
        </div>}
        </>}
      </header>
      <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto px-5 py-4" aria-label="Chat messages" onScroll={recordPosition}>        {moreHistory && <div className="mb-4 text-center"><button className={button} onClick={loadOlder} disabled={historyLoading}>{historyLoading ? "Loading…" : "Load older messages"}</button></div>}
        {!loaded && !connectionError && <p role="status" className="text-foreground/60">Loading messages…</p>}
        {loaded && !messages.length && <p className="text-foreground/60">Say hello. Messages and uploads will stay in this conversation.</p>}
        {history}
      </div>
      {(error || connectionError) && <p className="px-5 py-2 text-sm text-red-600" role="alert">{error || connectionError} {connectionError && <Link href="/" className="underline">Return home</Link>}</p>}
      <form onSubmit={send} className="border-t border-foreground/10 p-4">
        <p className="mb-2 text-xs text-foreground/70">Writing in {languageLabels[inputLanguage]}</p>
        <p className="mb-2 text-xs text-foreground/70">Everyone in this chat can see your IP address on messages you send.</p>
        {alternate !== null && <p className="mb-2 text-sm">Draft changed elsewhere. Your text was kept.{" "}
          <button type="button" disabled={sending} className="underline" onClick={() => {
            outbox.delete(outboxId); editBase.current = null; localEdit.current = false; dirty.current = false;
            draft.current = alternate; setText(alternate); setAlternate(null); setError(""); setDelivery("");
          }}>Use synced draft</button></p>}
        <label htmlFor={messageId} className="sr-only">Message</label>
        <textarea id={messageId} value={text} maxLength={10000} rows={2} disabled={sending || !loaded} lang={inputLanguage} placeholder={inputLanguage === "es" ? "Escribe un mensaje…" : "Write a message…"} aria-describedby="message-keyboard-hint" className="w-full resize-none rounded-xl border border-foreground/20 bg-background p-3" onChange={(event) => editDraft(event.target.value, event.timeStamp)} onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (canSend && !event.repeat) event.currentTarget.form?.requestSubmit();
          }
        }} />
        <p id="message-keyboard-hint" className="mt-1 text-xs text-foreground/60">Enter to send · Shift+Enter for a new line</p>
        <p className="mt-1 text-xs text-foreground/60" aria-live="polite">{delivery || draftStatus}</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <label className={`${button} cursor-pointer`}>Attach image or video
            <input ref={input} aria-label="Attach image or video" type="file" className="sr-only" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm" disabled={sending} onChange={(event) => {
              const chosen = event.target.files?.[0] || null;
              if (chosen && chosen.size > 25 * 1024 * 1024) { setError("The attachment exceeds 25 MB."); event.target.value = ""; return; }
              setFile(chosen); setDelivery(""); setError(""); outbox.delete(outboxId);
            }} />
          </label>
          <span className="text-xs text-foreground/60">Up to 25 MB</span>
          <button type="submit" disabled={!canSend} className={`${button} ml-auto bg-teal-700 text-white hover:bg-teal-800`}>{sending ? "Sending…" : "Send"}</button>
          <button type="button" className={button} onClick={() => window.location.replace("https://google.com/news")}>Quit</button>
        </div>
        {file && <div className="mt-2 flex items-center gap-3 text-sm"><span className="min-w-0 truncate">{file.name}</span><button type="button" className="underline" disabled={sending} onClick={() => { setFile(null); setDelivery(""); if (input.current) input.current.value = ""; outbox.delete(outboxId); }}>Remove</button></div>}
      </form>
    </section>
  );
}

function ConversationOptions({ chat, onSaved, onError }: { chat: ChatSummary; onSaved: () => void; onError: (error: string) => void }) {
  const details = useRef<HTMLDetailsElement>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const close = (event: PointerEvent) => { if (!details.current?.contains(event.target as Node)) details.current?.removeAttribute("open"); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  async function change(language: Language) {
    setSaving(true);
    try {
      await flushDrafts();
      const view = await api<ChatView>(`/api/chats/${chat.id}/view`);
      await api(`/api/chats/${chat.id}/view`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision: view.revision, inputLanguage: language }) });
      onSaved(); details.current?.removeAttribute("open");
    } catch (error) { onError(error instanceof Error ? error.message : "Unable to save writing language."); }
    finally { setSaving(false); }
  }
  async function changeState(state: "enabled" | "disabled" | "deleted") {
    if (state === "deleted" && !window.confirm("Delete this conversation for everyone? It will disappear from all chat lists and cannot be reopened. Data will be retained.")) return;
    setSaving(true);
    try {
      if (!chat.disabled) await flushDrafts();
      await api(`/api/chats/${chat.id}/state`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state }) });
      details.current?.removeAttribute("open");
      onSaved();
      if (state !== "enabled" && window.location.pathname === `/chat/${chat.id}`) window.location.replace("/");
    } catch (error) { onError(error instanceof Error ? error.message : "Unable to update conversation."); }
    finally { setSaving(false); }
  }
  return <details ref={details} className="px-3" onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); details.current?.removeAttribute("open"); details.current?.querySelector("summary")?.focus(); }
  }}>
    <summary aria-label={`Options for ${chat.title}`} className="absolute right-1 top-1 flex h-11 w-11 cursor-pointer list-none items-center justify-center rounded-lg text-xl hover:bg-foreground/10 [&::-webkit-details-marker]:hidden">⋮</summary>
    <div className="mb-3 rounded-lg border border-foreground/20 bg-background p-3 text-foreground shadow-lg">
      <label className="block text-xs">Writing language
        <select aria-label={`Writing language for ${chat.title}`} disabled={saving || chat.disabled} value={chat.inputLanguage || "en"} onChange={event => { void change(event.target.value as Language); }} className="mt-1 w-full rounded border border-foreground/20 bg-background p-2 text-sm">
          <option value="en">English</option><option value="es">Español</option>
        </select>
      </label>
      <button type="button" disabled className="mt-3 block text-left text-xs opacity-50">Download conversation · Coming soon</button>
      {chat.owned && <>
        <button type="button" disabled={saving} className="mt-3 block text-left text-sm" onClick={() => void changeState(chat.disabled ? "enabled" : "disabled")}>
          {chat.disabled ? "Enable conversation" : "Disable conversation"}
        </button>
        <button type="button" disabled={saving} className="mt-3 block text-left text-sm text-red-600" onClick={() => void changeState("deleted")}>Delete conversation</button>
      </>}
    </div>
  </details>;
}

function MessageText({ message, retry }: { message: ChatMessage; retry: () => Promise<void> }) {
  const [original, setOriginal] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");
  const translation = message.translation;
  const translated = translation?.status === "ready" && translation.text;
  return <div>
    <p lang={translated && !original ? translation.targetLanguage : message.sourceLanguage || "en"} className="whitespace-pre-wrap break-words">{translated && !original ? translation.text : message.text}</p>
    {translation && <div className="mt-2 text-xs opacity-80">
      {translated ? <><span>Translated from {message.sourceLanguage === "es" ? "Spanish" : "English"} · </span><button type="button" className="underline" onClick={() => setOriginal(value => !value)}>{original ? "Show translation" : "Show original"}</button></> :
        translation.status === "failed" ? <>Translation unavailable · <button type="button" className="underline" disabled={retrying} onClick={async () => {
          setRetrying(true); setRetryError(""); try { await retry(); } catch { setRetryError("Unable to retry. Try again."); } finally { setRetrying(false); }
        }}>{retrying ? "Retrying…" : "Retry translation"}</button></> : <span role="status">Translating… · Original shown</span>}
      {retryError && <p role="alert">{retryError}</p>}
    </div>}
  </div>;
}
