"use client";

import { nameLookup } from "@/lib/room-needs";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { INVITATIONS, NO_INVITATION_NOTE, type Invitation } from "@/lib/invitations";
import { normalizePartyName } from "@/lib/arrival";
import { partyHint, partyOptions } from "@/lib/guest-groups";
import { duplicateRow, emptyRow, guestToRow, isBlankRow, pasteIntoRows, rowsToUpsert, TABLE_FIELDS, type GuestTableRow } from "@/lib/guest-table";
import { displayValue, GUEST_TSV_HEADER } from "@/lib/guest-tsv";
import type { GuestRecord, GuestUpsertField, GuestUpsertInput, GuestUpsertResponse, GuestUpsertResult } from "@/lib/types";
import { callUpsert } from "./GuestAdmin";
import { GuestsCell } from "./GuestsCell";

type Kind = "text" | "tel" | "number" | "role" | "check" | "date" | "datetime" | "hotel" | "room" | "party" | "guests";

/** Column header, short help under it, input kind and minimum width (rem). */
const COLUMNS: Record<GuestUpsertField, { label: string; help: string; kind: Kind; width: number }> = {
  firstName: { label: "First name", help: "Needed for new guests", kind: "text", width: 9 },
  lastName: { label: "Last name", help: "Used to log in", kind: "text", width: 9 },
  phone: { label: "Phone", help: "With country code; last 4 digits log in. - = no login (e.g. a child)", kind: "tel", width: 10.5 },
  role: { label: "Role", help: "Empty = guest", kind: "role", width: 7.5 },
  invitations: { label: "Invitation", help: "Keys, comma separated; empty = reception only", kind: "text", width: 11 },
  hotelName: { label: "Hotel", help: "Pick or type a new one", kind: "hotel", width: 13 },
  stayingOnProperty: { label: "At the resort", help: "Staying on property", kind: "check", width: 6.5 },
  room: { label: "Room", help: "From the room list (Rooms tab)", kind: "room", width: 6 },
  checkIn: { label: "Check-in", help: "Date", kind: "date", width: 10.5 },
  checkOut: { label: "Check-out", help: "Date", kind: "date", width: 10.5 },
  notes: { label: "Accommodation notes", help: "Shown to the guest", kind: "text", width: 14 },
  partyName: { label: "Party", help: "e.g. The Sharma family", kind: "party", width: 12 },
  partyAdults: { label: "Adults", help: "In the party", kind: "number", width: 5.5 },
  partyKids: { label: "Kids", help: "In the party", kind: "number", width: 5.5 },
  arrivalFlight: { label: "Arrival flight", help: "e.g. EK 544 (needs landing time)", kind: "text", width: 8.5 },
  arrivalAt: { label: "Lands (IST)", help: "Chennai time", kind: "datetime", width: 14 },
  arrivalSelfArranged: { label: "Own way", help: "Getting there themselves", kind: "check", width: 6 },
  kid: { label: "Kid", help: "Tick for a child", kind: "check", width: 4.5 },
  floorNeed: { label: "Floor needed", help: "first / ground; empty = any", kind: "text", width: 7 },
  separateBeds: { label: "Separate beds", help: "Tick if needed", kind: "check", width: 6.5 },
  roomsWith: { label: "Rooms with", help: "Pick other guests (shares a room with them)", kind: "guests", width: 14 },
  noHotel: { label: "No hotel", help: "Not staying at a hotel", kind: "check", width: 6 },
  attending: { label: "Coming to", help: "Event slugs, comma separated; none = none; empty = not answered", kind: "text", width: 12 },
  needsTransport: { label: "Transport there", help: "Getting there; empty = not answered", kind: "check", width: 7 },
  needsReturnTransport: { label: "Transport back", help: "Heading back; empty = not answered", kind: "check", width: 7 },
  leaveAt: { label: "Leaves by (IST)", help: "When they need to leave", kind: "datetime", width: 14 },
  departureFlight: { label: "Return flight", help: "e.g. EK 545 (needs departure time)", kind: "text", width: 8.5 },
  departureAt: { label: "Departs (IST)", help: "Chennai time", kind: "datetime", width: 14 },
};

