import Link from "next/link";
import type { SiteConfig, UiCopy } from "@/lib/content";
import { telHref, whatsappHref } from "@/lib/events";
import { BusIcon, ChatIcon, HeartIcon, PhoneIcon } from "./ornaments";

type Coordinator = SiteConfig["transportCoordinator"];

/** Call / WhatsApp buttons for the transport coordinator. */
export function CoordinatorActions({ coordinator, size = "sm" }: { coordinator: Coordinator; size?: "sm" | "md" }) {
  const cls = size === "sm" ? "btn btn-outline btn-sm" : "btn btn-outline";
  return (
    <div className="flex flex-wrap gap-2">
      <a className={cls} href={telHref(coordinator.phone)} aria-label={`Call ${coordinator.name} at ${coordinator.phone}`}>
        <PhoneIcon className="h-4 w-4" /> Call
      </a>
      <a
        className={cls}
        href={whatsappHref(coordinator.whatsapp)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`WhatsApp ${coordinator.name}`}
      >
        <ChatIcon className="h-4 w-4" /> WhatsApp
      </a>
    </div>
  );
}

/** Inline block on an event card when the guest needs a ride (see needsTransport). */
export function TransportInline({ coordinator, note }: { coordinator: Coordinator; note: string }) {
  return (
    <div
      data-testid="transport-info"
      className="mt-5 border-t border-[var(--line-soft)] pt-4"
    >
      <div className="flex items-start gap-3">
        <BusIcon className="mt-0.5 h-5 w-5 shrink-0 text-ocean-deep" />
        <div className="min-w-0 flex-1">
          <p className="text-[1.02rem] leading-snug text-ink-soft">
            {note}{" "}
            <Link href="/transport" className="link whitespace-nowrap">
              Shuttle details
            </Link>
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            <span className="label mr-2">Coordinator</span>
            <a className="link" href={telHref(coordinator.phone)}>
              {coordinator.phone}
            </a>
          </p>
          <div className="mt-3">
            <CoordinatorActions coordinator={coordinator} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Full coordinator card for the /transport page. */
export function CoordinatorCard({ coordinator }: { coordinator: Coordinator }) {
  return (
    <section aria-labelledby="coordinator-title" className="card card-framed p-7 text-center sm:p-9" data-testid="transport-info">
      <BusIcon className="mx-auto h-7 w-7 text-gold" />
      <p className="eyebrow mt-3">Transport coordinator</p>
      <h2 id="coordinator-title" className="mt-2 text-2xl">
        {coordinator.name}
      </h2>
      <p className="mt-1 text-lg">
        <a className="link tabular-nums" href={telHref(coordinator.phone)}>
          {coordinator.phone}
        </a>
      </p>
      <p className="mt-1 text-ink-soft italic">{coordinator.hours}</p>
      <div className="mt-5 flex justify-center">
        <CoordinatorActions coordinator={coordinator} size="md" />
      </div>
    </section>
  );
}

/**
 * Top of /transport for guests staying at the resort. Both variants are in the (static) HTML and hidden by default;
 * inside <StayScope> the guest's `data-stay` shows one of them (CSS `.stay-note` in globals.css):
 * `resort` → "all the events are right here", `resort-away` → "most are here; for the others…".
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
    </>
  );
}
