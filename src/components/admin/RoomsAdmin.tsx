"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/lib/admin-forms";
import { partyCountsLabel } from "@/lib/party-counts";
import { roomCounts, searchRooms, type HotelChoices, type UnroomedParty } from "@/lib/rooms";
import type { BedType, GuestUpsertInput, RoomInput, RoomsResponse, RoomWithGuests } from "@/lib/types";
import { callUpsert } from "./GuestAdmin";
import { useReadOnly } from "./ReadOnly";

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

/**
 * The room's "Extra bed needed" bit: "extra bed needed" / "no extra bed", plus "(your choice)" when the admin's tick
 * differs from the automatic rule (a 3rd adult or any kid).
 */
export function extraBedText(r: RoomWithGuests): string {
  const text = r.extraBed.needed ? "extra bed needed" : "no extra bed";
  return r.extraBedNeeded != null && r.extraBedNeeded !== r.extraBed.auto ? `${text} (your choice)` : text;
}

/** "Room 7 · Ground floor · King bed · extra bed needed · beds for 2 adults · hotel no. 214" */
export function roomLine(r: RoomWithGuests): string {
  return [
    `Room ${r.label}`,
    r.hotelName,
    floorText(r.floor),
    r.bedType === "king" ? "King bed" : r.bedType === "twin" ? "Twin beds" : null,
    extraBedText(r),
    `beds for ${r.maxAdults} adult${r.maxAdults === 1 ? "" : "s"}`,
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

/** A room's details as POST /api/admin/rooms takes them (it replaces the whole room), with `over` changed. */
function roomInput(r: RoomWithGuests, over: Partial<RoomInput> = {}): RoomInput {
  const { label, hotelName, floor, bedType, extraBedNeeded, maxAdults, roomNumber, notes } = r;
  return { label, hotelName, floor, bedType, extraBedNeeded, maxAdults, roomNumber, notes, ...over };
}

/** Put guests in a room (label) or take them out (null), through the guest upsert procedure. Error text, or null. */
async function placeGuests(ids: string[], label: string | null): Promise<string | null> {
  try {
    const items: GuestUpsertInput[] = ids.map((id) => ({ id, room: label }));
    const { data, message } = await callUpsert(items, false);
    const bad = data?.results.find((r) => r.action === "error");
    if (bad) return Object.values(bad.errors ?? {})[0] ?? data?.error ?? "Could not save.";
    return data ? null : (message ?? "Could not save.");
  } catch {
    return "Network error — please try again.";
  }
}

const who = (n: number) => `${n} guest${n === 1 ? "" : "s"}`;

/**
 * Admin → Rooms: the room plan. Every room-list room (rooms 1–40 at the resort, other hotels later) with floor, beds,
 * beds and the hotel's number, the guests in it (put in several at a time / taken out here, or with a guest's "Room"),
 * what it doesn't meet of their needs, and "rooms with" it splits; then the guests still to be roomed. Room details go
 * through POST /api/admin/rooms; placing guests goes through the guest upsert procedure (`room`, one item per guest,
 * one request), which warns — never refuses — when the room gets fuller than its beds + extra bed.
 */
export function RoomsAdmin({ rooms, unroomed, hotels }: { rooms: RoomWithGuests[]; unroomed: UnroomedParty[]; hotels: HotelChoices }) {
  const [filter, setFilter] = useState<"all" | "free" | "ground" | "first" | "issues">("all");
  const [query, setQuery] = useState("");
  const counts = roomCounts(rooms);
  const issues = (r: RoomWithGuests) => !!r.overCapacity || r.unmet.length > 0 || r.apart.length > 0;
  const shown = searchRooms(rooms, query).filter((r) =>
    filter === "free" ? r.guests.length === 0 : filter === "ground" ? r.floor === 0 : filter === "first" ? r.floor === 1 : filter === "issues" ? issues(r) : true,
  );
  const waiting = unroomed.reduce((n, p) => n + p.guests.length, 0);
  const readOnly = useReadOnly();
  return (
    <div className="grid gap-6">
      <section className="card p-5 sm:p-8" aria-labelledby="rooms-title">
        <h2 id="rooms-title" className="text-2xl">
          Room list
        </h2>
        <p className="mt-2 text-sm text-ink-soft" data-testid="room-counts">
          {counts.total} rooms · {counts.ground} ground floor · {counts.first} first floor
          {counts.otherFloor ? ` · ${counts.otherFloor} other / not known` : ""} · {counts.assigned} assigned · {counts.total - counts.assigned} free ·{" "}
          {who(waiting)} not roomed yet · {counts.extraBedsNeeded} {counts.extraBedsNeeded === 1 ? "room needs" : "rooms need"} an extra bed
        </p>
        {counts.extraBedsNeeded ? (
          <p className="mt-2 text-sm text-ink-soft" data-testid="room-extra-bed-list">
            Extra bed needed:{" "}
            {rooms
              .filter((r) => r.extraBed.needed)
              .map((r) => `room ${r.label}${r.hotelName ? ` (${r.hotelName})` : ""}`)
              .join(", ")}
          </p>
        ) : null}
        <p className="mt-2 text-sm text-ink-soft">
          Room 1–40 is your own numbering; the hotel&apos;s room number is added once the hotel tells you. Put guests in a room here (or with a guest&apos;s
          &ldquo;Room&rdquo;). Guests see the hotel&apos;s number, the floor (and whether there are stairs), whether there&apos;s an extra bed, and who they share
          with. &ldquo;Extra bed needed&rdquo; on each room ticks itself when a 3rd adult or any kid is put in it; tick or untick
          it yourself any time (e.g. for a baby) and your choice sticks. The extra bed sleeps 1 adult or 2 kids, and a fuller
          room is flagged.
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
              ["issues", "Needs attention"],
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
          <RoomRow key={r.label} room={r} unroomed={unroomed} hotels={hotels} />
        ))}
      </ul>

      <section className="card p-5 sm:p-8" aria-labelledby="unroomed-title" data-testid="unroomed-guests" data-count={waiting}>
        <h2 id="unroomed-title" className="text-2xl">
          Not roomed yet <span className="text-base text-ink-soft">({waiting})</span>
        </h2>
        <p className="mt-2 text-sm text-ink-soft">Guests staying at a hotel (or the resort) without a room. Guests with no stay aren&apos;t listed.</p>
        {unroomed.length ? (
          <ul className="mt-3 divide-y divide-[var(--line-soft)] text-sm">
            {unroomed.map((p) => (
              <li key={p.key} className="grid gap-1 py-3" data-testid="unroomed-party" data-party={p.name}>
                <p className="text-base">
                  {p.name} <span className="text-ink-soft">· {p.hotel}</span>
                </p>
                {p.guests.map((g) => (
                  <p key={g.id} data-testid="unroomed-guest">
                    {g.name}
                    {g.kid ? <span className="text-ink-soft"> (kid)</span> : null}
                    {g.needs ? <span className="block text-ink">Needs · {g.needs}</span> : null}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-ink-soft italic">Everyone staying has a room.</p>
        )}
      </section>

      {readOnly ? null : (
        <section className="card p-5 sm:p-8" aria-labelledby="room-add-title">
          <h2 id="room-add-title" className="mb-5 text-2xl">
            Add a room
          </h2>
          <RoomForm room={null} hotels={hotels} />
        </section>
      )}
    </div>
  );
}

function RoomRow({ room, unroomed, hotels }: { room: RoomWithGuests; unroomed: UnroomedParty[]; hotels: HotelChoices }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  // Bumped after a put: the picker starts again closed and unfiltered.
  const [pickerKey, setPickerKey] = useState(0);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const readOnly = useReadOnly();

  async function place(ids: string[], label: string | null, done: string) {
    setBusy(true);
    setMsg(null);
    const err = await placeGuests(ids, label);
    setBusy(false);
    if (err) return setMsg({ kind: "error", text: err });
    setMsg({ kind: "ok", text: done });
    setPicked([]);
    setPickerKey((k) => k + 1);
    router.refresh();
  }

  // The tick box shows the click at once (until the refreshed room list arrives with the saved value).
  const [bedTick, setBedTick] = useState<boolean | null>(null);
  const needed = room.extraBed.needed;
  useEffect(() => setBedTick(null), [needed, room.extraBedNeeded]);

  /** The room's "Extra bed needed" bit: true / false = the admin's choice, null = automatic again. */
  async function setExtraBed(choice: boolean | null) {
    setBusy(true);
    setMsg(null);
    setBedTick(choice ?? room.extraBed.auto);
    const err = await callRooms({ rooms: [roomInput(room, { extraBedNeeded: choice })] });
    setBusy(false);
    if (err) {
      setBedTick(null);
      return setMsg({ kind: "error", text: err });
    }
    const auto = room.extraBed.auto ? "needed" : "not needed";
    setMsg({ kind: "ok", text: choice == null ? `Room ${room.label}: extra bed is automatic again (now ${auto}).` : `Room ${room.label}: extra bed ${choice ? "needed" : "not needed"}.` });
    router.refresh();
  }

  async function remove() {
    const names = room.guests.length ? ` ${room.guests.map((g) => g.name).join(", ")} will be not roomed.` : "";
    if (!window.confirm(`Remove room ${room.label} from the room list?${names}`)) return;
    setBusy(true);
    const err = await callRooms({ remove: [room.label] });
    setBusy(false);
    if (err) return setMsg({ kind: "error", text: err });
    router.refresh();
  }

  const nameOf = new Map(unroomed.flatMap((p) => p.guests.map((g) => [g.id, g.name] as const)));
  const count = partyCountsLabel(room.adults, room.kids);
  return (
    <li className="grid gap-2 p-4" data-testid="room-row" data-label={room.label} data-assigned={room.guests.length ? "true" : undefined}>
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
      {room.guests.length ? (
        <>
          <p className="text-ink-soft" data-testid="room-head-count">
            {count}
            {room.guests.length > 1 && new Set(room.guests.map((g) => g.partyName ?? g.id)).size > 1 ? " · shared by parties" : ""}
          </p>
          <ul className="grid gap-1">
            {room.guests.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-2" data-testid="room-guest">
                <span>
                  {g.name}
                  {g.partyName && g.partyName !== g.name ? <span className="text-ink-soft"> · {g.partyName}</span> : null}
                  {g.kid ? <span className="text-ink-soft"> · kid</span> : null}
                  {g.needs ? (
                    <span className="block text-ink" data-testid="room-needs">
                      Needs · {g.needs}
                    </span>
                  ) : null}
                </span>
                {readOnly ? null : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => place([g.id], null, `Took ${g.name} out of room ${room.label}.`)}
                    aria-label={`Take ${g.name} out of room ${room.label}`}
                  >
                    Take out
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-ink-soft italic">Free</p>
      )}
      {room.unmet.map((u) => (
        <p key={u} className="text-rose" data-testid="room-needs-unmet">
          ⚠ {u}
        </p>
      ))}
      {room.apart.map((u) => (
        <p key={u} className="text-rose" data-testid="room-apart">
          ⚠ {u}
        </p>
      ))}
      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <label className="check">
            <input type="checkbox" checked={bedTick ?? needed} disabled={busy} onChange={(e) => setExtraBed(e.target.checked)} />
            Extra bed needed (room {room.label})
          </label>
          {room.extraBedNeeded != null ? (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setExtraBed(null)} aria-label={`Extra bed automatic again (room ${room.label})`}>
              Automatic again
            </button>
          ) : null}
        </div>
      )}
      {readOnly || !unroomed.length ? null : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="field min-w-[14rem] flex-1">
            <span>Put in room {room.label}</span>
            <UnroomedPicker key={pickerKey} unroomed={unroomed} value={picked} onChange={setPicked} label={`Put in room ${room.label}`} />
          </div>
          <button
            type="button"
            className="btn btn-gold btn-sm"
            disabled={!picked.length || busy}
            onClick={() => place(picked, room.label, `Put ${picked.map((id) => nameOf.get(id) ?? "a guest").join(", ")} in room ${room.label}.`)}
          >
            Put in room
          </button>
        </div>
      )}
      {msg ? (
        <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "error-text" : "text-ocean-deep"}>
          {msg.text}
        </p>
      ) : null}
      {editing ? <RoomForm room={room} hotels={hotels} onDone={() => setEditing(false)} /> : null}
    </li>
  );
}

/**
 * "Put in room": tick any number of guests not roomed yet, by party ("All of <party>" ticks the whole party; a
 * "rooms with" group can be ticked together). A filter narrows the list by guest or party name.
 */
function UnroomedPicker({ unroomed, value, onChange, label }: { unroomed: UnroomedParty[]; value: string[]; onChange: (ids: string[]) => void; label: string }) {
  const [filter, setFilter] = useState("");
  const chosen = new Set(value);
  const has = (ids: string[]) => ids.length > 0 && ids.every((id) => chosen.has(id));
  const toggle = (ids: string[]) => onChange(has(ids) ? value.filter((id) => !ids.includes(id)) : [...value, ...ids.filter((id) => !chosen.has(id))]);
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = unroomed.filter((p) => words.every((w) => `${p.name} ${p.guests.map((g) => g.name).join(" ")}`.toLowerCase().includes(w)));
  const names = unroomed.flatMap((p) => p.guests).filter((g) => chosen.has(g.id)).map((g) => g.name);
  return (
    <details data-testid="room-put-picker">
      <summary className="input cursor-pointer list-none">
        <span className="sr-only">{label}: </span>
        {names.length ? <span data-testid="room-put-chosen">{names.join(", ")}</span> : <span className="text-ink-soft">Choose guests not roomed yet…</span>}
      </summary>
      <div className="card mt-1 grid max-h-80 gap-2 overflow-auto p-2 text-sm" role="group" aria-label={`${label}: guests`}>
        <input className="input" placeholder="Filter by guest or party" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={`${label}: filter`} />
        {shown.map((p) => {
          const ids = p.guests.map((g) => g.id);
          return (
            <div key={p.key} className="grid gap-1" data-testid="room-put-party">
              {ids.length > 1 ? (
                <label className="check font-semibold">
                  <input type="checkbox" checked={has(ids)} onChange={() => toggle(ids)} />
                  All of {p.name} ({ids.length})
                </label>
              ) : null}
              {p.groups.map((gr) => (
                <label key={gr.join(",")} className="check">
                  <input type="checkbox" checked={has(gr)} onChange={() => toggle(gr)} />
                  Together: {gr.map((id) => p.guests.find((g) => g.id === id)?.name).join(", ")}
                </label>
              ))}
              {p.guests.map((g) => (
                <label key={g.id} className="check">
                  <input type="checkbox" checked={chosen.has(g.id)} onChange={() => toggle([g.id])} />
                  {p.name === g.name ? g.name : `${g.name} (${p.name})`}
                  {g.kid ? " · kid" : ""}
                </label>
              ))}
            </div>
          );
        })}
        {shown.length === 0 ? <p className="text-ink-soft italic">No guest matches.</p> : null}
      </div>
    </details>
  );
}

function RoomForm({ room, hotels, onDone }: { room: RoomWithGuests | null; hotels: HotelChoices; onDone?: () => void }) {
  const router = useRouter();
  // The room's hotel as the Hotel select shows it: "" = the wedding resort (also when saved under the resort's name).
  const savedHotel = !room?.hotelName?.trim() || room.hotelName.trim().toLowerCase() === hotels.resort.trim().toLowerCase() ? "" : room.hotelName.trim();
  const [v, setV] = useState({
    label: room?.label ?? "",
    hotelName: savedHotel,
    floor: room?.floor == null ? "" : String(room.floor),
    bedType: room?.bedType ?? "",
    maxAdults: String(room?.maxAdults ?? 2),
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
    if (!v.label.trim()) return setMsg({ kind: "error", text: "Enter the room's number in your list (e.g. 41)." });
    const maxAdults = Number(v.maxAdults || "2");
    if (!Number.isInteger(maxAdults) || maxAdults < 1 || maxAdults > 10) return setMsg({ kind: "error", text: "Beds for (adults) must be a whole number from 1 to 10." });
    setBusy(true);
    setMsg(null);
    const err = await callRooms({
      rooms: [
        {
          label: v.label.trim(),
          hotelName: v.hotelName.trim() || null,
          floor: v.floor === "" ? null : Number(v.floor),
          bedType: (v.bedType || null) as BedType | null,
          // The "Extra bed needed" tick lives on the room row; saving the details keeps it.
          extraBedNeeded: room?.extraBedNeeded ?? null,
          maxAdults,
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

  const field = (k: "label" | "roomNumber" | "notes" | "maxAdults", label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field">
      <span>{label}</span>
      <input className="input" value={v[k]} onChange={(e) => set(k, e.target.value)} aria-label={`${label} (${name})`} {...props} />
    </label>
  );
  const select = (k: "floor" | "bedType" | "hotelName", label: string, options: [string, string][]) => (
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
        {select("hotelName", "Hotel", [
          ["", `${hotels.resort} (the wedding resort)`],
          ...hotels.others.map((h): [string, string] => [h, h]),
          // A hotel this room already has that isn't in the Hotels tab (kept until changed).
          ...(savedHotel && !hotels.others.includes(savedHotel) ? [[savedHotel, `${savedHotel} (not in the Hotels tab)`] as [string, string]] : []),
        ])}
        {select("floor", "Floor", FLOORS)}
        {select("bedType", "Bed type", BEDS)}
        {field("maxAdults", "Beds for (adults)", { type: "number", inputMode: "numeric", min: 1, max: 10, step: 1 })}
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