const ACTION_LABEL: Record<GuestUpsertResult["action"], string> = { create: "New", update: "Update", unchanged: "No change", error: "Error" };
const ACTION_CHIP: Record<GuestUpsertResult["action"], string> = { create: "chip", update: "chip chip-games", unchanged: "chip chip-logistics", error: "chip chip-wedding" };

const MAX_ROWS = 500;
const START_ROWS = 3;
const startRows = () => Array.from({ length: START_ROWS }, emptyRow);

/** Cells whose special input can't show the value (a typo, "-" to clear) fall back to a text box so it stays visible. */
function inputKind(kind: Kind, v: string): Kind {
  if (kind === "check") return v === "" || v === "yes" || v === "no" ? "check" : "text";
  if (kind === "role") return v === "" || v === "guest" || v === "manager" || v === "admin" ? "role" : "text";
  if (kind === "date") return v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v) ? "date" : "text";
  if (kind === "datetime") return v === "" || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? "datetime" : "text";
  return kind;
}

interface Preview {
  guests: GuestUpsertInput[];
  /** Table row of each sent guest (results come back by position in `guests`). */
  rowIndexes: number[];
  response: GuestUpsertResponse;
}

/**
 * "Add guests (table)": a spreadsheet-like grid, one row per guest and one column per upsert parameter. Paste a
 * block from a spreadsheet into any cell, "Preview changes" runs the procedure's dry run and marks each row (new /
 * update / no change / error) and each cell (changes, errors); "Save N guests" sends the same parameters for real —
 * all or nothing. Any edit drops the preview.
 */
