/**
 * The admin "Add guests (table)" grid (pure, unit tested): one row per guest, one text cell per upsert parameter.
 *
 * - Cells hold what the admin sees (strings). Yes/no columns hold "yes" / "no" / "" (not set); invitations are comma
 *   separated keys; landing times are datetime-local values ("2026-12-08T03:35", read as IST by the procedure).
 * - A new row (no `id`): an empty cell is left out (unchanged for a guest who already exists, default for a new one),
 *   a cell with just "-" clears the field — the same rules as rows pasted from a spreadsheet (`guest-tsv.ts`).
 * - A row loaded from an existing guest (`id` + `original`): only cells that differ from the loaded values are sent,
 *   an emptied cell clears the field. `id` lets the last name / phone change.
 * - Pasting a block copied from a spreadsheet fills the grid from the cell it is pasted into (or by the header row's
 *   column names when the block starts with one), adding rows as needed.
 */
import { BOOLEAN_FIELDS, cellValue, headerField, splitTsv } from "./guest-tsv";
import { utcIsoToZonedLocal } from "./time";
import { GUEST_UPSERT_FIELDS, type GuestRecord, type GuestUpsertField, type GuestUpsertInput } from "./types";

/** Table columns, in the spreadsheet header order (so rows copied from the sample sheet paste straight in). */
export const TABLE_FIELDS: readonly GuestUpsertField[] = GUEST_UPSERT_FIELDS;

export type GuestCells = Record<GuestUpsertField, string>;

export interface GuestTableRow {
  /** Stable React key. */
  key: number;
  /** Set when the row was loaded from an existing guest. */
  id?: string;
  /** The loaded values (rows with `id`): only differences are sent. */
  original?: GuestCells;
  cells: GuestCells;
}

export const EMPTY_CELLS: GuestCells = Object.fromEntries(GUEST_UPSERT_FIELDS.map((f) => [f, ""])) as GuestCells;

let nextKey = 1;
export function emptyRow(): GuestTableRow {
  return { key: nextKey++, cells: { ...EMPTY_CELLS } };
}

/** A copy of a row as a new guest (no id): for family members who share most details. */
export function duplicateRow(row: GuestTableRow): GuestTableRow {
  return { key: nextKey++, cells: { ...row.cells } };
}

export const isBlankRow = (row: GuestTableRow) => !row.id && TABLE_FIELDS.every((f) => row.cells[f].trim() === "");

const TRUE = new Set(["yes", "y", "true", "1"]);
const FALSE = new Set(["no", "n", "false", "0"]);

/** A typed or pasted value → what the cell holds (yes/no columns, role, invitations and landing times tidied). */
export function normalizeCell(field: GuestUpsertField, raw: string): string {
  const v = raw.trim();
  if (v === "") return "";
  if (BOOLEAN_FIELDS.has(field)) {
    const l = v.toLowerCase();
    return TRUE.has(l) ? "yes" : FALSE.has(l) ? "no" : v;
  }
  if (field === "role" || field === "floorNeed") return v.toLowerCase();
  if ((field === "invitations" || field === "attending") && v !== "-") return v.split(/[;,]/).map((t) => t.trim().toLowerCase()).filter(Boolean).join(", ");
  if (field === "arrivalAt" || field === "leaveAt" || field === "departureAt") {
    // "2026-12-08 03:35" (the spreadsheet / API form) → the datetime-local form; seconds dropped.
    const m = v.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2})?$/);
    if (m) return `${m[1]}T${m[2]}`;
  }
  return v;
}

const valueOf = (field: GuestUpsertField, raw: string): unknown => (raw.trim() === "" ? null : cellValue(field, raw));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** One row → one upsert parameter object; null for a blank row (it is skipped). */
export function rowToUpsert(row: GuestTableRow): GuestUpsertInput | null {
  if (isBlankRow(row)) return null;
  const g: Record<string, unknown> = {};
  if (row.id) {
    g.id = row.id;
    for (const f of TABLE_FIELDS) {
      const now = valueOf(f, row.cells[f]);
      if (row.original && same(now, valueOf(f, row.original[f]))) continue;
      g[f] = now;
    }
    // Adults and kids go together (the size is their sum), so changing one sends both.
    if ("partyAdults" in g || "partyKids" in g) {
      g.partyAdults = valueOf("partyAdults", row.cells.partyAdults);
      g.partyKids = valueOf("partyKids", row.cells.partyKids);
    }
  } else {
    for (const f of TABLE_FIELDS) {
      if (row.cells[f].trim() === "") continue;
      g[f] = cellValue(f, row.cells[f]);
    }
  }
  return g as GuestUpsertInput;
}

