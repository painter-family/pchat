export class ChatRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function api<T>(url: string, options?: RequestInit, timeout = 15000): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const parent = options?.signal;
  if (parent?.aborted) cancel();
  parent?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, timeout);
  try {
    const response = await fetch(url, { cache: "no-store", ...options, signal: controller.signal });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new ChatRequestError(body?.error || "The request failed. Try again.", response.status);
    }
    return await response.json() as T;
  } catch (error) {
    if (parent?.aborted) throw error;
    if (controller.signal.aborted) throw new ChatRequestError("Request timed out. Check your connection.", 408);
    if (error instanceof TypeError) throw new ChatRequestError("Network unavailable. Check your connection.", 0);
    throw error;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", cancel);
  }
}

export function transient(error: unknown) {
  return error instanceof ChatRequestError && ([0, 408, 429].includes(error.status) || error.status >= 500);
}

const reported = new Map<string, number>();
export function diagnose(stage: "slow-send" | "draft" | "send" | "retry" | "poll" | "heartbeat" | "connect", error?: unknown, chatId?: string) {
  const status = error instanceof ChatRequestError ? error.status : 0;
  const key = JSON.stringify([stage, status, chatId]);
  const at = Date.now();
  if (at - (reported.get(key) ?? -Infinity) < 30000) return;
  reported.set(key, at);
  const payload = JSON.stringify({ stage, status, at, chatId });
  console.warn("pchat connection", stage, status);
  const report = () => {
    try { navigator.sendBeacon?.("/api/diagnostics", payload); } catch { /* best effort */ }
  };
  if (navigator.onLine === false) window.addEventListener("online", report, { once: true });
  else report();
}

export function refreshConnections() { window.dispatchEvent(new Event("pchat:invalidate")); }
export async function flushDrafts() {
  const pending: Promise<unknown>[] = [];
  window.dispatchEvent(new CustomEvent("pchat:flush", { detail: pending }));
  await Promise.all(pending);
}
