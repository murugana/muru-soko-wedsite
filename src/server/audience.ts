/** Audience rules: an event/notification is visible if its audience is empty or shares a tag with the guest. Admins see all. */
export function audienceMatches(audience: readonly string[], guest: { role: string; tags: readonly string[] }): boolean {
  if (guest.role === "admin") return true;
  if (!audience || audience.length === 0) return true;
  const tags = new Set(guest.tags.map((t) => t.toLowerCase()));
  return audience.some((a) => tags.has(a.toLowerCase()));
}
