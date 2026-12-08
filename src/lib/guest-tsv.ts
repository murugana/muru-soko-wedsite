/**
 * Rows copied from a spreadsheet (TAB-separated, first row = headers) → the JSON parameters of the guest upsert
 * procedure (POST /api/admin/guests/upsert). Runs in the browser; pure and unit tested.
 *
 * - Headers are the parameter names (GUEST_UPSERT_FIELDS), matched ignoring case, spaces, "-" and "_".
 *   Unknown or repeated headers are rejected. `lastName` and `phone` are required (they identify the guest).
 * - Commas inside a cell are just text (only TAB separates cells). Cells that spreadsheets quote (because they
 *   contain a line break, tab or quote) are unquoted ("" → ").
 * - An empty cell leaves that field unchanged (a new guest gets the default). A cell with just "-" clears it.
 * - attending: event slugs separated by ";" or ","; "none" = none of them; "-" = not answered.
 * - invitations (old header name: tags): keys from content/invitations.json separated by ";" or ",". Booleans: yes / no / true / false (also y / n / 1 / 0).
 *   partyAdults, partyKids: whole numbers (the party's size is adults + kids). A value that can't be converted is sent
 *   as typed, so the server reports it. room: a label from the room list.
 * - arrivalAt, leaveAt, departureAt: "2026-12-08 03:05" is read as IST (the wedding time zone); ISO times with a zone
 *   are exact. departureFlight and departureAt go together (like arrivalFlight and arrivalAt).
 */
import { GUEST_UPSERT_FIELDS, type GuestUpsertField, type GuestUpsertInput } from "./types";

/** A cell with just this clears the field. */
export const CLEAR_MARK = "-";

/** The header row to paste into a spreadsheet (TAB-separated). */
export const GUEST_TSV_HEADER = GUEST_UPSERT_FIELDS.join("\t");

const BOOL_FIELDS = new Set<GuestUpsertField>(["stayingOnProperty", "arrivalSelfArranged", "kid", "separateBeds", "noHotel", "needsTransport", "needsReturnTransport"]);
const TRUE = new Set(["yes", "y", "true", "1"]);
const FALSE = new Set(["no", "n", "false", "0"]);

export const BOOLEAN_FIELDS: ReadonlySet<GuestUpsertField> = BOOL_FIELDS;
/** Whole-number columns: the party's adults / kids. */
const NUMBER_FIELDS = new Set<GuestUpsertField>(["partyAdults", "partyKids"]);

const headerKey = (h: string) => h.trim().toLowerCase().replace(/[\s_-]+/g, "");
const HEADER_LOOKUP = new Map<string, GuestUpsertField>([
  ...GUEST_UPSERT_FIELDS.map((f) => [headerKey(f), f] as [string, GuestUpsertField]),
  ["accommodationnotes", "notes"],
  // Sheets made before invitations replaced tags.
  ["tags", "invitations"],
  ["invitation", "invitations"],
]);

/** A header cell → its parameter name (ignoring case, spaces, "-" and "_"), or null when it names none. */
export function headerField(h: string): GuestUpsertField | null {
  return HEADER_LOOKUP.get(headerKey(h)) ?? null;
}

/** Split TAB-separated text into rows of cells (spreadsheet quoting supported). Blank lines are dropped. */
export function splitTsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  const endRow = () => {
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    row = [];
  };
  while (i <= src.length) {
    if (i === src.length) {
      if (row.length) endRow();
      break;
    }
    // One cell starting at i.
    let cell = "";
    let quotedOk = false;
    if (src[i] === '"') {
      // Quoted cell: only if the closing quote is followed by a tab, a line break or the end.
      let j = i + 1;
      let value = "";
      while (j < src.length) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            value += '"';
            j += 2;
            continue;
          }
          break;
        }
        value += src[j++];
      }
      const next = src[j + 1];
      if (j < src.length && (next === undefined || next === "\t" || next === "\n" || next === "\r")) {
        cell = value;
        i = j + 1;
        quotedOk = true;
      }
    }
    if (!quotedOk) {
      let j = i;
      while (j < src.length && src[j] !== "\t" && src[j] !== "\n" && src[j] !== "\r") j++;
      cell = src.slice(i, j);
      i = j;
    }
    row.push(cell);
    if (i >= src.length) {
      endRow();
      break;
    }
    if (src[i] === "\t") {
      i++;
      if (i === src.length) {
        row.push("");
        endRow();
        break;
      }
    } else {
      i += src[i] === "\r" && src[i + 1] === "\n" ? 2 : 1;
      endRow();
    }
  }
  return rows;
}

