"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/lib/admin-forms";
import { peopleLabel } from "@/lib/arrival";
import { roomToInput } from "@/lib/party-rooms";
import { roomCounts, searchRooms } from "@/lib/rooms";
import type { BedType, PartyRoom, RoomInput, RoomsResponse, RoomWithParties } from "@/lib/types";
import { callPartyRooms, RoomNeeds } from "./PartyRooms";
import { useReadOnly } from "./ReadOnly";

/** A party as the Rooms tab needs it: name and its rooms (same order as the procedure). */
export interface RoomsTabParty {
  key: string;
  name: string;
  rooms: PartyRoom[];
  /** The party's guests ("First Last"), so the search finds a room by a guest's name. */
  members?: string[];
}

const FLOORS: [string, string][] = [
  ["", "Not known"],
  ["0", "Ground floor"],
  ["1", "First floor"],
  ["2", "Second floor"],
  ["3", "Third floor"],
];
const BEDS: [string, string][] = [
  ["", "Not known"],
  ["king", "King bed"],
  ["twin", "Twin beds"],
];

export function floorText(floor: number | null): string | null {
  if (floor == null) return null;
  return FLOORS.find(([v]) => v === String(floor))?.[1] ?? `Floor ${floor}`;
}

/** "Room 7 · Ground floor · King bed · 1 extra bed · hotel no. 214" */
export function roomLine(r: RoomWithParties): string {
  return [
    `Room ${r.label}`,
    r.hotelName,
    floorText(r.floor),
    r.bedType === "king" ? "King bed" : r.bedType === "twin" ? "Twin beds" : null,
    r.extraBeds ? `${r.extraBeds} extra bed${r.extraBeds === 1 ? "" : "s"}` : "no extra bed",
    `max ${r.maxAdults} adult${r.maxAdults === 1 ? "" : "s"}${r.maxKids ? ` + ${r.maxKids} kid${r.maxKids === 1 ? "" : "s"}` : ""}`,
    r.roomNumber ? `hotel no. ${r.roomNumber}` : "hotel no. not yet",
  ]
    .filter(Boolean)
    .join(" · ");
}

async function callRooms(body: { rooms?: RoomInput[]; remove?: string[] }): Promise<string | null> {
  try {
    const res = await fetch("/api/admin/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res
      .clone()
      .json()
      .catch(() => null)) as RoomsResponse | null;
    if (data && Array.isArray(data.results)) {
      const bad = data.results.find((r) => r.action === "error");
      return bad ? (Object.values(bad.errors ?? {})[0] ?? data.error ?? "Please check the room.") : null;
    }
    return await apiErrorMessage(res, "Could not save the room");
  } catch {
    return "Network error — please try again.";
  }
}

/**
 * Admin → Rooms: the room list (rooms 1–40 at the resort, other hotels later) with floor, beds and the hotel's number,
 * and which party rooms are in each. Room details go through POST /api/admin/rooms; assigning goes through the party
 * rooms procedure (a party room's "Room in the room list").
 */
export function RoomsAdmin({ rooms, parties }: { rooms: RoomWithParties[]; parties: RoomsTabParty[] }) {
  const [filter, setFilter] = useState<"all" | "free" | "ground" | "first">("all");
  const [query, setQuery] = useState("");
  const counts = roomCounts(rooms);
  const members = Object.fromEntries(parties.map((p) => [p.key, p.members ?? []]));
  const shown = searchRooms(rooms, query, members).filter((r) =>
    filter === "free" ? r.entries.length === 0 : filter === "ground" ? r.floor === 0 : filter === "first" ? r.floor === 1 : true,
  );
  const unassigned = parties.flatMap((p) => p.rooms.map((r, i) => ({ p, r, i })).filter(({ r }) => !r.room));
  const readOnly = useReadOnly();
  return (
    <div className="grid gap-6">
      <section className="card p-5 sm:p-8" aria-labelledby="rooms-title">
        <h2 id="rooms-title" className="text-2xl">
          Room list
        </h2>
        <p className="mt-2 text-sm text-ink-soft" data-testid="room-counts">
          {counts.total} rooms · {counts.ground} ground floor · {counts.first} first floor
          {counts.otherFloor ? ` · ${counts.otherFloor} other / not known` : ""} · {counts.assigned} assigned · {counts.total - counts.assigned} free
        </p>
        <p className="mt-2 text-sm text-ink-soft">
          Room 1–40 is your own numbering; the hotel&apos;s room number is added once the hotel tells you. Guests see the hotel&apos;s number, the floor (and
          whether there are stairs) and whether there&apos;s an extra bed.
        </p>
        <label className="mt-4 block">
          <span className="sr-only">Search rooms</span>
          <input
            className="input"
            type="search"
            placeholder="Search rooms, guests or parties"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="room-search"
          />
        </label>
        <div role="group" aria-label="Show" className="mt-4 flex flex-wrap gap-2">
          {(
            [
              ["all", "All"],
              ["free", "Free"],
              ["ground", "Ground floor"],
              ["first", "First floor"],
            ] as const
          ).map(([v, label]) => (
            <button key={v} type="button" className={`btn btn-sm ${filter === v ? "btn-gold" : "btn-outline"}`} aria-pressed={filter === v} onClick={() => setFilter(v)}>
              {label}
            </button>
          ))}
        </div>
      </section>

      <ul className="card divide-y divide-[var(--line-soft)] text-sm" aria-label="Rooms">
        {shown.length === 0 ? <li className="p-5 text-ink-soft italic">{rooms.length ? "No rooms match." : "No rooms yet — add them below."}</li> : null}
        {shown.map((r) => (
          <RoomRow key={r.label} room={r} parties={parties} unassigned={unassigned} />
        ))}
      </ul>

      {readOnly ? null : (
      <section className="card p-5 sm:p-8" aria-labelledby="room-add-title">
        <h2 id="room-add-title" className="mb-5 text-2xl">
          Add a room
        </h2>
        <RoomForm room={null} />
      </section>
      )}
    </div>
  );
}

