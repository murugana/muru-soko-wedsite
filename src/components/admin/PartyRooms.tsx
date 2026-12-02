"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/lib/admin-forms";
import { EMPTY_ROOM_FORM, formToRooms, roomSummary, roomToForm, type RoomFormValues } from "@/lib/party-rooms";
import type { GuestRecord, PartyRoom, PartyRoomInput, PartyRoomsResponse } from "@/lib/types";

/** POST the party rooms procedure for one party. `data` is the procedure's response (also on 400). */
export async function callPartyRooms(
  partyName: string,
  rooms: PartyRoomInput[],
  dryRun: boolean,
): Promise<{ data: PartyRoomsResponse | null; message: string | null }> {
  const res = await fetch("/api/admin/parties/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parties: [{ partyName, rooms }], ...(dryRun ? { dryRun: true } : {}) }),
  });
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as PartyRoomsResponse | null;
  if (body && Array.isArray(body.results)) return { data: body, message: res.ok ? null : (body.error ?? null) };
  return { data: null, message: await apiErrorMessage(res, "Could not save the rooms") };
}

const ACTION_LABEL = { add: "New", update: "Changed", remove: "Removed", unchanged: "No change" } as const;

/**
 * Rooms of one party in the admin "By party" view: the list (or the members' own room numbers while the party has no
 * rooms) and an editor — add / edit / remove rooms → "Preview changes" (dry run) → "Save rooms" (only after a clean
 * preview; any edit drops it). Everything goes through POST /api/admin/parties/rooms.
 */
