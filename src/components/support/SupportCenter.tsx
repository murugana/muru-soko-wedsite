"use client";

import { useEffect, useRef, useState } from "react";
import type { UiCopy } from "@/lib/content";
import type { SupportRequest } from "@/lib/types";
import { editSupportMessage, MessageForm, postSupport, SupportMessages, upsertRequest } from "./SupportThread";

type Copy = UiCopy["support"];

/** One of the guest's requests: subject, status, the conversation and a reply box. */
function RequestCard({ request, timeZone, copy, onChange }: { request: SupportRequest; timeZone: string; copy: Copy; onChange: (r: SupportRequest) => void }) {
  const resolved = request.status === "resolved";
  return (
    <li id={`request-${request.id}`} className="card scroll-mt-24 p-5 sm:p-6" data-testid="support-request" data-status={request.status}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="min-w-0 text-xl break-words">{request.subject}</h3>
        <span className={`chip ${resolved ? "" : "chip-wedding"}`} data-testid="support-status">
          {resolved ? copy.statusResolved : copy.statusOpen}
        </span>
      </div>
      <div className="mt-4">
        <SupportMessages request={request} timeZone={timeZone} copy={copy} onEdit={async (id, body) => onChange(await editSupportMessage(request.id, id, body))} />
      </div>
      <div className="mt-4">
        <MessageForm
          label={copy.replyLabel}
          submitLabel={copy.replySend}
          note={resolved ? copy.reopenNote : undefined}
          rows={2}
          testId="support-reply"
          onSend={async (body) => onChange(await postSupport(`/api/support/${request.id}/messages`, { body }))}
        />
      </div>
    </li>
  );
}

/**
 * The guest's Help page: ask for help (subject + message), then their open and resolved requests, each a
 * conversation with whoever helps. A fresh server render (RefreshOnFocus) brings new replies in.
 */
export function SupportCenter({ initial, timeZone, copy }: { initial: SupportRequest[]; timeZone: string; copy: Copy }) {
  const [requests, setRequests] = useState(initial);
  const first = useRef(initial);
  useEffect(() => {
    if (first.current === initial) return;
    first.current = initial;
    setRequests(initial);
  }, [initial]);

  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<{ subject?: string; message?: string; form?: string }>({});
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  // A notification links to /support#request-<id>: bring that request into view once the list is on screen.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id.startsWith("request-")) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, []);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    const next: typeof errors = {};
    if (!subject.trim()) next.subject = `${copy.subjectLabel.replace(/\?$/, "")} is required`;
    if (!message.trim()) next.message = `${copy.messageLabel} is required`;
    setErrors(next);
    setSent(false);
    if (next.subject || next.message) return;
    setSending(true);
    try {
      const res = await fetch("/api/support", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subject, message }) });
      const data = (await res.json().catch(() => ({}))) as { request?: SupportRequest; error?: string; issues?: Record<string, string> };
      if (!res.ok || !data.request) {
        setErrors({ subject: data.issues?.subject, message: data.issues?.message, form: data.issues ? undefined : (data.error ?? "Something went wrong") });
        return;
      }
      setRequests((cur) => upsertRequest(cur, data.request!));
      setSubject("");
      setMessage("");
      setSent(true);
    } catch {
      setErrors({ form: "Couldn't reach the server — check your connection and try again." });
    } finally {
      setSending(false);
    }
  }

  const replace = (r: SupportRequest) => setRequests((cur) => upsertRequest(cur, r));
  const open = requests.filter((r) => r.status === "open");
  const resolved = requests.filter((r) => r.status === "resolved");

  return (
    <div className="grid gap-10" data-testid="support-center" data-hydrated={hydrated ? "true" : undefined}>
      <section className="card p-5 sm:p-8" aria-labelledby="support-new-title">
        <h2 id="support-new-title" className="mb-5 text-2xl">
          {copy.newTitle}
        </h2>
        <form onSubmit={ask} noValidate className="grid gap-5" data-testid="support-new" aria-label={copy.newTitle}>
          <label className="field">
            <span>{copy.subjectLabel}</span>
            <input
              className="input"
              name="subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={copy.subjectPlaceholder}
              maxLength={120}
              aria-invalid={errors.subject ? true : undefined}
              aria-describedby={errors.subject ? "support-subject-error" : undefined}
            />
            {errors.subject ? (
              <span id="support-subject-error" className="error-text">
                {errors.subject}
              </span>
            ) : null}
          </label>
          <label className="field">
            <span>{copy.messageLabel}</span>
            <textarea
              className="input"
              name="message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={copy.messagePlaceholder}
              rows={4}
              maxLength={4000}
              aria-invalid={errors.message ? true : undefined}
              aria-describedby={errors.message ? "support-message-error" : undefined}
            />
            {errors.message ? (
              <span id="support-message-error" className="error-text">
                {errors.message}
              </span>
            ) : null}
          </label>
          {errors.form ? (
            <p role="alert" className="error-text">
              {errors.form}
            </p>
          ) : null}
          {sent ? (
            <p role="status" className="text-ocean-deep" data-testid="support-sent">
              {copy.sent}
            </p>
          ) : null}
          <div>
            <button type="submit" className="btn btn-gold" disabled={sending}>
              {sending ? copy.sending : copy.send}
            </button>
          </div>
        </form>
      </section>

      {requests.length === 0 ? (
        <p className="text-center text-ink-soft italic" data-testid="support-empty">
          {copy.empty}
        </p>
      ) : null}
      {open.length ? (
        <section aria-labelledby="support-open-title">
          <h2 id="support-open-title" className="mb-4 text-2xl">
            {copy.openTitle}
          </h2>
          <ul className="grid gap-6" data-testid="support-open">
            {open.map((r) => (
              <RequestCard key={r.id} request={r} timeZone={timeZone} copy={copy} onChange={replace} />
            ))}
          </ul>
        </section>
      ) : null}
      {resolved.length ? (
        <section aria-labelledby="support-resolved-title">
          <h2 id="support-resolved-title" className="mb-4 text-2xl">
            {copy.resolvedTitle}
          </h2>
          <ul className="grid gap-6" data-testid="support-resolved">
            {resolved.map((r) => (
              <RequestCard key={r.id} request={r} timeZone={timeZone} copy={copy} onChange={replace} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
