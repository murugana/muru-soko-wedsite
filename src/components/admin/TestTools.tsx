"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { EnableNotifications } from "@/components/EnableNotifications";
import { apiErrorMessage } from "@/lib/admin-forms";
import { formatDateTimeShort } from "@/lib/time";
import type { ReminderScheduleItem, PushTestResult } from "@/server/admin-tools";

type Msg = { kind: "ok" | "error"; text: string } | null;

/** Human-readable outcome of a test push. */
export function describePushResult(r: PushTestResult): Msg {
  if (r.pushDisabled) return { kind: "error", text: "Push sending is turned off on the server (VAPID keys are missing)." };
  if (r.devices === 0)
    return {
      kind: "error",
      text: "None of your devices are registered on this site yet. Tap “Enable notifications” above on the phone you want to test, then try again.",
    };
  if (r.delivered === 0)
    return {
      kind: "error",
      text: `Couldn't deliver to any of your ${r.devices} device${r.devices === 1 ? "" : "s"}${r.removed ? ` (${r.removed} expired registration${r.removed === 1 ? "" : "s"} removed — re-enable notifications on that device)` : ""}.`,
    };
  return {
    kind: "ok",
    text: `Sent to ${r.delivered} of your ${r.devices} device${r.devices === 1 ? "" : "s"}. It should appear within a few seconds.${r.failed ? ` ${r.failed} failed.` : ""}`,
  };
}

const STATUS_LABEL: Record<ReminderScheduleItem["status"], string> = {
  off: "No reminder",
  unpublished: "Unpublished",
  sent: "Sent",
  pending: "Scheduled",
  missed: "Too late",
};

function Result({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p role={msg.kind === "error" ? "alert" : "status"} className={`mt-3 ${msg.kind === "error" ? "error-text" : "text-ocean-deep"}`}>
      {msg.text}
    </p>
  );
}

async function post(url: string, body?: unknown): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

