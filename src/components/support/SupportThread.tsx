"use client";

import { useState } from "react";
import { formatDateTimeShort, tzAbbreviation } from "@/lib/time";
import type { ApiError, SupportRequest } from "@/lib/types";

/** POST JSON → the updated request, or throw with the server's message (field issue first). */
export async function postSupport(url: string, body: unknown): Promise<SupportRequest> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Couldn't reach the server — check your connection and try again.");
  }
  const data = (await res.json().catch(() => ({}))) as { request?: SupportRequest } & Partial<ApiError>;
  if (!res.ok || !data.request) {
    const issue = data.issues ? Object.values(data.issues)[0] : undefined;
    throw new Error(issue ?? data.error ?? "Something went wrong");
  }
  return data.request;
}

/** Replace a request in a list (or add it on top). */
export function upsertRequest(list: SupportRequest[], r: SupportRequest): SupportRequest[] {
  return list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [r, ...list];
}

export interface ThreadCopy {
  you: string;
  resolvedBy: string;
  reopened: string;
}

/** The messages of one request, oldest first. A resolution is set apart; "mine" are labelled with `copy.you`. */
export function SupportMessages({ request, timeZone, copy }: { request: SupportRequest; timeZone: string; copy: ThreadCopy }) {
  return (
    <ol className="grid gap-3" data-testid="support-messages">
      {request.messages.map((m) => {
        const when = `${formatDateTimeShort(m.createdAt, timeZone)} ${tzAbbreviation(m.createdAt, timeZone)}`;
        const who = m.mine ? copy.you : m.authorName;
        const resolution = m.kind === "resolution";
        return (
          <li
            key={m.id}
            data-testid="support-message"
            data-kind={m.kind}
            data-mine={m.mine ? "true" : undefined}
            className={`min-w-0 rounded-sm border px-4 py-3 ${
              resolution
                ? "border-ocean/40 bg-[rgba(95,122,136,0.08)]"
                : m.authorStaff
                  ? "border-[var(--line)] bg-[rgba(154,110,42,0.06)]"
                  : "border-[var(--line-soft)] bg-paper"
            }`}
          >
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-ink-soft">
              <span className="font-semibold text-ink">
                {resolution ? copy.resolvedBy.replace("{name}", who) : who}
                {m.kind === "reopened" ? <span className="ml-2 font-normal italic">· {copy.reopened}</span> : null}
              </span>
              <time dateTime={m.createdAt} className="tabular-nums">
                {when}
              </time>
            </p>
            <p className="mt-1 break-words whitespace-pre-line">{m.body}</p>
          </li>
        );
      })}
    </ol>
  );
}

/** A textarea + submit button that sends one message; clears on success, shows the server's error otherwise. */
export function MessageForm({
  label,
  submitLabel,
  note,
  onSend,
  testId,
  rows = 3,
  required = true,
}: {
  label: string;
  submitLabel: string;
  note?: string;
  onSend: (text: string) => Promise<void>;
  testId: string;
  rows?: number;
  required?: boolean;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (required && !text.trim()) {
      setError(`${label} is required`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSend(text);
      setText("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} noValidate className="grid gap-3" data-testid={testId} aria-label={label}>
      <label className="field">
        <span>{label}</span>
        <textarea className="input" value={text} onChange={(e) => setText(e.target.value)} rows={rows} maxLength={4000} aria-invalid={error ? true : undefined} />
      </label>
      {note ? <p className="text-sm text-ink-soft italic">{note}</p> : null}
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      <div>
        <button type="submit" className="btn btn-outline btn-sm" disabled={busy}>
          {busy ? "Sending…" : submitLabel}
        </button>
      </div>
    </form>
  );
}
