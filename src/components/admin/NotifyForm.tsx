"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiErrorMessage } from "@/lib/admin-forms";
import type { BroadcastNotification } from "@/lib/types";

/** Broadcast a push notification to all guests. */
export function NotifyForm() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setResult(null);
    if (!title.trim() || !body.trim()) {
      setResult({ kind: "error", text: "Please add a title and a message." });
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/admin/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim(), body: body.trim(), ...(url.trim() ? { url: url.trim() } : {}) }),
      });
      if (!res.ok) {
        setResult({ kind: "error", text: await apiErrorMessage(res, "Could not send") });
        return;
      }
      const data = (await res.json()) as { notification: BroadcastNotification };
      const n = data.notification?.recipients ?? 0;
      setResult({ kind: "ok", text: `Sent to ${n} device${n === 1 ? "" : "s"}.` });
      setTitle("");
      setBody("");
      setUrl("");
      router.refresh();
    } catch {
      setResult({ kind: "error", text: "Network error — please try again." });
    } finally {
      setSending(false);
    }
  }

  return (
    <form data-testid="admin-notify-form" onSubmit={onSubmit} noValidate className="grid gap-5" aria-label="Send notification">
      <label className="field">
        <span>Title</span>
        <input className="input" name="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
      </label>
      <label className="field">
        <span>Message</span>
        <textarea className="input" name="body" value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={300} />
      </label>
      <label className="field">
        <span>Link (optional)</span>
        <input className="input" name="url" placeholder="/transport" value={url} onChange={(e) => setUrl(e.target.value)} />
      </label>
      {result ? (
        <p role={result.kind === "error" ? "alert" : "status"} className={result.kind === "error" ? "error-text" : "text-ocean-deep"}>
          {result.text}
        </p>
      ) : null}
      <div>
        <button type="submit" className="btn btn-gold" disabled={sending}>
          {sending ? "Sending…" : "Send to all guests"}
        </button>
      </div>
    </form>
  );
}
