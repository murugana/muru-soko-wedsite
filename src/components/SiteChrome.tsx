import Link from "next/link";
import type { SiteConfig, UiCopy } from "@/lib/content";
import { Menu, type MenuLink } from "./Menu";
import { CityPair, OrnamentRule, WaveRule } from "./ornaments";
import { SiteDates } from "./SiteDates";

/**
 * `isAdmin` is optional: when omitted (static pages) the menu reads the UI-only role cookie in the browser.
 * The date range is the guest's own (UI-only `ms_dates` cookie, see src/lib/site-dates.ts), else site.json's.
 */
export function SiteHeader({ site, links, isAdmin }: { site: SiteConfig; links: MenuLink[]; isAdmin?: boolean }) {
  return (
    <header
      className="sticky top-0 z-40 border-b border-[var(--line-soft)] bg-[rgba(233,211,187,0.82)] backdrop-blur-md"
      style={{ paddingTop: "var(--safe-top)" }}
    >
      <div
        className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6"
        style={{ paddingLeft: "max(1rem, var(--safe-left))", paddingRight: "max(1rem, var(--safe-right))" }}
      >
        <Link href="/" className="script -mb-1 text-[1.9rem] text-gold no-underline" aria-label={`${site.couple.displayNames} — home`}>
          {site.couple.displayNames}
        </Link>
        <div className="flex items-center gap-3">
          <SiteDates fallback={site.dates.display} className="eyebrow hidden text-[0.68rem] sm:inline" />
          <Menu links={links} isAdmin={isAdmin} coupleNames={site.couple.displayNames} />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter({ site, ui }: { site: SiteConfig; ui: UiCopy }) {
  return (
    <footer className="mt-24 pb-10 text-center" style={{ paddingBottom: "calc(var(--safe-bottom) + 2.5rem)" }}>
      <WaveRule className="opacity-80" />
      <div className="mx-auto mt-10 max-w-md px-6">
        <CityPair />
        <p className="tamil mt-6 text-2xl text-gold-deep" lang="ta">
          {site.thankYouTamil}
        </p>
        <p className="eyebrow mt-3">{ui.footerNote}</p>
        <p className="script mt-4 text-4xl text-gold">{site.couple.displayNames}</p>
        <OrnamentRule motif="heart" className="mt-4" width="max-w-[10rem]" />
        <p className="mt-4 text-sm tracking-[0.12em] text-ink-soft">
          {site.homeCity} <span aria-hidden="true">·</span> {site.weddingCity} <span aria-hidden="true">·</span>{" "}
          {site.couple.hashtag}
        </p>
      </div>
    </footer>
  );
}

/** Title block for inner pages. */
export function PageHeader({ title, summary, eyebrow }: { title: string; summary?: string; eyebrow?: string }) {
  return (
    <header className="anim-rise mx-auto max-w-2xl px-5 pt-12 pb-8 text-center sm:pt-16">
      {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
      <h1 className="mt-2 text-[2.6rem] leading-tight font-normal sm:text-5xl">{title}</h1>
      <OrnamentRule motif="kolam" className="mt-5" width="max-w-[14rem]" />
      {summary ? <p className="mt-5 text-lg text-ink-soft italic">{summary}</p> : null}
    </header>
  );
}

/** Narrow reading column used by content pages. */
export function PageBody({ children }: { children: React.ReactNode }) {
  return <div className="anim-rise-2 mx-auto grid max-w-2xl gap-8 px-4 sm:px-6">{children}</div>;
}
