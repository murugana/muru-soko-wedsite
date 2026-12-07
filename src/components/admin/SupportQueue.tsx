"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { editSupportMessage, MessageForm, postSupport, SupportMessages, upsertRequest } from "@/components/support/SupportThread";
import { formatDateTimeShort, tzAbbreviation } from "@/lib/time";
import type { SupportRequest } from "@/lib/types";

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

/** One request in the queue: who asked, the conversation, Reply, and (while open) Resolve with a message. */
function QueueItem({
  request,
  timeZone,
  open,
  onToggle,
  onChange,
}: {
  request: SupportRequest;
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
        </summary>
        <div className="grid gap-5 border-t border-[var(--line-soft)] px-5 pt-4 pb-5 sm:px-6">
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
        </div>
      </details>
    </li>
  );
}

/**
 * Admin → Support: guests' help requests. Admins and managers can both reply and resolve (managers are otherwise
 * read-only). Open requests first (longest waiting on top), then resolved. `?request=<id>` (from a notification)
 * opens that request.
 */
export function SupportQueue({ initial, timeZone }: { initial: SupportRequest[]; timeZone: string }) {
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
        Guests ask for help on the Help page. Reply here or resolve with a message; the guest and everyone who helped get a notification.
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
            <QueueItem key={r.id} request={r} timeZone={timeZone} open={expanded.has(r.id)} onToggle={(o) => toggle(r.id, o)} onChange={replace} />
          ))}
        </ul>
      )}
    </section>
  );
}
