/**
 * The inline transport note on an event card (shown when needsTransport()). Most off-site events use
 * content/ui.json `transportNote` (coordinator can help + "Shuttle details"). An event listed in
 * `transportNoteByEvent` (by slug, e.g. the Mehendi) uses its own text instead and gets only a plain
 * "Questions? Contact us" line with the coordinator's call / WhatsApp buttons — no ride promised, no shuttle link.
 */
export interface TransportNote {
  text: string;
  /** Set for overridden events: label for the plain contact line (and no "Shuttle details" link). */
  contactLabel: string | null;
}

export function transportNoteFor(
  copy: { transportNote: string; transportNoteByEvent?: Record<string, string>; transportQuestions: string; transportAtResort?: string },
  slug: string,
  /** The event is at the resort (shown to a guest staying elsewhere): `transportAtResort` — "it's at the resort, ask the coordinator". */
  opts: { eventOnProperty?: boolean } = {},
): TransportNote {
  const atResort = copy.transportAtResort?.trim();
  if (opts.eventOnProperty && atResort) return { text: atResort, contactLabel: null };
  const override = copy.transportNoteByEvent?.[slug]?.trim();
  return override ? { text: override, contactLabel: copy.transportQuestions } : { text: copy.transportNote, contactLabel: null };
}