export function GuestTable({
  guests = [],
  invitations = INVITATIONS,
  hotelNames = [],
  roomLabels = [],
  timeZone = "Asia/Kolkata",
  example = "",
  events = [],
}: {
  /** All guests: party suggestions and "Load existing guests". */
  guests?: GuestRecord[];
  /** The invitation list (content/invitations.json): the keys the Invitation column accepts. */
  invitations?: readonly Invitation[];
  hotelNames?: string[];
  /** Room-list labels, offered in the Room column. */
  roomLabels?: string[];
  timeZone?: string;
  /** The documented sample sheet (TAB-separated, header row on top) offered as a download. */
  example?: string;
  /** Events (id → slug): the "Coming to" column shows slugs. */
  events?: { id: string; slug: string }[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<GuestTableRow[]>(startRows);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const tableRef = useRef<HTMLTableElement>(null);
  const pendingFocus = useRef<{ row: number; field: GuestUpsertField } | null>(null);
  useEffect(() => setHydrated(true), []);

  const parties = useMemo(() => partyOptions(guests), [guests]);

  const focusCell = (row: number, field: GuestUpsertField) =>
    tableRef.current?.querySelector<HTMLElement>(`[data-row="${row}"][data-field="${field}"]`)?.focus();

  useEffect(() => {
    const p = pendingFocus.current;
    if (!p) return;
    pendingFocus.current = null;
    focusCell(p.row, p.field);
  }, [rows]);

  /** Any change to what would be sent drops the preview (it no longer describes the table). */
  function change(next: GuestTableRow[]) {
    setRows(next);
    setPreview(null);
    setError(null);
  }

  function setCell(i: number, field: GuestUpsertField, value: string) {
    change(rows.map((r, idx) => (idx === i ? { ...r, cells: { ...r.cells, [field]: value } } : r)));
    setNotice(null);
  }

  /** A blank row at the end does not change what is sent, so the preview stays. */
  function addRow(focusField: GuestUpsertField = "firstName") {
    pendingFocus.current = { row: rows.length, field: focusField };
    setRows([...rows, emptyRow()]);
  }

  function removeRow(i: number) {
    const next = rows.filter((_, idx) => idx !== i);
    change(next.length ? next : [emptyRow()]);
  }

  function duplicate(i: number) {
    pendingFocus.current = { row: i + 1, field: "firstName" };
    change([...rows.slice(0, i + 1), duplicateRow(rows[i]), ...rows.slice(i + 1)]);
  }

  function loadExisting() {
    const loaded = new Set(rows.map((r) => r.id).filter(Boolean));
    const add = guests.filter((g) => !loaded.has(g.id)).map((g) => guestToRow(g, timeZone, nameLookup(guests), (id) => events.find((e) => e.id === id)?.slug));
    change([...rows.filter((r) => !isBlankRow(r)), ...add]);
    setNotice(`Loaded ${add.length} guest${add.length === 1 ? "" : "s"} — edit cells, then preview. Only changed cells are saved.`);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTableElement>) {
    if (e.key !== "Enter") return;
    const t = e.target as HTMLElement;
    const r = t.dataset.row;
    const f = t.dataset.field as GuestUpsertField | undefined;
    if (r === undefined || !f) return;
    e.preventDefault();
    const next = Number(r) + (e.shiftKey ? -1 : 1);
    if (next < 0) return;
    if (next >= rows.length) addRow(f);
    else focusCell(next, f);
  }

  function onPaste(e: React.ClipboardEvent<HTMLTableElement>) {
    const t = e.target as HTMLElement;
    const r = t.dataset.row;
    const f = t.dataset.field as GuestUpsertField | undefined;
    if (r === undefined || !f) return;
    const res = pasteIntoRows(rows, e.clipboardData.getData("text/plain"), { row: Number(r), field: f });
    if (!res) return; // a single value: the browser pastes it into the cell
    e.preventDefault();
    change(res.rows);
    setNotice(
      `Pasted ${res.filledRows} row${res.filledRows === 1 ? "" : "s"}${res.usedHeader ? " (columns matched by the header row)" : ""}.` +
        (res.droppedColumns ? ` ${res.droppedColumns} column${res.droppedColumns === 1 ? "" : "s"} past the last column ${res.droppedColumns === 1 ? "was" : "were"} left out.` : ""),
    );
  }

  async function onPreview(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPreview(null);
    const { guests: items, rowIndexes } = rowsToUpsert(rows);
    if (items.length === 0) return setError("Fill in at least one guest first.");
    if (items.length > MAX_ROWS) return setError(`At most ${MAX_ROWS} guests at a time — split the list.`);
    setBusy(true);
    try {
      const { data, message } = await callUpsert(items, true);
      if (!data) return setError(message ?? "Could not preview");
      setPreview({ guests: items, rowIndexes, response: data });
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function onSave() {
    if (!preview) return;
    setError(null);
    setBusy(true);
    try {
      const { data, message } = await callUpsert(preview.guests, false);
      if (!data) return setError(message ?? "Could not save");
      if (data.summary.errors > 0) {
        // Something changed since the preview: show the new problems; nothing was saved.
        setPreview({ ...preview, response: data });
        return setError(data.error ?? "Nothing was saved.");
      }
      const { created, updated, unchanged } = data.summary;
      setNotice(`Saved: ${created} added · ${updated} updated · ${unchanged} unchanged.`);
      setPreview(null);
      setRows(startRows());
      router.refresh();
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function copyHeader() {
    try {
      await navigator.clipboard.writeText(GUEST_TSV_HEADER + "\n");
      setNotice("Header row copied — paste it into the first row of your spreadsheet.");
    } catch {
      setNotice(`Copy this header row: ${GUEST_TSV_HEADER.replace(/\t/g, " ⇥ ")}`);
    }
  }

  // Result of the preview for each table row.
  const results = useMemo(() => {
    const m = new Map<number, GuestUpsertResult>();
    if (preview) for (const r of preview.response.results) m.set(preview.rowIndexes[r.index], r);
    return m;
  }, [preview]);
  const summary = preview?.response.summary;
  const toSave = summary ? summary.created + summary.updated : 0;
  const errorList = [...results.entries()]
    .filter(([, r]) => r.errors && Object.keys(r.errors).length)
    .flatMap(([i, r]) => Object.entries(r.errors!).map(([k, m]) => ({ row: i, field: k, message: m })))
    .sort((a, b) => a.row - b.row);

  const cellLabel = (i: number, f: GuestUpsertField) => `Row ${i + 1} · ${COLUMNS[f].label}`;
  const errId = (i: number, f: string) => `guest-table-err-${i}-${f}`;

  function renderInput(row: GuestTableRow, i: number, f: GuestUpsertField, invalid: boolean) {
    const v = row.cells[f];
    const common = {
      "aria-label": cellLabel(i, f),
      "aria-invalid": invalid ? true : undefined,
      "aria-describedby": invalid ? errId(i, f) : undefined,
      "data-row": i,
      "data-field": f,
    } as const;
    const kind = inputKind(COLUMNS[f].kind, v);
    if (kind === "check")
      return (
        <input
          type="checkbox"
          className="h-5 w-5 accent-[var(--color-gold-deep)]"
          checked={v === "yes"}
          onChange={(e) => setCell(i, f, e.target.checked ? "yes" : "no")}
          {...common}
        />
      );
    if (kind === "guests")
      return (
        <GuestsCell
          value={v}
          onChange={(nv) => setCell(i, f, nv)}
          guests={guests}
          selfId={row.id}
          label={cellLabel(i, f)}
          invalid={invalid}
          describedBy={invalid ? errId(i, f) : undefined}
        />
      );
    if (kind === "role")
      return (
        <select className="input" value={v} onChange={(e) => setCell(i, f, e.target.value)} {...common}>
          <option value="">—</option>
          <option value="guest">Guest</option>
          <option value="manager">Manager (sees admin, helps with support requests)</option>
          <option value="admin">Admin</option>
        </select>
      );
    const type = kind === "date" ? "date" : kind === "datetime" ? "datetime-local" : kind === "tel" ? "tel" : "text";
    return (
      <input
        className="input"
        type={type}
        inputMode={kind === "number" ? "numeric" : kind === "tel" ? "tel" : undefined}
        list={kind === "hotel" ? "guest-table-hotels" : kind === "room" ? "guest-table-rooms" : kind === "party" ? "guest-table-parties" : undefined}
        autoComplete="off"
        spellCheck={false}
        value={v}
        onChange={(e) => setCell(i, f, e.target.value)}
        {...common}
      />
    );
  }

  /** Under a cell: preview notes (was / new hotel / new party) or, before a preview, the party hint. */
  function cellNotes(row: GuestTableRow, f: GuestUpsertField, r: GuestUpsertResult | undefined) {
    const notes: React.ReactNode[] = [];
    const change = r?.changes?.[f];
    if (change && r?.action === "update")
      notes.push(
        <span key="was" className="block text-xs text-ink-soft">
          was: {displayValue(change.from) || "(empty)"}
        </span>,
      );
    if (f === "hotelName" && r?.hotel?.status === "new")
      notes.push(
        <span key="hotel" data-testid="hotel-new" className="chip chip-wedding mt-1" title="This hotel will be created — add its address in the Hotels tab">
          new hotel
        </span>,
      );
    if (f === "partyName") {
      if (r?.party) {
        if (r.party.status === "new")
          notes.push(
            <span key="party" data-testid="party-new" className="chip chip-wedding mt-1" title="No other guest is in this party yet — check the spelling">
              new party
            </span>,
          );
        else if (r.party.name !== normalizePartyName(row.cells.partyName))
          notes.push(
            <span key="party" className="block text-xs text-ocean-deep">
              saved as {r.party.name}
            </span>,
          );
      } else if (!r) {
        const unchangedParty = row.original && row.original.partyName === row.cells.partyName;
        const hint = unchangedParty ? null : partyHint(row.cells.partyName, parties);
        if (hint?.kind === "new")
          notes.push(
            <span key="hint" data-testid="party-hint" data-kind="new" className="block text-xs text-rose">
              New party
            </span>,
          );
        else if (hint?.kind === "existing")
          notes.push(
            <span key="hint" data-testid="party-hint" data-kind="existing" className="block text-xs text-ocean-deep">
              {hint.respelled ? "Will join" : "Joins"} {hint.name} ({hint.members})
            </span>,
          );
      }
    }
    return notes;
  }

  // The header sticks to the top of the table box; the row number always sticks left, and from `sm` up the first-name
  // column too (on a phone two sticky columns would leave too little room for the rest).
  const stickyHead = "sticky top-0 z-20 bg-paper";
  const thClass = "border-b border-[var(--line)] p-2 align-bottom text-left font-semibold";

  return (
    <form
      data-testid="admin-guest-table"
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={onPreview}
      noValidate
      className="grid min-w-0 gap-4"
      aria-label="Add guests (table)"
    >
      <p className="text-ink-soft">
        One row per guest. Type into the cells, or copy rows from a spreadsheet and paste them into any cell — the table fills from
        there (include the header row to match columns by name). Guests already on the list (same last name + phone ending) are
        updated: an empty cell leaves that detail as it is, and a cell with just <code>-</code> clears it. Enter moves down a row.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-outline btn-sm" onClick={() => addRow()}>
          Add row
        </button>
        {guests.length ? (
          <button type="button" className="btn btn-outline btn-sm" onClick={loadExisting}>
            Load existing guests
          </button>
        ) : null}
        <button type="button" className="btn btn-ghost btn-sm" onClick={copyHeader}>
          Copy header row
        </button>
        {example ? (
          <a
            className="btn btn-ghost btn-sm"
            href={`data:text/tab-separated-values;charset=utf-8,${encodeURIComponent(example + "\n")}`}
            download="guests-sample.tsv"
          >
            Download sample
          </a>
        ) : null}
      </div>

      <div className="card max-h-[70vh] max-w-full min-w-0 overflow-auto" data-testid="guest-table-scroll">
        <table ref={tableRef} data-testid="guest-table" className="min-w-max border-separate border-spacing-0 text-sm" onKeyDown={onKeyDown} onPaste={onPaste}>
          <caption className="sr-only">Guests to add or update, one per row</caption>
          <thead>
            <tr>
              <th scope="col" className={`${thClass} ${stickyHead} left-0 z-30 w-10 min-w-10`}>
                <span className="sr-only">Row</span>#
              </th>
              {TABLE_FIELDS.map((f) => (
                <th
                  key={f}
                  scope="col"
                  data-field={f}
                  style={{ minWidth: `${COLUMNS[f].width}rem` }}
                  className={`${thClass} ${stickyHead} ${f === "firstName" ? "sm:left-10 sm:z-30" : ""}`}
                >
                  {COLUMNS[f].label}
                  <span className="block text-xs font-normal text-ink-soft">{COLUMNS[f].help}</span>
                </th>
              ))}
              <th scope="col" className={`${thClass} ${stickyHead}`}>
                Row actions
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const r = results.get(i);
              const errors = r?.errors ?? {};
              const rowError = [errors._, errors.id].filter(Boolean).join(" ");
              return (
                <tr key={row.key} data-testid="guest-table-row" data-status={r?.action ?? "none"} data-guest-id={row.id} className="align-top">
                  <th scope="row" className="sticky left-0 z-10 w-10 min-w-10 border-b border-[var(--line-soft)] bg-paper p-2 pt-4 text-left font-normal tabular-nums">
                    {i + 1}
                  </th>
                  {TABLE_FIELDS.map((f) => {
                    const bad = errors[f];
                    const changed = !!r?.changes?.[f];
                    const first = f === "firstName";
                    return (
                      <td
                        key={f}
                        data-field={f}
                        data-changed={changed ? "true" : undefined}
                        data-error={bad ? "true" : undefined}
                        className={`border-b border-[var(--line-soft)] p-1.5 ${first ? "sm:sticky sm:left-10 sm:z-10" : ""} ${changed && !bad ? "bg-gold-pale/45" : first ? "bg-paper" : ""} ${
                          bad ? "outline-2 -outline-offset-2 outline-rose" : ""
                        } ${COLUMNS[f].kind === "check" ? "text-center" : ""}`}
                      >
                        {first && r ? (
                          <span data-testid="guest-row-status" className={`${ACTION_CHIP[r.action]} mb-1`}>
                            {ACTION_LABEL[r.action]}
                          </span>
                        ) : null}
                        <div className={COLUMNS[f].kind === "check" ? "flex min-h-[44px] items-center justify-center" : ""}>{renderInput(row, i, f, !!bad)}</div>
                        {cellNotes(row, f, r)}
                        {bad ? (
                          <span id={errId(i, f)} className="error-text block max-w-[16rem] text-xs">
                            {bad}
                          </span>
                        ) : null}
                        {first && rowError ? <span className="error-text block max-w-[16rem] text-xs">{rowError}</span> : null}
                      </td>
                    );
                  })}
                  <td className="border-b border-[var(--line-soft)] p-1.5">
                    <div className="flex gap-1">
                      <button type="button" className="btn btn-ghost btn-sm" aria-label={`Duplicate row ${i + 1}`} onClick={() => duplicate(i)}>
                        Duplicate
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove row ${i + 1}`} onClick={() => removeRow(i)}>
                        Remove
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <datalist id="guest-table-hotels">
        {hotelNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <datalist id="guest-table-rooms">
        {roomLabels.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <datalist id="guest-table-parties">
        {parties.map((p) => (
          <option key={p.key} value={p.name} label={`${p.name} (${p.members})`} />
        ))}
      </datalist>
      <p className="text-sm text-ink-soft" data-testid="guest-table-invitations">
        Invitation keys: {invitations.map((i) => `${i.key} (${i.label})`).join(", ")}. A guest may have several (e.g. “mehendi, marriage”); {NO_INVITATION_NOTE.toLowerCase()}.
      </p>

      {summary ? (
        <p role="status" data-testid="guest-preview-summary" className="text-ocean-deep">
          Preview: {summary.created} new · {summary.updated} to update · {summary.unchanged} unchanged · {summary.errors} with errors
          {summary.errors > 0 ? " — fix the cells marked in red and preview again." : ""}
        </p>
      ) : null}
      {errorList.length ? (
        <ul data-testid="guest-table-errors" className="grid gap-1 text-sm">
          {errorList.map((e) => {
            const field = (TABLE_FIELDS as readonly string[]).includes(e.field) ? (e.field as GuestUpsertField) : "firstName";
            const where = field === e.field ? COLUMNS[field].label : "";
            return (
              <li key={`${e.row}-${e.field}`}>
                <button type="button" className="error-text text-left underline" onClick={() => focusCell(e.row, field)}>
                  Row {e.row + 1}
                  {where ? ` · ${where}` : ""}: {e.message}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="error-text">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-ocean-deep">
          {notice}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn btn-outline" disabled={busy || !hydrated}>
          {busy && !preview ? "Checking…" : "Preview changes"}
        </button>
        {preview ? (
          <button type="button" className="btn btn-gold" disabled={busy || summary!.errors > 0 || toSave === 0} onClick={onSave}>
            {busy ? "Saving…" : toSave === 0 ? "Nothing to save" : `Save ${toSave} guest${toSave === 1 ? "" : "s"}`}
          </button>
        ) : null}
      </div>
    </form>
  );
}