function RoomRow({
  room,
  parties,
  unassigned,
}: {
  room: RoomWithParties;
  parties: RoomsTabParty[];
  unassigned: { p: RoomsTabParty; r: PartyRoom; i: number }[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [pick, setPick] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const readOnly = useReadOnly();

  /** Set party room `index` of `party` (or a new one, index -1) to this room / no room, through the party rooms procedure. */
  async function setPartyRoom(party: RoomsTabParty, index: number, label: string | null) {
    setBusy(true);
    setMsg(null);
    try {
      const next = party.rooms.map((r, i) => (i === index ? { ...r, room: label } : r));
      if (index < 0) next.push({ roomNumber: null, occupants: null, people: null, extraBed: false, hotelName: null, checkIn: null, checkOut: null, notes: null, room: label });
      const { data, message } = await callPartyRooms(party.name, next.map(roomToInput), false);
      const res = data?.results[0];
      if (!res || res.action === "error") return setMsg({ kind: "error", text: message ?? Object.values(res?.errors ?? {})[0] ?? "Could not save." });
      const warning = Object.values(res.warnings ?? {})[0];
      setMsg({ kind: "ok", text: warning ?? (label ? `Assigned ${party.name}.` : `Unassigned ${party.name}.`) });
      setPick("");
      router.refresh();
    } catch {
      setMsg({ kind: "error", text: "Network error — please try again." });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const who = room.entries.length ? ` ${room.entries.map((e) => e.partyName).join(", ")} will become unassigned.` : "";
    if (!window.confirm(`Remove room ${room.label} from the room list?${who}`)) return;
    setBusy(true);
    const err = await callRooms({ remove: [room.label] });
    setBusy(false);
    if (err) return setMsg({ kind: "error", text: err });
    router.refresh();
  }

  function onAssign() {
    const [key, idx] = pick.split("|");
    const party = parties.find((p) => p.key === key);
    if (party) void setPartyRoom(party, Number(idx), room.label);
  }

  return (
    <li className="grid gap-2 p-4" data-testid="room-row" data-label={room.label} data-assigned={room.entries.length ? "true" : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-base">{roomLine(room)}</p>
        {readOnly ? null : (
        <div className="flex gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing((e) => !e)} aria-label={`Edit room ${room.label}`}>
            {editing ? "Close" : "Edit"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={remove} aria-label={`Remove room ${room.label}`}>
            Remove
          </button>
        </div>
        )}
      </div>
      {room.notes ? <p className="text-ink-soft italic">{room.notes}</p> : null}
      {room.overCapacity ? (
        <p className="text-rose" data-testid="room-over-capacity">
          ⚠ {room.overCapacity}
        </p>
      ) : null}
      {room.entries.length ? (
        <ul className="grid gap-1">
          {room.entries.map((e) => {
            const party = parties.find((p) => p.key === e.partyKey);
            return (
              <li key={`${e.partyKey}|${e.roomIndex}`} className="flex flex-wrap items-center gap-2" data-testid="room-entry">
                <span>
                  {[e.occupants, e.partyName, e.people ? peopleLabel(e.people) : null, e.extraBed ? "needs extra bed" : null].filter(Boolean).join(" · ")}
                  <RoomNeeds entry={e} />
                </span>
                {party && !readOnly ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => setPartyRoom(party, e.roomIndex, null)}
                    aria-label={`Unassign ${e.partyName} from room ${room.label}`}
                  >
                    Unassign
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-ink-soft italic">Free</p>
      )}
      {readOnly ? null : (
      <div className="flex flex-wrap items-end gap-2">
        <label className="field min-w-[14rem] flex-1">
          <span>Assign to room {room.label}</span>
          <select className="input" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={`Assign to room ${room.label}`}>
            <option value="">Choose a party room…</option>
            {unassigned.length ? (
              <optgroup label="Party rooms not yet assigned">
                {unassigned.map(({ p, r, i }) => (
                  <option key={`${p.key}|${i}`} value={`${p.key}|${i}`}>
                    {[p.name, `room ${i + 1}`, r.occupants, r.people ? peopleLabel(r.people) : null].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </optgroup>
            ) : null}
            <optgroup label="Add a new room to a party">
              {parties.map((p) => (
                <option key={`${p.key}|-1`} value={`${p.key}|-1`}>
                  {p.name} · new room
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <button type="button" className="btn btn-gold btn-sm" disabled={!pick || busy} onClick={onAssign}>
          Assign
        </button>
      </div>
      )}
      {msg ? (
        <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "error-text" : "text-ocean-deep"}>
          {msg.text}
        </p>
      ) : null}
      {editing ? <RoomForm room={room} onDone={() => setEditing(false)} /> : null}
    </li>
  );
}

function RoomForm({ room, onDone }: { room: RoomWithParties | null; onDone?: () => void }) {
  const router = useRouter();
  const [v, setV] = useState({
    label: room?.label ?? "",
    hotelName: room?.hotelName ?? "",
    floor: room?.floor == null ? "" : String(room.floor),
    bedType: room?.bedType ?? "",
    extraBeds: String(room?.extraBeds ?? 0),
    maxAdults: String(room?.maxAdults ?? 2),
    maxKids: String(room?.maxKids ?? 2),
    roomNumber: room?.roomNumber ?? "",
    notes: room?.notes ?? "",
  });
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const set = (k: keyof typeof v, value: string) => setV((o) => ({ ...o, [k]: value }));
  const name = room ? `room ${room.label}` : "new room";

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const extraBeds = Number(v.extraBeds || "0");
    if (!v.label.trim()) return setMsg({ kind: "error", text: "Enter the room's number in your list (e.g. 41)." });
    if (!Number.isInteger(extraBeds) || extraBeds < 0 || extraBeds > 5) return setMsg({ kind: "error", text: "Extra beds must be a whole number from 0 to 5." });
    const maxAdults = Number(v.maxAdults || "2");
    const maxKids = Number(v.maxKids || "0");
    if (!Number.isInteger(maxAdults) || maxAdults < 1 || maxAdults > 10) return setMsg({ kind: "error", text: "Max adults must be a whole number from 1 to 10." });
    if (!Number.isInteger(maxKids) || maxKids < 0 || maxKids > 10) return setMsg({ kind: "error", text: "Max kids must be a whole number from 0 to 10." });
    setBusy(true);
    setMsg(null);
    const err = await callRooms({
      rooms: [
        {
          label: v.label.trim(),
          hotelName: v.hotelName.trim() || null,
          floor: v.floor === "" ? null : Number(v.floor),
          bedType: (v.bedType || null) as BedType | null,
          extraBeds,
          maxAdults,
          maxKids,
          roomNumber: v.roomNumber.trim() || null,
          notes: v.notes.trim() || null,
        },
      ],
    });
    setBusy(false);
    if (err) return setMsg({ kind: "error", text: err });
    setMsg({ kind: "ok", text: room ? "Room saved." : `Added room ${v.label.trim()}.` });
    if (!room) setV((o) => ({ ...o, label: "", roomNumber: "", notes: "" }));
    router.refresh();
    onDone?.();
  }

  const field = (k: "label" | "hotelName" | "roomNumber" | "notes" | "extraBeds" | "maxAdults" | "maxKids", label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field">
      <span>{label}</span>
      <input className="input" value={v[k]} onChange={(e) => set(k, e.target.value)} aria-label={`${label} (${name})`} {...props} />
    </label>
  );
  const select = (k: "floor" | "bedType", label: string, options: [string, string][]) => (
    <label className="field">
      <span>{label}</span>
      <select className="input" value={v[k]} onChange={(e) => set(k, e.target.value)} aria-label={`${label} (${name})`}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <form data-testid="room-form" data-hydrated={hydrated ? "true" : undefined} onSubmit={onSubmit} noValidate className="grid gap-4" aria-label={room ? `Edit room ${room.label}` : "New room"}>
      <div className="grid gap-4 sm:grid-cols-2">
        {room ? null : field("label", "Room (your number)", { placeholder: "e.g. 41" })}
        {field("hotelName", "Hotel", { placeholder: "the wedding resort" })}
        {select("floor", "Floor", FLOORS)}
        {select("bedType", "Bed type", BEDS)}
        {field("extraBeds", "Extra beds", { type: "number", inputMode: "numeric", min: 0, max: 5, step: 1 })}
        {field("maxAdults", "Max adults", { type: "number", inputMode: "numeric", min: 1, max: 10, step: 1 })}
        {field("maxKids", "Max kids (on top)", { type: "number", inputMode: "numeric", min: 0, max: 10, step: 1 })}
        {field("roomNumber", "Hotel's room number", { placeholder: "once the hotel assigns it" })}
      </div>
      {field("notes", "Notes")}
      {msg ? (
        <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "error-text" : "text-ocean-deep"}>
          {msg.text}
        </p>
      ) : null}
      <div>
        <button type="submit" className="btn btn-gold btn-sm" disabled={busy || !hydrated}>
          {busy ? "Saving…" : room ? "Save room" : "Add room"}
        </button>
      </div>
    </form>
  );
}