export function PartyRooms({ partyName, rooms, members }: { partyName: string; rooms: PartyRoom[]; members: GuestRecord[] }) {
  const [editing, setEditing] = useState(false);
  const fallback = members.filter((m) => m.accommodation.roomNumber).map((m) => `${m.accommodation.roomNumber} (${m.firstName})`);
  return (
    <div className="mt-2 text-sm" data-testid="party-rooms-admin" data-rooms={rooms.length}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="label">Rooms</p>
        {!editing ? (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing(true)} aria-label={`Edit rooms of ${partyName}`}>
            {rooms.length ? "Edit rooms" : "Add rooms"}
          </button>
        ) : null}
      </div>
      {rooms.length ? (
        <ol className="mt-1 grid gap-1">
          {rooms.map((r, i) => (
            <li key={i} data-testid="party-room-line">
              {roomSummary(r)}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-1 text-ink-soft italic">
          {fallback.length ? `No party rooms yet · from guest details: ${fallback.join(", ")}` : "No party rooms yet."}
        </p>
      )}
      {editing ? <PartyRoomsEditor partyName={partyName} rooms={rooms} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}

export function PartyRoomsEditor({ partyName, rooms, onClose }: { partyName: string; rooms: PartyRoom[]; onClose: () => void }) {
  const router = useRouter();
  const [rows, setRows] = useState<RoomFormValues[]>(() => (rooms.length ? rooms.map(roomToForm) : [{ ...EMPTY_ROOM_FORM }]));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{ rooms: PartyRoomInput[]; data: PartyRoomsResponse } | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const edit = (next: RoomFormValues[]) => {
    setRows(next);
    setPreview(null);
    setMsg(null);
  };
  const setField = <K extends keyof RoomFormValues>(i: number, k: K, v: RoomFormValues[K]) => edit(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  async function onPreview(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const built = formToRooms(rows);
    setErrors(built.errors);
    if (!built.rooms) return;
    setBusy(true);
    try {
      const { data, message } = await callPartyRooms(partyName, built.rooms, true);
      const r = data?.results[0];
      if (!data || !r) return setMsg({ kind: "error", text: message ?? "Could not preview the rooms." });
      if (r.action === "error") {
        setErrors(r.errors ?? {});
        return setMsg({ kind: "error", text: Object.values(r.errors ?? {})[0] ?? "Please check the rooms." });
      }
      setPreview({ rooms: built.rooms, data });
    } catch {
      setMsg({ kind: "error", text: "Network error — please try again." });
    } finally {
      setBusy(false);
    }
  }

  async function onSave() {
    if (!preview) return;
    setBusy(true);
    setMsg(null);
    try {
      const { data, message } = await callPartyRooms(partyName, preview.rooms, false);
      const r = data?.results[0];
      if (!r || r.action === "error") {
        setPreview(null);
        setErrors(r?.errors ?? {});
        return setMsg({ kind: "error", text: message ?? "Could not save the rooms." });
      }
      setMsg({ kind: "ok", text: r.action === "unchanged" ? "No changes to save." : `Saved the rooms of ${r.party?.name ?? partyName}.` });
      setPreview(null);
      router.refresh();
    } catch {
      setMsg({ kind: "error", text: "Network error — please try again." });
    } finally {
      setBusy(false);
    }
  }

  const result = preview?.data.results[0];
  const changes = result?.rooms.filter((c) => c.action !== "unchanged").length ?? 0;
  const input = (i: number, k: Exclude<keyof RoomFormValues, "extraBed">, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => {
    const err = errors[`rooms.${i}.${k}`];
    return (
      <label className="field">
        <span>{label}</span>
        <input
          className="input"
          value={rows[i][k]}
          onChange={(e) => setField(i, k, e.target.value)}
          aria-label={`Room ${i + 1} · ${label}`}
          aria-invalid={err ? true : undefined}
          {...props}
        />
        {err ? <span className="error-text">{err}</span> : null}
      </label>
    );
  };

  return (
    <form
      data-testid="party-rooms-form"
      data-hydrated={hydrated ? "true" : undefined}
      aria-label={`Rooms of ${partyName}`}
      onSubmit={onPreview}
      noValidate
      className="mt-3 grid gap-4 border-t border-[var(--line-soft)] pt-3"
    >
      {rows.map((_, i) => {
        const change = result?.rooms[i];
        return (
          <fieldset key={i} className="grid gap-3 border border-[var(--line-soft)] p-3" data-testid="party-room-edit" data-change={change?.action}>
            <legend className="px-1 text-base">
              Room {i + 1}
              {change ? <span className="chip ml-2 align-middle">{ACTION_LABEL[change.action]}</span> : null}
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {input(i, "roomNumber", "Room number", { placeholder: "to be assigned" })}
              {input(i, "people", "People", { type: "number", inputMode: "numeric", min: 1, max: 50, step: 1 })}
            </div>
            {input(i, "occupants", "Who's in it", { placeholder: "e.g. Ram, Priya + 2 kids" })}
            <label className="check">
              <input type="checkbox" checked={rows[i].extraBed} onChange={(e) => setField(i, "extraBed", e.target.checked)} aria-label={`Room ${i + 1} · Extra bed`} />
              Extra bed
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              {input(i, "hotelName", "Hotel (if different)")}
              {input(i, "checkIn", "Check-in (if different)", { type: "date" })}
              {input(i, "checkOut", "Check-out (if different)", { type: "date" })}
            </div>
            {input(i, "notes", "Notes")}
            <div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => edit(rows.filter((__, j) => j !== i))}>
                Remove room {i + 1}
              </button>
            </div>
          </fieldset>
        );
      })}
      {result
        ? result.rooms
            .filter((c) => c.action === "remove")
            .map((c) => (
              <p key={c.index} className="text-rose" data-testid="party-room-removed">
                Room {c.index + 1} will be removed: {c.from ? roomSummary(c.from) : ""}
              </p>
            ))
        : null}
      {errors.rooms || errors.partyName || errors._ ? <p className="error-text">{errors.rooms ?? errors.partyName ?? errors._}</p> : null}
      {preview ? (
        <p role="status" data-testid="party-rooms-preview" data-changes={changes}>
          {changes ? `Preview: ${changes} room change${changes === 1 ? "" : "s"}. Nothing is saved until you click Save rooms.` : "No changes to save."}
        </p>
      ) : null}
      {msg ? (
        <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "error-text" : "text-ocean-deep"}>
          {msg.text}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-outline btn-sm" onClick={() => edit([...rows, { ...EMPTY_ROOM_FORM }])}>
          Add room
        </button>
        <button type="submit" className="btn btn-outline btn-sm" disabled={busy || !hydrated}>
          Preview changes
        </button>
        <button type="button" className="btn btn-gold btn-sm" disabled={busy || !preview || changes === 0} onClick={onSave}>
          Save rooms
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Close
        </button>
      </div>
    </form>
  );
}
