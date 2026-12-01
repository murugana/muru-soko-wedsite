/** Pure helpers shared by auth, import, seeding and tests (no server-only import: used by scripts too). */

/** Normalise a last name for login matching: trim, lowercase, strip diacritics, spaces, hyphens, apostrophes, dots. */
export function normalizeLastName(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s\-‐-―'’‘`´.]+/g, "")
    .trim();
}

/** Digits only. */
export function digitsOnly(input: string): string {
  return input.replace(/\D+/g, "");
}

/** Last 4 digits of a phone number, or null if it has fewer than 4 digits. */
export function phoneLast4(phone: string): string | null {
  const d = digitsOnly(phone);
  return d.length >= 4 ? d.slice(-4) : null;
}

/** URL-safe slug from a title ("Muhurtham – The Wedding" → "muhurtham-the-wedding"). */
export function slugify(input: string): string {
  const s = input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return s || "event";
}

/** Pick a slug not in `taken`: base, base-2, base-3, ... */
export function uniqueSlug(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!set.has(candidate)) return candidate;
  }
}

/** Parse tag lists like "family; friends" or "family,friends" into normalised unique tags. */
export function parseTags(input: string | string[] | null | undefined): string[] {
  const parts = Array.isArray(input) ? input : (input ?? "").split(/[;,|]/);
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim().toLowerCase();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}
