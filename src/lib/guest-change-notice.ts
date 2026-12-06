/**
 * Text of the "guest-change" notification admins and managers get when guests are added, changed or removed
 * (`guestChangeNotice`). Pure — no DB access. Only names and which fields changed, never the values (managers never
 * see phone numbers). Copy: content/ui.json `guestChanges`.
 */
import type { GuestUpsertField } from "./types";

export interface GuestChangeCopy {
  title: string;
  added: string;
  updated: string;
  removed: string;
  more: string;
  someone: string;
  fields: Record<GuestUpsertField, string>;
}

export interface GuestChanges {
  added: string[];
  updated: { name: string; fields: GuestUpsertField[] }[];
  removed: string[];
}

/** Names listed per line before "and N more". */
export const GUEST_CHANGE_MAX_NAMES = 5;

const fill = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

function list(items: string[], copy: GuestChangeCopy): string {
  const shown = items.slice(0, GUEST_CHANGE_MAX_NAMES);
  const rest = items.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} ${fill(copy.more, { n: String(rest) })}`;
  return shown.length <= 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** "Asha Boss added Priya Sharma. Asha Boss updated Gita Rao (room, arrival)." — or null when nothing changed. */
export function guestChangeNotice(actorName: string | null, changes: GuestChanges, copy: GuestChangeCopy): { title: string; body: string } | null {
  const actor = actorName?.trim() || copy.someone;
  const lines: string[] = [];
  if (changes.added.length) lines.push(fill(copy.added, { actor, names: list(changes.added, copy) }));
  if (changes.updated.length) {
    const names = changes.updated.map((u) => {
      const fields = [...new Set(u.fields.map((f) => copy.fields[f] ?? f))];
      return fields.length ? `${u.name} (${fields.join(", ")})` : u.name;
    });
    lines.push(fill(copy.updated, { actor, names: list(names, copy) }));
  }
  if (changes.removed.length) lines.push(fill(copy.removed, { actor, names: list(changes.removed, copy) }));
  return lines.length ? { title: copy.title, body: lines.join(" ") } : null;
}
