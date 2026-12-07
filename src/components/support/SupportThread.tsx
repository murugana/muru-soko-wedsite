"use client";

import { useState } from "react";
import { formatDateTimeShort, tzAbbreviation } from "@/lib/time";
import type { ApiError, SupportRequest } from "@/lib/types";

/** POST (or PATCH) JSON → the updated request, or throw with the server's message (field issue first). */
export async function postSupport(url: string, body: unknown, method: "POST" | "PATCH" = "POST"): Promise<SupportRequest> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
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

/** Save an edit of one's own message → the updated request. */
export const editSupportMessage = (requestId: string, messageId: string, body: string) =>
  postSupport(`/api/support/${requestId}/messages/${messageId}`, { body }, "PATCH");

/** Replace a request in a list (or add it on top). */
export function upsertRequest(list: SupportRequest[], r: SupportRequest): SupportRequest[] {
  return list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [r, ...list];
}

export interface ThreadCopy {
  you: string;
  resolvedBy: string;
  reopened: string;
  edit: string;
  editLabel: string;
  editSave: string;
  editCancel: string;
  edited: string;
}

/** Inline editor for one's own message: the text, Save and Cancel; shows the server's error. */
function EditMessage({ initial, copy, onSave, onDone }: { initial: string; copy: ThreadCopy; onSave: (text: string) => Promise<void>; onDone: () => void }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!text.trim()) {
      setError(`${copy.editLabel} is required`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(text);
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} noValidate className="mt-2 grid gap-2" data-testid="support-edit-form">
      <label className="field">
        <span className="sr-only">{copy.editLabel}</span>
        <textarea className="input" value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000} aria-invalid={error ? true : undefined} autoFocus />
      </label>
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button type="submit" className="btn btn-outline btn-sm" disabled={busy}>
          {busy ? "Saving…" : copy.editSave}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDone} disabled={busy}>
          {copy.editCancel}
        </button>
      </div>
    </form>
  );
}

/**
 * The messages of one request, oldest first. A resolution is set apart; "mine" are labelled with `copy.you`.
 * With `onEdit`, the viewer's own messages (never a resolution) get an Edit button; edited ones say so.
 */
export function SupportMessages({
  request,
  timeZone,
  copy,
  onEdit,
}: {
  request: SupportRequest;
  timeZone: string;
  copy: ThreadCopy;
  onEdit?: (messageId: string, body: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <ol className="grid gap-3" data-testid="support-messages">
      {request.messages.map((m) => {
        const when = `${formatDateTimeShort(m.createdAt, timeZone)} ${tzAbbreviation(m.createdAt, timeZone)}`;
        const who = m.mine ? copy.you : m.authorName;
        const resolution = m.kind === "resolution";
        const editable = !!onEdit && m.mine && !resolution;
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
              <span className="flex items-baseline gap-2">
                <time dateTime={m.createdAt} className="tabular-nums">
                  {when}
                </time>
                {m.editedAt ? (
                  <span className="italic" data-testid="support-edited">
                    · {copy.edited}
                  </span>
                ) : null}
              </span>
            </p>
            {editable && editing === m.id ? (
              <EditMessage initial={m.body} copy={copy} onSave={(text) => onEdit(m.id, text)} onDone={() => setEditing(null)} />
            ) : (
              <>
                <p className="mt-1 break-words whitespace-pre-line">{m.body}</p>
                {editable ? (
                  <button type="button" className="mt-1 text-sm text-ink-soft underline underline-offset-2" onClick={() => setEditing(m.id)} data-testid="support-edit">
                    {copy.edit}
                  </button>
                ) : null}
              </>
            )}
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