/** The rows to send (blank rows skipped) and, for each, its position in the table (results come back by index). */
export function rowsToUpsert(rows: readonly GuestTableRow[]): { guests: GuestUpsertInput[]; rowIndexes: number[] } {
  const guests: GuestUpsertInput[] = [];
  const rowIndexes: number[] = [];
  rows.forEach((row, i) => {
    const g = rowToUpsert(row);
    if (!g) return;
    guests.push(g);
    rowIndexes.push(i);
  });
  return { guests, rowIndexes };
}

const yesNo = (b: boolean) => (b ? "yes" : "no");

/** An existing guest → a table row (landing time shown in `timeZone`, the wedding's IST; "rooms with" as full names
 *  via `nameOf`, else ids; events they're coming to as slugs via `eventSlug`, else ids). */
export function guestToRow(
  g: GuestRecord,
  timeZone: string,
  nameOf: (id: string) => string | undefined = () => undefined,
  eventSlug: (id: string) => string | undefined = () => undefined,
): GuestTableRow {
  const a = g.accommodation;
  const cells: GuestCells = {
    firstName: g.firstName,
    lastName: g.lastName,
    phone: g.phone ?? "",
    role: g.role,
    invitations: g.invitations.join(", "),
    hotelName: a.hotelName ?? "",
    stayingOnProperty: yesNo(a.stayingOnProperty),
    room: a.room ?? "",
    checkIn: a.checkIn ?? "",
    checkOut: a.checkOut ?? "",
    notes: a.notes ?? "",
    partyName: g.partyName ?? "",
    partyAdults: g.partyAdults != null ? String(g.partyAdults) : "",
    partyKids: g.partyKids != null ? String(g.partyKids) : "",
    arrivalFlight: g.arrival?.flightNumber ?? "",
    arrivalAt: g.arrival ? utcIsoToZonedLocal(g.arrival.arrivalAt, timeZone) : "",
    arrivalSelfArranged: yesNo(g.arrivalSelfArranged),
    kid: yesNo(!!g.kid),
    floorNeed: g.floorNeed ?? "",
    separateBeds: yesNo(!!g.separateBeds),
    roomsWith: (g.roomsWith ?? []).map((id) => nameOf(id) ?? id).join(", "),
    noHotel: yesNo(!!g.noHotel),
    attending: g.attendingEventIds == null ? "" : g.attendingEventIds.length ? g.attendingEventIds.map((id) => eventSlug(id) ?? id).join(", ") : "none",
    needsTransport: g.needsTransport == null ? "" : yesNo(g.needsTransport),
    needsReturnTransport: g.needsReturnTransport == null ? "" : yesNo(g.needsReturnTransport),
    leaveAt: g.departure?.leaveAt ? utcIsoToZonedLocal(g.departure.leaveAt, timeZone) : "",
    departureFlight: g.departure?.flightNumber ?? "",
    departureAt: g.departure?.departureAt ? utcIsoToZonedLocal(g.departure.departureAt, timeZone) : "",
  };
  return { key: nextKey++, id: g.id, original: { ...cells }, cells };
}

export interface PasteResult {
  rows: GuestTableRow[];
  /** Table rows the block was written into. */
  filledRows: number;
  /** True when the block started with a header row (its columns were matched by name). */
  usedHeader: boolean;
  /** Pasted columns that had no table column to go into (past the last column). */
  droppedColumns: number;
}

/**
 * Text pasted into the cell (`row`, `field`) → the updated rows, or null when it is a single value (the browser's
 * normal paste handles that). TAB-separated, spreadsheet quoting supported (`splitTsv`).
 */
export function pasteIntoRows(rows: readonly GuestTableRow[], text: string, at: { row: number; field: GuestUpsertField }): PasteResult | null {
  if (!/[\t\r\n]/.test(text.replace(/[\r\n]+$/, ""))) return null;
  const grid = splitTsv(text);
  if (grid.length === 0) return null;

  let columns: (GuestUpsertField | null)[];
  let data = grid;
  const headerCells = grid[0].filter((c) => c.trim() !== "");
  const usedHeader = headerCells.length > 0 && headerCells.every((c) => headerField(c));
  if (usedHeader) {
    columns = grid[0].map((c) => (c.trim() === "" ? null : headerField(c)));
    data = grid.slice(1);
  } else {
    const start = TABLE_FIELDS.indexOf(at.field);
    const width = Math.max(...grid.map((r) => r.length));
    columns = Array.from({ length: width }, (_, c) => TABLE_FIELDS[start + c] ?? null);
  }
  const droppedColumns = usedHeader ? 0 : columns.filter((c) => c === null).length;

  const out = rows.slice();
  data.forEach((cells, r) => {
    const idx = at.row + r;
    while (out.length <= idx) out.push(emptyRow());
    const row = out[idx];
    const next = { ...row.cells };
    columns.forEach((f, c) => {
      if (f) next[f] = normalizeCell(f, cells[c] ?? "");
    });
    out[idx] = { ...row, cells: next };
  });
  return { rows: out, filledRows: data.length, usedHeader, droppedColumns };
}