export interface GuestTsvResult {
  /** The fields named in the header row, in its order. */
  fields: GuestUpsertField[];
  /** One upsert parameter object per data row. */
  guests: GuestUpsertInput[];
  /** A problem with the text as a whole (nothing to preview). */
  error: string | null;
}

/** One non-empty cell → its parameter value ("-" = null = clear). Also used by the admin guest table. */
export function cellValue(field: GuestUpsertField, raw: string): unknown {
  const v = raw.trim();
  if (v === CLEAR_MARK) return null;
  if (field === "invitations") return v.split(/[;,]/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  // Events they're coming to: slugs; "none" = none of them ("-" = not answered).
  if (field === "attending") return v.toLowerCase() === "none" ? [] : v.split(/[;,]/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (BOOL_FIELDS.has(field)) {
    const l = v.toLowerCase();
    return TRUE.has(l) ? true : FALSE.has(l) ? false : v;
  }
  if (NUMBER_FIELDS.has(field)) return /^\d+$/.test(v) ? Number(v) : v;
  if (field === "role" || field === "floorNeed") return v.toLowerCase();
  return v;
}

export function parseGuestTsv(text: string): GuestTsvResult {
  const rows = splitTsv(text);
  if (rows.length === 0) return { fields: [], guests: [], error: "Paste the rows first (with the header row on top)." };
  const fields: GuestUpsertField[] = [];
  const unknown: string[] = [];
  for (const h of rows[0]) {
    const f = headerField(h);
    if (!f) {
      unknown.push(h.trim() || "(empty)");
      continue;
    }
    if (fields.includes(f)) return { fields: [], guests: [], error: `The column "${f}" appears twice in the header row.` };
    fields.push(f);
  }
  if (unknown.length) {
    const hint = rows[0].length === 1 && rows[0][0].includes(",") ? " Cells must be separated by tabs — copy them from a spreadsheet." : "";
    return {
      fields: [],
      guests: [],
      error: `Unknown column${unknown.length === 1 ? "" : "s"} ${unknown.map((u) => `"${u}"`).join(", ")}. Use these headers: ${GUEST_UPSERT_FIELDS.join(", ")}.${hint}`,
    };
  }
  const missing = (["lastName", "phone"] as const).filter((f) => !fields.includes(f));
  if (missing.length) return { fields: [], guests: [], error: `The header row needs the column${missing.length === 1 ? "" : "s"} ${missing.join(" and ")}.` };
  if (rows.length === 1) return { fields, guests: [], error: "There are no rows under the header row." };

  const guests: GuestUpsertInput[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    if (cells.slice(fields.length).some((c) => c.trim() !== ""))
      return { fields: [], guests: [], error: `Row ${r} has more cells than the header row has columns.` };
    const g: Record<string, unknown> = {};
    fields.forEach((f, idx) => {
      const raw = cells[idx] ?? "";
      if (raw.trim() === "") return;
      g[f] = cellValue(f, raw);
    });
    guests.push(g as GuestUpsertInput);
  }
  return { fields, guests, error: null };
}

/** How a parameter value reads in the preview table. */
export function displayValue(v: unknown): string {
  if (v === undefined) return "";
  if (v === null) return "(cleared)";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "(none)";
  if (typeof v === "boolean") return v ? "yes" : "no";
  return String(v);
}
