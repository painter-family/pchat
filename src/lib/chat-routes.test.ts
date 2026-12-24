// @vitest-environment node
import { POST as join, PATCH as rename } from "@/app/api/chats/[id]/link/route";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ChatStore } from "./chat-store";
import { auth } from "@/auth";
import { GET as listChats, POST as createChat } from "@/app/api/chats/route";
import { GET as readMessages, POST as send } from "@/app/api/chats/[id]/messages/route";
import { GET as readMedia } from "@/app/api/media/[id]/route";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("./chat-store", async (original) => {
  const imported = await original<typeof import("./chat-store")>();
  return { ...imported, chatStore: () => store };
});
let store: ChatStore;
let directory: string;
const user = { id: "alice", name: "Alice", email: "alice@example.com" };
const base = "http://localhost:3000";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=", "base64");
beforeEach(() => {
  store = new ChatStore(":memory:");
  directory = mkdtempSync(path.join(os.tmpdir(), "pchat-upload-"));
  vi.stubEnv("PCHAT_DATA_DIR", directory);
  vi.stubEnv("PCHAT_STORAGE", "local");
  vi.stubEnv("AUTH_URL", base);
  vi.stubEnv("AUTH_SECRET", "unit-test-secret");
  vi.stubEnv("AUTH_GOOGLE_ID", "unit-test-client");
  vi.stubEnv("AUTH_GOOGLE_SECRET", "unit-test-client-secret");
  vi.mocked(auth).mockResolvedValue({ user, expires: "2099-01-01" } as never);
});
afterEach(() => { store.db.close(); rmSync(directory, { recursive: true }); vi.unstubAllEnvs(); vi.clearAllMocks(); });

test("anonymous API access is rejected and cross-origin writes cannot create chats", async () => {
  vi.mocked(auth).mockResolvedValue(null as never);
  expect((await listChats(new Request(base + "/api/chats"))).status).toBe(401);
  vi.mocked(auth).mockResolvedValue({ user, expires: "2099-01-01" } as never);
  expect((await createChat(new Request(base + "/api/chats", { method: "POST", headers: { Origin: "https://elsewhere.example" } }))).status).toBe(403);
  expect(store.listChats(user.id)).toEqual([]);
});

test("a photo is saved with its message, delivered privately, and supports byte-range reads", async () => {
  const { id } = store.createChat(user);
  const form = new FormData();
  form.set("text", "A photo"); form.set("clientKey", "photo-message");
  form.set("file", new File([png], "photo.png", { type: "image/png" }));
  const response = await send(new Request(base + `/api/chats/${id}/messages`, { method: "POST", headers: { Origin: base }, body: form }), { params: Promise.resolve({ id }) });
  expect(response.status).toBe(201);
  const messages = await readMessages(new Request(base + `/api/chats/${id}/messages`), { params: Promise.resolve({ id }) });
  const attachment = (await messages.json()).messages[0].attachment;
  const media = await readMedia(new Request(base + `/api/media/${attachment.id}`), { params: Promise.resolve({ id: attachment.id }) });
  expect(media.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await media.arrayBuffer())).toEqual(png);
  const range = await readMedia(new Request(base + `/api/media/${attachment.id}`, { headers: { Range: "bytes=0-7" } }), { params: Promise.resolve({ id: attachment.id }) });
  expect(range.status).toBe(206);
  expect(Buffer.from(await range.arrayBuffer())).toEqual(png.subarray(0, 8));
  vi.mocked(auth).mockResolvedValue({ user: { id: "eve" }, expires: "2099-01-01" } as never);
  expect((await readMedia(new Request(base + `/api/media/${attachment.id}`), { params: Promise.resolve({ id: attachment.id }) })).status).toBe(404);
});

test("HTML disguised as an image and oversized requests are rejected without adding messages", async () => {
  const { id } = store.createChat(user);
  const form = new FormData(); form.set("text", ""); form.set("clientKey", "bad-file");
  form.set("file", new File(["<script>alert(1)</script>"], "fake.png", { type: "image/png" }));
  expect((await send(new Request(base + `/api/chats/${id}/messages`, { method: "POST", headers: { Origin: base }, body: form }), { params: Promise.resolve({ id }) })).status).toBe(400);
  expect((await send(new Request(base + `/api/chats/${id}/messages`, { method: "POST", headers: { Origin: base, "Content-Length": "999999999" }, body: "too large" }), { params: Promise.resolve({ id }) })).status).toBe(413);
  expect(store.messages(id, user.id)).toEqual([]);
});

test("link chats allow guests without sharing authority, private chats or user IDs", async () => {
  const create = (key: string, cookie = "") => createChat(new Request(base + "/api/chats", {
    method: "POST", headers: { Origin: base, cookie }, body: JSON.stringify({ key }),
  }));
  const context = (id: string) => ({ params: Promise.resolve({ id }) });
  const enter = (id: string) => join(new Request(base + "/api/chats/" + id + "/link", {
    method: "POST", headers: { Origin: base },
  }), context(id));
  const privateId = store.createChat(user).id;
  expect((await create("pandm")).status).toBe(201);
  expect((await create("PANDM")).status).toBe(409);
  expect((await create("../invalid")).status).toBe(400);
  expect((await (await create("")).json()).id).toMatch(/^[a-f0-9-]{36}$/);
  vi.mocked(auth).mockResolvedValue(null as never);
  expect((await enter(privateId)).status).toBe(404);
  const guest = await enter("pandm");
  const cookie = guest.headers.get("set-cookie")!.split(";")[0];
  const headers = { Origin: base, cookie };
  expect((await create("another", cookie)).status).toBe(401);
  const chats = await listChats(new Request(base + "/api/chats", { headers }));
  expect((await chats.json()).chats.map((c: { handle: string }) => c.handle)).toEqual(["pandm-2"]);
  const change = (handle: string) => rename(new Request(base + "/api/chats/pandm/link", {
    method: "PATCH", headers, body: JSON.stringify({ handle }),
  }), context("pandm"));
  expect((await change("PANDM")).status).toBe(409);
  expect((await change("Molly")).status).toBe(200);
  const body = new FormData();
  body.set("text", "Hello"); body.set("clientKey", "first");
  expect((await send(new Request(base + "/api/chats/pandm/messages", { method: "POST", headers, body }), context("pandm"))).status).toBe(201);
  expect(store.messages("pandm", user.id)[0]).toMatchObject({ senderName: "Molly", chatId: "pandm" });
});

