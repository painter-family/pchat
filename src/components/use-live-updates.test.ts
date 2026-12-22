import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useLiveUpdates } from "./use-live-updates";
import { api } from "@/lib/chat-client";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

test("a stalled draft is aborted, while caller cancellation is not reported as a timeout", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn((_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  })));
  const timeout = expect(api("/view", { method: "PATCH" }, 8000)).rejects.toMatchObject({ status: 408 });
  await vi.advanceTimersByTimeAsync(8000);
  await timeout;
  const controller = new AbortController();
  const cancel = expect(api("/view", { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  controller.abort();
  await cancel;
});

test("a lost pong replaces a dead socket and going online reconnects immediately", async () => {
  vi.useFakeTimers();
  const sockets: Socket[] = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    send = vi.fn();
    close = vi.fn();
    onopen?: () => void;
    constructor() { sockets.push(this); }
  }
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ticket: "ticket" })));
  const { result } = renderHook(() => useLiveUpdates("guest"));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  act(() => sockets[0].onopen!());
  expect(result.current).toBe("Connected");
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(sockets[0].send).toHaveBeenCalledWith("ping");
  expect(sockets[0].close).toHaveBeenCalled();
  expect(result.current).toBe("Reconnecting");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(sockets).toHaveLength(2);
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(sockets).toHaveLength(3);
  act(() => sockets[2].onopen!());
  expect(result.current).toBe("Connected");
});
