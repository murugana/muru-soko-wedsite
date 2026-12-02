"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/lib/admin-forms";
import type { ArrivalReminderResponse } from "@/lib/types";

export interface ReminderDefaults {
  title: string;
  body: string;
}

async function callReminder(body: { title: string; body: string; dryRun?: boolean }): Promise<{ data: ArrivalReminderResponse | null; message: string | null }> {
  const res = await fetch("/api/admin/notify/arrival-reminder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) return { data: null, message: await apiErrorMessage(res, "Could not send the reminder") };
  return { data: (await res.json()) as ArrivalReminderResponse, message: null };
}

const guestsLabel = (n: number) => `${n} guest${n === 1 ? "" : "s"}`;
const partiesLabel = (n: number) => `${n} part${n === 1 ? "y" : "ies"}`;

/**
 * "Remind missing guests": asks the server who it would reach (dry run), shows the exact count + names and the
 * editable message, and only then sends (push + inbox entry for exactly those guests, linking to /travel#arrival).
 */
export function ArrivalReminder({ missingParties, defaults }: { missingParties: number; defaults: ReminderDefaults }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(defaults.title);
  const [body, setBody] = useState(defaults.body);
  const [preview, setPreview] = useState<ArrivalReminderResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  async function start() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const { data, message } = await callReminder({ title, body, dryRun: true });
      if (!data) return setError(message);
      setPreview(data);
      setOpen(true);
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!title.trim() || !body.trim()) return setError("Please enter a title and a message.");
    setBusy(true);
    try {
      const { data, message } = await callReminder({ title, body });
      if (!data) return setError(message);
      setNotice(`Reminder sent to ${guestsLabel(data.counts.guests)} in ${partiesLabel(data.counts.parties)}.`);
      setOpen(false);
      setPreview(null);
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid w-full gap-3 sm:w-auto" data-testid="arrival-reminder" data-hydrated={hydrated ? "true" : undefined}>
      {!open ? (
        <div>
          <button type="button" className="btn btn-outline btn-sm" disabled={!hydrated || busy || missingParties === 0} onClick={start}>
            {busy ? "Checking…" : "Remind missing guests"}
          </button>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="text-ocean-deep">
          {notice}
        </p>
      ) : null}
      {error && !open ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      {open && preview ? (
        <form data-testid="arrival-reminder-confirm" onSubmit={send} noValidate className="grid gap-3" aria-label="Remind missing guests">
          <p role="status" data-testid="arrival-reminder-reach" data-guests={preview.counts.guests} data-parties={preview.counts.parties}>
            {preview.counts.guests === 0
              ? "Nobody is missing arrival details now — nothing to send."
              : `This reminder goes to ${guestsLabel(preview.counts.guests)} in ${partiesLabel(preview.counts.parties)} that haven't added arrival details, as a push notification and in their Notifications inbox (linking to the arrival form on the Getting There page).`}
          </p>
          {preview.counts.guests > 0 ? (
            <details>
              <summary className="cursor-pointer text-ink-soft">Who gets it</summary>
              <ul className="mt-2 grid gap-1" data-testid="arrival-reminder-recipients">
                {preview.parties.map((p) => (
                  <li key={p.guests[0].id}>
                    {p.partyName ? <strong className="font-semibold">{p.partyName}: </strong> : null}
                    {p.guests.map((g) => `${g.firstName} ${g.lastName}`).join(", ")}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <label className="field">
            <span>Reminder title</span>
            <input className="input" name="title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field">
            <span>Reminder message</span>
            <textarea className="input" name="body" rows={3} value={body} maxLength={1000} onChange={(e) => setBody(e.target.value)} />
          </label>
          {error ? (
            <p role="alert" className="error-text">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <button type="submit" className="btn btn-gold btn-sm" disabled={busy || preview.counts.guests === 0}>
              {busy ? "Sending…" : `Send to ${guestsLabel(preview.counts.guests)}`}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setOpen(false);
                setPreview(null);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
