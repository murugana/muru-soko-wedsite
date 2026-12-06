"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  apiErrorMessage,
  buildNotifyPayload,
  EMPTY_INVITATION_OPTIONS,
  EMPTY_NOTIFY_FORM,
  notifyReach,
  type InvitationOptions,
  type NotifyFormValues,
} from "@/lib/admin-forms";
import type { BroadcastNotification } from "@/lib/types";
import { InvitationPicker } from "./InvitationPicker";
import { invitationLabel } from "@/lib/invitations";

/**
 * Send a push notification (+ inbox entry) to the guests holding the chosen invitations (exact match; "No invitation
 * set" = guests without one). Nothing is sent until at least one is ticked: the Send button stays disabled.
 */
export function NotifyForm({ invitationOptions = EMPTY_INVITATION_OPTIONS }: { invitationOptions?: InvitationOptions }) {
  const router = useRouter();
  const [values, setValues] = useState<NotifyFormValues>(EMPTY_NOTIFY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  // Typing / ticking before hydration is lost when React takes over the inputs; mark when the form is live.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const set = <K extends keyof NotifyFormValues>(key: K, value: NotifyFormValues[K]) => setValues((v) => ({ ...v, [key]: value }));

  const reach = notifyReach(invitationOptions, values.audience);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setResult(null);
    const { payload, errors: errs } = buildNotifyPayload(values);
    setErrors(errs);
    if (!payload) {
      setResult({
        kind: "error",
        text: errs.title || errs.body ? "Please add a title and a message." : "Please choose who to send it to.",
      });
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/admin/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        setResult({ kind: "error", text: await apiErrorMessage(res, "Could not send") });
        return;
      }
      const data = (await res.json()) as { notification: BroadcastNotification };
      const n = data.notification?.recipients ?? 0;
      const to = ` (${payload.audience.map((k) => invitationLabel(k, invitationOptions.invitations)).join(" or ")})`;
      setResult({ kind: "ok", text: `Sent to ${n} device${n === 1 ? "" : "s"}${to}.` });
      setValues(EMPTY_NOTIFY_FORM);
      router.refresh();
    } catch {
      setResult({ kind: "error", text: "Network error — please try again." });
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      data-testid="admin-notify-form"
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={onSubmit}
      noValidate
      className="grid gap-5"
      aria-label="Send notification"
    >
      <label className="field">
        <span>Title</span>
        <input className="input" name="title" value={values.title} onChange={(e) => set("title", e.target.value)} maxLength={80} />
      </label>
      <label className="field">
        <span>Message</span>
        <textarea className="input" name="body" value={values.body} onChange={(e) => set("body", e.target.value)} rows={3} maxLength={300} />
      </label>
      <label className="field">
        <span>Link (optional)</span>
        <input className="input" name="url" placeholder="/travel#transport" value={values.url} onChange={(e) => set("url", e.target.value)} />
      </label>
      <InvitationPicker
        legend="Send to"
        name="notify"
        kind="notify"
        invitations={invitationOptions.invitations}
        options={invitationOptions}
        selected={values.audience}
        onChange={(audience) => setValues((v) => ({ ...v, audience }))}
        error={errors.audience}
      />
      {result ? (
        <p role={result.kind === "error" ? "alert" : "status"} className={result.kind === "error" ? "error-text" : "text-ocean-deep"}>
          {result.text}
        </p>
      ) : null}
      <div>
        <button type="submit" className="btn btn-gold" disabled={sending || values.audience.length === 0}>
          {sending ? "Sending…" : values.audience.length === 0 ? "Send" : `Send to ${reach} guest${reach === 1 ? "" : "s"}`}
        </button>
      </div>
    </form>
  );
}
