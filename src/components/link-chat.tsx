"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, refreshConnections, flushDrafts } from "@/lib/chat-client";

const field = "min-w-0 flex-1 rounded-lg border border-foreground/20 bg-background px-3 py-2 text-sm";
const button = "rounded-lg border border-foreground/20 px-3 py-2 text-sm font-medium hover:bg-foreground/5";

export function JoinLink({ id }: { id: string }) {
  const [error, setError] = useState("");
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void api(`/api/chats/${id}/link`, { method: "POST" })
      .then(() => location.reload()).catch(e => setError(e.message));
  }, [id]);
  return <main className="p-8" role="status">{error || "Joining chat…"}</main>;
}

export function NewLinkChat({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return <form className="grid gap-2 px-4 pb-3 text-sm" onSubmit={async event => {
      event.preventDefault();
      const key = String(new FormData(event.currentTarget).get("key")).trim();
      setBusy(true);
      try {
        await flushDrafts();
        const { id } = await api<{ id: string }>("/api/chats", { method: "POST",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
        router.push("/chat/" + id);
        onClose();
      } catch (e) { setError((e as Error).message); setBusy(false); }
    }}>
      <input className={field} autoFocus name="key" aria-label="Chat key" placeholder="Optional key, e.g. pandm" maxLength={64} />
      <p className="text-xs">Anyone who knows or guesses the key can read and send messages. Leave blank for a random GUID.</p>
      <div className="flex gap-2">
        <button type="submit" className={button} disabled={busy}>{busy ? "Creating..." : "Create chat"}</button>
        <button type="button" className={button} disabled={busy} onClick={onClose}>Cancel</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>;
}

export function LinkControls({ id, handle }: { id: string; handle: string }) {
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const link = useRef<HTMLInputElement>(null);
  useEffect(() => { if (link.current) link.current.value = location.origin + "/chat/" + id; }, [id]);
  return <div className="mt-2 grid gap-2 text-sm">
    <div className="flex gap-2">
      <input ref={link} className={field} aria-label="Chat link" readOnly onFocus={e => e.target.select()} />
      <button className={button} onClick={async () => {
        try { await navigator.clipboard.writeText(link.current!.value); setCopied(true); }
        catch { link.current?.select(); setError("Copy the selected link manually."); }
      }}>{copied ? "Copied" : "Copy link"}</button>
    </div>
    <form className="flex items-center gap-2" onSubmit={async event => {
      event.preventDefault();
      const value = String(new FormData(event.currentTarget).get("handle")).trim();
      try {
        await api(`/api/chats/${id}/link`, { method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ handle: value }) });
        setError(""); refreshConnections();
      } catch (e) { setError((e as Error).message); }
    }}>
      <label htmlFor="handle">User ID</label>
      <input key={handle} className={field} id="handle" name="handle" defaultValue={handle} required maxLength={64} />
      <button className={button}>Save ID</button>
    </form>
    {error && <p role="alert" className="text-red-600">{error}</p>}
  </div>;
}
