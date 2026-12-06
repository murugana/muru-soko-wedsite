import Link from "next/link";
import type { SiteConfig, UiCopy } from "@/lib/content";
import { telHref, whatsappHref } from "@/lib/events";
import { BusIcon, ChatIcon, HeartIcon, PhoneIcon } from "./ornaments";

type Coordinator = SiteConfig["transportCoordinator"];

/** True when the coordinator's phone / WhatsApp are filled in (content/site.json); until then we show `pendingNote`. */
export function hasCoordinatorContact(c: Coordinator): boolean {
  return Boolean(c.phone?.trim() || c.whatsapp?.trim());
}

/** "Details will be filled in later" line shown instead of a phone number and buttons. */
function CoordinatorPending({ coordinator, className = "", plain = false }: { coordinator: Coordinator; className?: string; plain?: boolean }) {
  return (
    <p data-testid="coordinator-pending" className={`text-ink-soft italic ${className}`}>
      {plain ? coordinator.pendingContactNote : coordinator.pendingNote}
    </p>
  );
}

/** Call / WhatsApp buttons for the transport coordinator (only the ones whose details are filled in). */
export function CoordinatorActions({ coordinator, size = "sm" }: { coordinator: Coordinator; size?: "sm" | "md" }) {
  const cls = size === "sm" ? "btn btn-outline btn-sm" : "btn btn-outline";
  const phone = coordinator.phone?.trim();
  const whatsapp = coordinator.whatsapp?.trim();
  if (!phone && !whatsapp) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {phone ? (
        <a className={cls} href={telHref(phone)} aria-label={`Call ${coordinator.name} at ${phone}`}>
          <PhoneIcon className="h-4 w-4" /> Call
        </a>
      ) : null}
      {whatsapp ? (
        <a className={cls} href={whatsappHref(whatsapp)} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${coordinator.name}`}>
          <ChatIcon className="h-4 w-4" /> WhatsApp
        </a>
      ) : null}
    </div>
  );
}

/**
 * Inline block on an event card when the guest needs a ride (see needsTransport). With `contactLabel` (an event with
 * its own note, e.g. the Mehendi — see src/lib/transport-note.ts) it's just the note plus a plain contact line:
 * no "Shuttle details" link and no coordinator wording.
 */
export function TransportInline({
  coordinator,
  note,
  contactLabel = null,
}: {
  coordinator: Coordinator;
  note: string;
  contactLabel?: string | null;
}) {
  return (
    <div
      data-testid="transport-info"
      data-variant={contactLabel ? "contact" : "coordinator"}
      className="mt-5 border-t border-[var(--line-soft)] pt-4"
    >
      <div className="flex items-start gap-3">
        <BusIcon className="mt-0.5 h-5 w-5 shrink-0 text-ocean-deep" />
        <div className="min-w-0 flex-1">
          {contactLabel ? (
            <>
              <p className="text-[1.02rem] leading-snug text-ink-soft">{note}</p>
              {hasCoordinatorContact(coordinator) ? <p className="mt-1 text-sm text-ink-soft">{contactLabel}</p> : null}
            </>
          ) : (
            <>
              <p className="text-[1.02rem] leading-snug text-ink-soft">
                {note}{" "}
                <Link href="/travel#transport" className="link whitespace-nowrap">
                  Shuttle details
                </Link>
              </p>
              {coordinator.phone?.trim() ? (
                <p className="mt-1 text-sm text-ink-soft">
                  <span className="label mr-2">Coordinator</span>
                  <a className="link" href={telHref(coordinator.phone)}>
                    {coordinator.phone}
                  </a>
                </p>
              ) : null}
            </>
          )}
          {hasCoordinatorContact(coordinator) ? (
            <div className="mt-3">
              <CoordinatorActions coordinator={coordinator} />
            </div>
          ) : contactLabel ? null : (
            // The plain "Questions? Contact us" variant (e.g. the Mehendi) shows no "details will be filled in later" line.
            <CoordinatorPending coordinator={coordinator} className="mt-1 text-sm" />
          )}
        </div>
      </div>
    </div>
  );
}

/** Full coordinator card for the transport section of /travel. */
export function CoordinatorCard({ coordinator }: { coordinator: Coordinator }) {
  return (
    <section aria-labelledby="coordinator-title" className="card card-framed p-7 text-center sm:p-9" data-testid="transport-info">
      <BusIcon className="mx-auto h-7 w-7 text-gold" />
      <p className="eyebrow mt-3">Transport coordinator</p>
      <h2 id="coordinator-title" className="mt-2 text-2xl">
        {coordinator.name}
      </h2>
      {hasCoordinatorContact(coordinator) ? (
        <>
          {coordinator.phone?.trim() ? (
            <p className="mt-1 text-lg">
              <a className="link tabular-nums" href={telHref(coordinator.phone)}>
                {coordinator.phone}
              </a>
            </p>
          ) : null}
          {coordinator.hours ? <p className="mt-1 text-ink-soft italic">{coordinator.hours}</p> : null}
          <div className="mt-5 flex justify-center">
            <CoordinatorActions coordinator={coordinator} size="md" />
          </div>
        </>
      ) : (
        <CoordinatorPending coordinator={coordinator} className="mt-3" />
      )}
    </section>
  );
}

/**
 * Top of the transport section (/travel#transport) for guests staying at the resort. Both variants are in the (static) HTML and hidden by default;
 * inside <StayScope> the guest's `data-stay` shows one of them (CSS `.stay-note` in globals.css):
 * `resort` → "all the events are right here", `resort-away` → "most are here" + how to reach the events elsewhere.
 */
export function ResortStayNotes({ copy }: { copy: UiCopy["transportStay"] }) {
  const variants = [
    { variant: "all", text: copy.all, more: copy.allMore },
    { variant: "away", text: copy.away, more: null },
  ];
  return (
    <>
      {variants.map(({ variant, text, more }) => (
        <section
          key={variant}
          aria-label={copy.eyebrow}
          className="stay-note card card-framed p-7 text-center sm:p-9"
          data-testid="stay-note"
          data-variant={variant}
        >
          <HeartIcon className="mx-auto h-6 w-6 text-gold" />
          <p className="eyebrow mt-3">{copy.eyebrow}</p>
          <p className="mx-auto mt-3 max-w-md text-[1.3rem] leading-snug text-ink">{text}</p>
          {more ? <p className="mx-auto mt-3 max-w-md text-ink-soft italic">{more}</p> : null}
        </section>
      ))}
      {/* `resort-away` only: the events elsewhere (rides via the coordinator; no partner-hotel shuttles). */}
      <section
        aria-labelledby="stay-away-title"
        className="stay-note card px-6 py-8 sm:px-10 sm:py-10"
        data-testid="stay-away-events"
        data-variant="away"
      >
        <h2 id="stay-away-title" className="text-2xl">
          {copy.awayTitle}
        </h2>
        <p className="mt-3 text-[1.05rem] leading-relaxed text-ink-soft">{copy.awayBody}</p>
      </section>
    </>
  );
}

/** "Back to the airport" in the transport section of /travel (every guest): departures are arranged through the coordinator. */
export function AirportCard({ copy }: { copy: UiCopy["transportAirport"] }) {
  return (
    <section aria-labelledby="airport-title" className="card px-6 py-8 sm:px-10 sm:py-10" data-testid="transport-airport">
      <h2 id="airport-title" className="flex items-center gap-3 text-2xl">
        <BusIcon className="h-6 w-6 shrink-0 text-ocean-deep" />
        {copy.title}
      </h2>
      <p className="mt-3 text-[1.05rem] leading-relaxed text-ink-soft">{copy.body}</p>
    </section>
  );
}
