"use client";
import { useEffect, useState } from "react";
import { api, diagnose, refreshConnections } from "@/lib/chat-client";

export function useLiveUpdates(userId: string) {
  const [status, setStatus] = useState("Connecting");
  useEffect(() => {
    let attempt: AbortController | undefined;
    let connection: WebSocket | EventSource | undefined;
    let retry: ReturnType<typeof setTimeout>;
    let heartbeat: ReturnType<typeof setInterval>;
    let deadline: ReturnType<typeof setTimeout>;
    let failures = 0;

    function stop() {
      clearTimeout(retry); clearInterval(heartbeat); clearTimeout(deadline);
      attempt?.abort();
      if (connection) {
        connection.onopen = connection.onmessage = connection.onerror = null;
        if ("onclose" in connection) connection.onclose = null;
        connection.close();
        connection = undefined;
      }
    }
    function reconnect() {
      stop();
      if (!navigator.onLine) { setStatus("Offline"); return; }
      setStatus("Reconnecting");
      retry = setTimeout(connect, Math.min(30000, 1000 * 2 ** Math.min(failures++, 5)));
    }
    function opened() {
      clearTimeout(deadline);
      failures = 0;
      setStatus("Connected");
      refreshConnections();
    }
    async function connect() {
      stop();
      if (!navigator.onLine) { setStatus("Offline"); return; }
      attempt = new AbortController();
      const { signal } = attempt;
      try {
        const data = await api<{ kind: string; ticket?: string }>("/api/live-ticket", { method: "POST", signal });
        if (signal.aborted) return;
        deadline = setTimeout(() => { diagnose("connect"); reconnect(); }, 12000);
        if (data.kind === "sse" && typeof EventSource !== "undefined") {
          const source = new EventSource("/api/events"); connection = source;
          source.onopen = opened;
          source.onmessage = refreshConnections;
          source.onerror = reconnect;
        } else if (data.ticket) {
          const url = new URL("/api/live", window.location.origin);
          url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
          const socket = new WebSocket(url, ["pchat.v1", "ticket." + data.ticket]); connection = socket;
          socket.onopen = () => {
            opened();
            heartbeat = setInterval(() => {
              if (socket.readyState !== WebSocket.OPEN) return reconnect();
              deadline = setTimeout(() => { diagnose("heartbeat"); reconnect(); }, 10000);
              socket.send("ping");
            }, 20000);
          };
          socket.onmessage = event => {
            if (event.data === "pong") clearTimeout(deadline);
            else refreshConnections();
          };
          socket.onclose = reconnect;
          socket.onerror = reconnect;
        } else { clearTimeout(deadline); setStatus("Polling"); }
      } catch (error) {
        if (!signal.aborted) { diagnose("connect", error); reconnect(); }
      }
    }
    const resume = () => {
      if (document.visibilityState === "visible") {
        setStatus("Reconnecting");
        refreshConnections();
        void connect();
      }
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("offline", reconnect);
    window.addEventListener("pageshow", resume);
    void connect();
    return () => {
      stop();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", reconnect);
      window.removeEventListener("pageshow", resume);
    };
  }, [userId]);
  return status;
}