export function TestTools({
  myDevices,
  totalDevices,
  schedule,
  timeZone,
}: {
  myDevices: number;
  totalDevices: number;
  schedule: ReminderScheduleItem[];
  timeZone: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [pushMsg, setPushMsg] = useState<Msg>(null);
  const [eventMsg, setEventMsg] = useState<Msg>(null);
  const [runMsg, setRunMsg] = useState<Msg>(null);
  const [rowMsg, setRowMsg] = useState<Record<string, Msg>>({});
  const [startsIn, setStartsIn] = useState(10);
  const [remindBefore, setRemindBefore] = useState(5);

  const fmt = (iso: string) => `${formatDateTimeShort(iso, timeZone)} IST`;

  async function run<T>(key: string, url: string, body: unknown, onOk: (data: T) => void, onErr: (m: Msg) => void) {
    setBusy(key);
    try {
      const res = await post(url, body);
      if (!res.ok) return onErr({ kind: "error", text: await apiErrorMessage(res, "Something went wrong") });
      onOk((await res.json()) as T);
    } catch {
      onErr({ kind: "error", text: "Network error — please try again." });
    } finally {
      setBusy(null);
    }
  }

  function testPush() {
    setPushMsg(null);
    run<{ result: PushTestResult }>("push", "/api/admin/test/push", undefined, (d) => setPushMsg(describePushResult(d.result)), setPushMsg);
  }

  function createTestEvent(e: React.FormEvent) {
    e.preventDefault();
    setEventMsg(null);
    run<{ event: { startsAt: string; title: string } }>(
      "event",
      "/api/admin/test/event",
      { startsInMinutes: startsIn, reminderMinutesBefore: remindBefore },
      (d) => {
        const due = new Date(new Date(d.event.startsAt).getTime() - remindBefore * 60_000).toISOString();
        setEventMsg({
          kind: "ok",
          text: `Created “${d.event.title}”. Its reminder is due at ${fmt(due)} — your cron job will send it within a minute of that, or press “Run reminder check now” once it's due. Only admins can see or receive it.`,
        });
        router.refresh();
      },
      setEventMsg,
    );
  }

  function runCheck() {
    setRunMsg(null);
    run<{ sent: number; events: string[] }>(
      "run",
      "/api/admin/test/reminders",
      undefined,
      (d) => {
        setRunMsg({
          kind: "ok",
          text:
            d.sent === 0
              ? "Checked — no reminders are due right now. (This is the same check your cron job runs.)"
              : `Sent ${d.sent} reminder${d.sent === 1 ? "" : "s"}: ${d.events.join(", ")}.`,
        });
        router.refresh();
      },
      setRunMsg,
    );
  }

  function testReminder(id: string) {
    setRowMsg((m) => ({ ...m, [id]: null }));
    run<{ result: PushTestResult }>(
      `row-${id}`,
      `/api/admin/events/${id}/test-reminder`,
      undefined,
      (d) => setRowMsg((m) => ({ ...m, [id]: describePushResult(d.result) })),
      (msg) => setRowMsg((m) => ({ ...m, [id]: msg })),
    );
  }

  const remindOptions = [1, 2, 5, 10, 15, 30].filter((m) => m <= startsIn);

  return (
    <div className="grid gap-8" data-testid="admin-test-tools">
      <p className="text-ink-soft italic">
        Everything here goes only to <strong className="not-italic">your own devices</strong> — guests are never notified.
      </p>

      <section className="card p-5 sm:p-8" aria-labelledby="test-devices-title">
        <p className="eyebrow">Step 1</p>
        <h2 id="test-devices-title" className="mt-1 text-2xl">
          Your devices
        </h2>
        <p className="mt-3" data-testid="my-device-count">
          {myDevices === 0
            ? "None of your devices are registered for notifications on this site yet."
            : `${myDevices} of your device${myDevices === 1 ? " is" : "s are"} registered for notifications.`}{" "}
          <span className="text-ink-soft">({totalDevices} across all guests.)</span>
        </p>
        <p className="mt-2 text-sm text-ink-soft">
          Open this page on each phone you want to test and enable notifications there. Registrations belong to the site
          they were made on — enabling on a local copy doesn&apos;t register you here. On iPhone, first add the site to
          your Home Screen and open it from there.
        </p>
        <div className="mt-4">
          <EnableNotifications variant="compact" />
        </div>
      </section>

      <section className="card p-5 sm:p-8" aria-labelledby="test-push-title">
        <p className="eyebrow">Step 2</p>
        <h2 id="test-push-title" className="mt-1 text-2xl">
          Send a test notification
        </h2>
        <p className="mt-3 text-ink-soft">Sends “Test notification” to your devices right now. If this arrives, push is working.</p>
        <button type="button" className="btn btn-gold mt-4" onClick={testPush} disabled={busy !== null}>
          {busy === "push" ? "Sending…" : "Send test to my devices"}
        </button>
        <Result msg={pushMsg} />
      </section>

      <section className="card p-5 sm:p-8" aria-labelledby="test-event-title">
        <p className="eyebrow">Step 3</p>
        <h2 id="test-event-title" className="mt-1 text-2xl">
          Test an automatic reminder
        </h2>
        <p className="mt-3 text-ink-soft">
          Creates a real event, visible only to admins, that starts soon. When its reminder time arrives, your cron job
          sends the reminder exactly as it would for a real event.
        </p>
        <form onSubmit={createTestEvent} className="mt-4 grid gap-4 sm:grid-cols-2" aria-label="Create test event">
          <label className="field">
            <span>Starts in</span>
            <select
              className="input"
              value={startsIn}
              onChange={(e) => {
                const v = Number(e.target.value);
                setStartsIn(v);
                if (remindBefore > v) setRemindBefore(Math.min(5, v));
              }}
            >
              {[2, 5, 10, 15, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Remind</span>
            <select className="input" value={remindBefore} onChange={(e) => setRemindBefore(Number(e.target.value))}>
              {remindOptions.map((m) => (
                <option key={m} value={m}>
                  {m} minute{m === 1 ? "" : "s"} before
                </option>
              ))}
            </select>
          </label>
          <div className="sm:col-span-2">
            <button type="submit" className="btn btn-gold" disabled={busy !== null}>
              {busy === "event" ? "Creating…" : "Create test event"}
            </button>
          </div>
        </form>
        <Result msg={eventMsg} />
      </section>

      <section aria-labelledby="schedule-title">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <h2 id="schedule-title" className="text-2xl">
            Reminder schedule
          </h2>
          <button type="button" className="btn btn-outline" onClick={runCheck} disabled={busy !== null}>
            {busy === "run" ? "Checking…" : "Run reminder check now"}
          </button>
        </div>
        <Result msg={runMsg} />
        <ul className="card mt-3 divide-y divide-[var(--line-soft)]" data-testid="reminder-schedule">
          {schedule.length === 0 ? <li className="p-5 text-ink-soft italic">No events yet.</li> : null}
          {schedule.map((s) => (
            <li key={s.id} className="p-4 sm:p-5" data-testid="reminder-row">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-lg">
                  {s.title}
                  {s.isTest ? <span className="chip ml-2 align-middle">Test · admins only</span> : null}
                </p>
                <span className="chip" data-status={s.status}>
                  {STATUS_LABEL[s.status]}
                </span>
              </div>
              <p className="mt-1 text-sm text-ink-soft tabular-nums">
                Starts {fmt(s.startsAt)}
                {s.dueAt ? <> · reminder {s.status === "sent" && s.sentAt ? `sent ${fmt(s.sentAt)}` : `due ${fmt(s.dueAt)}`}</> : null}
              </p>
              {s.dueAt ? (
                <>
                  <button
                    type="button"
                    className="btn btn-outline mt-3 min-h-11 px-4 text-sm"
                    onClick={() => testReminder(s.id)}
                    disabled={busy !== null}
                  >
                    {busy === `row-${s.id}` ? "Sending…" : "Test reminder → me"}
                    <span className="sr-only">: {s.title}</span>
                  </button>
                  <Result msg={rowMsg[s.id] ?? null} />
                </>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