test("diagnostics require membership credentials and log only approved metadata", async () => {
  const { POST } = await import("@/app/api/diagnostics/route");
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  const report = (stage: string) => {
    const body = JSON.stringify({ stage, status: 408, at: 123, text: "private draft" });
    return POST(new Request(base + "/api/diagnostics", { method: "POST", body,
      headers: { Origin: base, "Content-Length": String(body.length) } }));
  };
  try {
    expect((await report("send")).status).toBe(204);
    expect(store.db.prepare("SELECT client_at,stage,status,chat_id FROM client_diagnostics").all())
      .toEqual([{ client_at: 123, stage: "send", status: 408, chat_id: null }]);
    expect(log).toHaveBeenCalledWith("pchat client", { stage: "send", status: 408, at: 123 });
    expect((await report("unknown")).status).toBe(400);
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await report("draft")).status).toBe(401);
    expect(log).toHaveBeenCalledTimes(1);
  } finally { log.mockRestore(); }
});

test("sender timings and peer receipts merge and only the owner controls IP visibility", async () => {
  const { PATCH } = await import("@/app/api/chats/[id]/messages/route");
  const { id, token } = store.createChat(user);
  const peer = { ...user, id: "peer", email: "peer@example.com" };
  store.joinChat(token, peer);
  const message = store.sendMessage(id, user, "test", "a", undefined, "en", "192.0.2.1");
  const url = base + "/api/chats/" + id + "/messages";
  const ctx = { params: Promise.resolve({ id }) };
  const patch = (body: object) => PATCH(new Request(url, { method: "PATCH", headers: { Origin: base },
    body: JSON.stringify(body) }), ctx);
  expect((await patch({ received: [message.id] })).status).toBe(200);
  expect(store.messages(id, user.id)[0].receipt_ms).toBeUndefined();
  expect((await patch({ showIp: false })).status).toBe(200);
  vi.mocked(auth).mockResolvedValue({ user: peer } as never);
  expect((await patch({ showIp: true })).status).toBe(403);
  expect((await patch({ received: [message.id] })).status).toBe(200);
  expect(store.messages(id, peer.id)[0].senderIp).toBeUndefined();
  vi.mocked(auth).mockResolvedValue({ user } as never);
  expect((await patch({ id: message.id, compose: 500, input: 12, send: 81 })).status).toBe(200);
  const page = await (await readMessages(new Request(url + "?after=" + message.id), ctx)).json();
  expect(page.updates[0]).toMatchObject({ senderIp: null, input_ms: 12, send_ms: 81, receipt_ms: expect.any(Number) });
  expect((await patch({ showIp: true })).status).toBe(200);
  expect(store.messages(id, peer.id)[0].senderIp).toBe("192.0.2.1");
});

test("mixed-case shared links resolve without exposing private chats", async () => {
  const { sharedChatKey, createLinkChat } = await import("./link-chat");
  await createLinkChat(user, "PaulTest");
  expect(await sharedChatKey("paultest")).toBe("PaulTest");
  expect(await sharedChatKey("PAULTEST")).toBe("PaulTest");
  expect(await sharedChatKey(store.createChat(user).id)).toBeUndefined();
  expect(await sharedChatKey("missing")).toBeUndefined();
});

test("owner can suspend and restore a full page, then retire it without erasing history", async () => {
  const { PATCH } = await import("@/app/api/chats/[id]/state/route");
  const { createLinkChat, joinLinkChat } = await import("./link-chat");
  const { id } = await createLinkChat(user, "history");
  const peer = { ...user, id: "bob", email: "bob@example.com" };
  await joinLinkChat(id, peer);
  for (let i = 0; i < 100; i++) store.sendMessage(id, user, "history", String(i));
  const ctx = { params: Promise.resolve({ id }) };
  const state = (state: string) => PATCH(new Request(base + "/api/chats/history/state", {
    method: "PATCH", headers: { Origin: base }, body: JSON.stringify({ state }),
  }), ctx);
  vi.mocked(auth).mockResolvedValue({ user: peer } as never);
  expect((await state("deleted")).status).toBe(403);
  vi.mocked(auth).mockResolvedValue({ user } as never);
  expect((await state("disabled")).status).toBe(200);
  expect(store.listChats(user.id)[0].disabled).toBe(true);
  expect(store.listChats(peer.id)).toHaveLength(0);
  expect(() => store.messages(id, peer.id)).toThrow();
  await expect(joinLinkChat(id, peer)).rejects.toThrow();
  expect((await state("enabled")).status).toBe(200);
  const response = await readMessages(new Request(base + "/api/chats/history/messages"), ctx);
  expect((await response.json()).messages).toHaveLength(100);
  expect((await state("deleted")).status).toBe(200);
  expect(store.listChats(user.id)).toHaveLength(0);
  expect((await state("enabled")).status).toBe(403);
  expect(store.db.prepare("SELECT count(*) n FROM messages WHERE chat_id=?").get(id)?.n).toBe(100);
});
