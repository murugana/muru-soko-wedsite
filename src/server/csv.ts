/** Minimal RFC 4180 CSV parser: quoted fields, escaped quotes (""), commas/newlines inside quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const src = text.replace(/^﻿/, "");
  while (i < src.length) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field.trim() === "") {
      field = "";
      inQuotes = true;
      i++;
    } else if (c === ",") {
      row.push(field);
      field = "";
      i++;
    } else if (c === "\r" || c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += c === "\r" && src[i + 1] === "\n" ? 2 : 1;
    } else {
      field += c;
      i++;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Drop completely blank lines.
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

/** Parse CSV with a header row into objects keyed by lower-cased header names. */
export function parseCsvObjects(text: string): { headers: string[]; rows: { line: number; values: Record<string, string> }[] } {
  const all = parseCsv(text);
  if (all.length === 0) return { headers: [], rows: [] };
  const headers = all[0].map((h) => h.trim().toLowerCase().replace(/[\s_-]+/g, ""));
  const rows = all.slice(1).map((r, idx) => {
    const values: Record<string, string> = {};
    headers.forEach((h, j) => {
      values[h] = (r[j] ?? "").trim();
    });
    return { line: idx + 2, values };
  });
  return { headers, rows };
}
