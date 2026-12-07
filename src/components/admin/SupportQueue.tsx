"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { editSupportMessage, MessageForm, postSupport, SupportMessages, upsertRequest } from "@/components/support/SupportThread";
import { formatDateTimeShort, tzAbbreviation } from "@/lib/time";
import type { SupportHistoryEntry, SupportRequest, SupportStaffMember } from "@/lib/types";

type Filter = "open" | "resolved" | "all";

const THREAD_COPY = {
  you: "You",
  resolvedBy: "Resolved by {name}",
  reopened: "Reopened by the guest",
  edit: "Edit",
  editLabel: "Edit your reply",
  editSave: "Save",
  editCancel: "Cancel",
  edited: "edited",
};

/** One History line, e.g. "Asha Boss assigned it to Mani Kandan (was Admin Admin)". */
export function historyText(h: SupportHistoryEntry): string {
  switch (h.kind) {
    case "created":
      return `${h.actorName} opened it${h.toText ? ` · assigned to ${h.toText}` : ""}`;
    case "assigned":
      return `${h.actorName} assigned it to ${h.toText ?? "nobody"}${h.fromText ? ` (was ${h.fromText})` : " (was unassigned)"}`;
    case "replied":
      return `${h.actorName} replied`;
    case "edited":
      return `${h.actorName} edited a message`;
    case "resolved":
      return `${h.actorName} resolved it`;
    case "reopened":
      return `${h.actorName} reopened it`;
  }
}

