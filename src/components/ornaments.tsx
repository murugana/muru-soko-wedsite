/**
 * Fine line ornaments & icons (inline SVG, currentColor). Server-safe — no hooks.
 * Stroke weights are deliberately hairline to echo the engraved invitation.
 */
import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { title?: string };

function Svg({ title, children, ...props }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      {...props}
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  );
}

/** Interlocking wedding rings with a tiny heart, as on the gold card. */
export function RingsIcon(props: IconProps) {
  return (
    <Svg viewBox="0 0 40 34" strokeWidth={1.4} {...props}>
      <circle cx="15" cy="21" r="9.5" />
      <circle cx="25" cy="21" r="9.5" />
      <path d="M20 9.2c-1.4-1.6-3.6-.8-3.6.9 0 1.4 1.9 2.6 3.6 3.9 1.7-1.3 3.6-2.5 3.6-3.9 0-1.7-2.2-2.5-3.6-.9z" fill="currentColor" stroke="none" />
      <path d="M17.2 5.6l1.3 1.4M22.8 5.6l-1.3 1.4M20 4v2" strokeWidth={1} />
    </Svg>
  );
}

export function HeartIcon(props: IconProps) {
  return (
    <Svg viewBox="0 0 24 24" strokeWidth={1.3} {...props}>
      <path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.4 4.2 4.2 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z" />
      <path d="M12 16.5s-4-2.6-4-5.6a2.2 2.2 0 0 1 4-1.3 2.2 2.2 0 0 1 4 1.3c0 3-4 5.6-4 5.6z" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** A small kolam (pulli) motif — dots in a diamond with a looping line. */
export function KolamIcon(props: IconProps) {
  return (
    <Svg viewBox="0 0 32 32" strokeWidth={1.1} {...props}>
      {[
        [16, 6],
        [11, 11],
        [21, 11],
        [6, 16],
        [16, 16],
        [26, 16],
        [11, 21],
        [21, 21],
        [16, 26],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="0.9" fill="currentColor" stroke="none" />
      ))}
      <path d="M16 3.5 28.5 16 16 28.5 3.5 16z" />
      <path d="M16 9.5c3.6 0 6.5 2.9 6.5 6.5S19.6 22.5 16 22.5 9.5 19.6 9.5 16 12.4 9.5 16 9.5z" />
    </Svg>
  );
}

export type Motif = "rings" | "heart" | "kolam" | "dot";

/** Thin rule — motif — thin rule. */
export function OrnamentRule({
  motif = "rings",
  className = "",
  width = "max-w-xs",
}: {
  motif?: Motif;
  className?: string;
  width?: string;
}) {
  const Icon = motif === "rings" ? RingsIcon : motif === "heart" ? HeartIcon : motif === "kolam" ? KolamIcon : null;
  return (
    <div className={`mx-auto flex w-full ${width} items-center gap-4 text-gold ${className}`} aria-hidden="true">
      <span className="h-px flex-1 bg-gradient-to-r from-transparent via-[var(--line)] to-[var(--line)]" />
      {Icon ? (
        <Icon className={motif === "rings" ? "h-7 w-8" : "h-5 w-5"} />
      ) : (
        <span className="h-1.5 w-1.5 rotate-45 bg-current" />
      )}
      <span className="h-px flex-1 bg-gradient-to-l from-transparent via-[var(--line)] to-[var(--line)]" />
    </div>
  );
}

/** Blue-and-gold waves joining Seattle and Chennai. */
export function WaveRule({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 600 40"
      preserveAspectRatio="none"
      className={`block h-6 w-full ${className}`}
      aria-hidden="true"
      fill="none"
    >
      <path d="M0 22 C 75 6, 150 6, 225 22 S 375 38, 450 22 S 560 8, 600 16" stroke="var(--color-ocean)" strokeWidth="1.6" opacity="0.75" />
      <path d="M0 28 C 75 12, 150 12, 225 28 S 375 44, 450 28 S 560 14, 600 22" stroke="var(--color-gold)" strokeWidth="1" opacity="0.8" />
      <path d="M0 16 C 75 0, 150 0, 225 16 S 375 32, 450 16 S 560 2, 600 10" stroke="var(--color-gold)" strokeWidth="0.7" opacity="0.5" />
    </svg>
  );
}

export function SpaceNeedleIcon(props: IconProps) {
  return (
    <Svg viewBox="0 0 24 40" strokeWidth={1.1} {...props}>
      <path d="M12 1v6" />
      <path d="M6 9.5h12l-2 2.5H8z" />
      <path d="M9 8l1.5-1h3L15 8" />
      <path d="M10.2 12 8.5 38M13.8 12l1.7 26M9.6 20h4.8M9 28h6M7 38h10" />
    </Svg>
  );
}

export function GopuramIcon(props: IconProps) {
  return (
    <Svg viewBox="0 0 28 40" strokeWidth={1.1} {...props}>
      <path d="M14 1.5v2.5M12 5.5c0-1.2 4-1.2 4 0v1.5h-4z" />
      <path d="M9 7h10l1 5H8zM7.5 12h13l1.2 6H6.3zM6 18h16l1.3 7H4.7zM4.5 25h19l1.5 7H3z" />
      <path d="M2 32h24v6H2zM12 38v-4h4v4" />
      <path d="M11 9.5h6M10 15h8M9 21.5h10M8 28.5h12" strokeWidth={0.7} />
    </Svg>
  );
}

/** The small filled heart from {@link RingsIcon}, re-centred on (34, 6) so it sits on the CityPair wave's midline. */
const WAVE_HEART = "M34 4c-1.4-1.6-3.6-.8-3.6.9 0 1.4 1.9 2.6 3.6 3.9 1.7-1.3 3.6-2.5 3.6-3.9 0-1.7-2.2-2.5-3.6-.9z";

/** Seattle ↔ Chennai: Space Needle — wave — ♥ — wave — gopuram (the one shared motif; used on login, footer, offline). */
export function CityPair({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-end justify-center gap-3 text-gold ${className}`} aria-hidden="true" data-testid="city-pair">
      <SpaceNeedleIcon className="h-9 w-5" data-part="needle" />
      <svg viewBox="0 0 68 12" className="mb-1 h-3 w-17" fill="none" data-part="wave">
        <path d="M1 6c5-5 9-5 14 0s9 5 14 0" stroke="var(--color-ocean)" strokeWidth="1.3" strokeLinecap="round" data-part="wave-left" />
        <path d={WAVE_HEART} transform="translate(34 6) scale(1.3) translate(-34 -6)" fill="currentColor" data-part="heart" />
        <path d="M39 6c5-5 9-5 14 0s9 5 14 0" stroke="var(--color-ocean)" strokeWidth="1.3" strokeLinecap="round" data-part="wave-right" />
      </svg>
      <GopuramIcon className="h-9 w-6" data-part="gopuram" />
    </div>
  );
}

/* ---- UI icons ---- */
export const MapPinIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
    <circle cx="12" cy="10" r="2.3" />
  </Svg>
);
export const ClockIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Svg>
);
export const DressIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <path d="M9 3l1.2 3.5h3.6L15 3M10.2 6.5 8 11l-3 10h14l-3-10-2.2-4.5" />
    <path d="M8 11h8" />
  </Svg>
);
export const CalendarIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="1.5" />
    <path d="M3.5 9.5h17M8 3v4M16 3v4M12 12.5v5M9.5 15h5" />
  </Svg>
);
export const PhoneIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <path d="M6.5 3.5h3l1.5 4-2 1.3a11 11 0 0 0 6.2 6.2l1.3-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z" />
  </Svg>
);
export const ChatIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <path d="M4 20l1.3-3.8A8 8 0 1 1 8 19z" />
    <path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-1.8-1-1 .8a4 4 0 0 1-2-2l.8-1-1-1.8z" strokeWidth={1} />
  </Svg>
);
export const BusIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <rect x="4.5" y="3.5" width="15" height="14" rx="2.5" />
    <path d="M4.5 11h15M8 17.5V20M16 17.5V20M8 14.5h.01M16 14.5h.01M8 6.5h8" />
  </Svg>
);
export const BellIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" />
    <path d="M10 20.5a2 2 0 0 0 4 0" />
  </Svg>
);
export const ArrowIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Svg>
);
export const ShareIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <path d="M12 3v12M8 7l4-4 4 4" />
    <path d="M6 11H5v9.5h14V11h-1" />
  </Svg>
);
export const PlusSquareIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <rect x="4" y="4" width="16" height="16" rx="3" />
    <path d="M12 8.5v7M8.5 12h7" />
  </Svg>
);
export const GiftIcon = (p: IconProps) => (
  <Svg viewBox="0 0 24 24" strokeWidth={1.4} {...p}>
    <rect x="4" y="9" width="16" height="11" rx="1" />
    <path d="M3 9h18M12 9v11M12 9c-1-3-5-4-5-1.5S11 9 12 9zm0 0c1-3 5-4 5-1.5S13 9 12 9z" />
  </Svg>
);