/** "Assigned to" picker: any admin or manager can (re)assign; saves on change. */
function AssigneePicker({ request, staff, onChange }: { request: SupportRequest; staff: SupportStaffMember[]; onChange: (r: SupportRequest) => void }) {
  const current = request.staff?.assignee ?? null;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Someone no longer an admin / manager (or removed) still shows as the current assignee.
  const options = current && !staff.some((s) => s.id === current.id) ? [...staff, { id: current.id, name: current.name, role: "manager" as const }] : staff;
  async function assign(assigneeId: string) {
    if (!assigneeId || assigneeId === current?.id) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const r = await postSupport(`/api/admin/support/${request.id}/assign`, { assigneeId });
      onChange(r);
      setStatus(`Assigned to ${r.staff?.assignee?.name ?? "nobody"}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-1" data-testid="support-assignee">
      <label className="field max-w-sm">
        <span>Assigned to</span>
        <select className="input" value={current?.id ?? ""} onChange={(e) => assign(e.target.value)} disabled={busy}>
          {current ? null : <option value="">Unassigned — choose someone</option>}
          {options.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.role === "manager" ? " (manager)" : ""}
            </option>
          ))}
        </select>
      </label>
      {status ? (
        <p role="status" className="text-sm text-ink-soft">
          {status}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** History (collapsed by default): who opened, assigned, replied, edited (with the old and new text), resolved, reopened. */
function SupportHistory({ history, timeZone }: { history: SupportHistoryEntry[]; timeZone: string }) {
  return (
    <details className="rounded-sm border border-[var(--line-soft)]" data-testid="support-history">
      <summary className="cursor-pointer px-4 py-2 text-sm font-semibold">History ({history.length})</summary>
      <ol className="grid gap-2 border-t border-[var(--line-soft)] px-4 py-3 text-sm">
        {history.map((h) => (
          <li key={h.id} data-testid="support-history-entry" data-kind={h.kind} className="min-w-0">
            <span className="text-ink-soft tabular-nums">
              {formatDateTimeShort(h.createdAt, timeZone)} {tzAbbreviation(h.createdAt, timeZone)}
            </span>{" "}
            · {historyText(h)}
            {h.kind === "edited" ? (
              <span className="mt-1 grid gap-1 pl-3 text-ink-soft">
                <span className="break-words whitespace-pre-line">Before: {h.fromText}</span>
                <span className="break-words whitespace-pre-line">After: {h.toText}</span>
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    </details>
  );
}

/** One request in the queue: who asked, who it's assigned to, the conversation, Reply, (while open) Resolve, and History. */
function QueueItem({
  request,
  staff,
  timeZone,
  open,
  onToggle,
  onChange,
}: {
  request: SupportRequest;
  staff: SupportStaffMember[];
  timeZone: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  onChange: (r: SupportRequest) => void;
}) {
  const resolved = request.status === "resolved";
  const asker = `${request.guest.firstName} ${request.guest.lastName}`.trim() || "A guest no longer on the list";
  const last = `${formatDateTimeShort(request.updatedAt, timeZone)} ${tzAbbreviation(request.updatedAt, timeZone)}`;
  const waiting = !resolved && request.messages.at(-1) && !request.messages.at(-1)!.authorStaff;
  return (
    <li className="card min-w-0" data-testid="support-queue-item" data-status={request.status} data-request-id={request.id} id={`support-${request.id}`}>
      <details open={open} onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer list-none p-5 sm:px-6 [&::-webkit-details-marker]:hidden">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="min-w-0 text-xl break-words">{request.subject}</h3>
            <span className={`chip ${resolved ? "" : "chip-wedding"}`}>{resolved ? "Resolved" : waiting ? "Needs a reply" : "Open"}</span>
          </div>
          <p className="mt-1 text-sm text-ink-soft">
            {asker}
            {request.guest.partyName ? ` · ${request.guest.partyName}` : ""} · {request.messages.length} message{request.messages.length === 1 ? "" : "s"} · last {last}
            {resolved && request.resolvedByName ? ` · resolved by ${request.resolvedByName}` : ""}
          </p>
          <p className="mt-1 text-sm text-ink-soft" data-testid="support-assigned-to">
            {request.staff?.assignee ? `Assigned to ${request.staff.assignee.name}` : "Unassigned"}
          </p>
        </summary>
        <div className="grid gap-5 border-t border-[var(--line-soft)] px-5 pt-4 pb-5 sm:px-6">
          <AssigneePicker request={request} staff={staff} onChange={onChange} />
          <SupportMessages request={request} timeZone={timeZone} copy={THREAD_COPY} onEdit={async (id, body) => onChange(await editSupportMessage(request.id, id, body))} />
          <MessageForm
            label="Reply"
            submitLabel="Send reply"
            rows={2}
            testId="support-staff-reply"
            onSend={async (body) => onChange(await postSupport(`/api/admin/support/${request.id}/messages`, { body }))}
          />
          {resolved ? null : (
            <MessageForm
              label="Resolution message"
              submitLabel="Resolve"
              note="Resolves the request and sends this message to the guest."
              rows={2}
              testId="support-resolve"
              onSend={async (resolution) => onChange(await postSupport(`/api/admin/support/${request.id}/resolve`, { resolution }))}
            />
          )}
          <SupportHistory history={request.staff?.history ?? []} timeZone={timeZone} />
        </div>
      </details>
    </li>
  );
}

/**
 * Admin → Support: guests' help requests. Admins and managers can both reply, resolve and (re)assign (managers are
 * otherwise read-only). Each request has an assignee and a History (collapsed). Open requests first (longest waiting on top), then resolved. `?request=<id>` (from a notification)
 * opens that request.
 */
export function SupportQueue({ initial, staff, timeZone }: { initial: SupportRequest[]; staff: SupportStaffMember[]; timeZone: string }) {
  const [requests, setRequests] = useState(initial);
  const first = useRef(initial);
  useEffect(() => {
    if (first.current === initial) return;
    first.current = initial;
    setRequests(initial);
  }, [initial]);
  const [filter, setFilter] = useState<Filter>("open");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  // A notification links to /admin?request=<id>#support: show and open that request.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("request");
    if (!id) return;
    const r = initial.find((x) => x.id === id);
    if (!r) return;
    setFilter(r.status);
    setExpanded((cur) => new Set(cur).add(id));
    requestAnimationFrame(() => document.getElementById(`support-${id}`)?.scrollIntoView({ block: "start" }));
  }, [initial]);

  const counts = useMemo(() => ({ open: requests.filter((r) => r.status === "open").length, resolved: requests.filter((r) => r.status === "resolved").length }), [requests]);
  const shown = requests.filter((r) => filter === "all" || r.status === filter);
  const replace = (r: SupportRequest) => setRequests((cur) => upsertRequest(cur, r));
  const toggle = (id: string, open: boolean) =>
    setExpanded((cur) => {
      const next = new Set(cur);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  const filters: { id: Filter; label: string }[] = [
    { id: "open", label: `Open (${counts.open})` },
    { id: "resolved", label: `Resolved (${counts.resolved})` },
    { id: "all", label: `All (${requests.length})` },
  ];

  return (
    <section aria-labelledby="support-title" data-testid="support-queue" data-hydrated={hydrated ? "true" : undefined}>
      <h2 id="support-title" className="mb-2 text-2xl">
        Support requests
      </h2>
      <p className="mb-5 text-ink-soft">
        Guests ask for help on the Help page. Each request is assigned to an admin or manager; anyone can reassign, reply or resolve it. The guest, the assignee and everyone who helped get a notification.
      </p>
      <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Show">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`btn btn-sm ${filter === f.id ? "btn-gold" : "btn-outline"}`}
            data-testid={`support-filter-${f.id}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="text-ink-soft italic" data-testid="support-queue-empty">
          {filter === "open" ? "No open requests." : filter === "resolved" ? "No resolved requests yet." : "No requests yet."}
        </p>
      ) : (
        <ul className="grid gap-4">
          {shown.map((r) => (
            <QueueItem key={r.id} request={r} staff={staff} timeZone={timeZone} open={expanded.has(r.id)} onToggle={(o) => toggle(r.id, o)} onChange={replace} />
          ))}
        </ul>
      )}
    </section>
  );
}
