/**
 * Server-only loader for couple-editable content in /content (site.json, ui.json, pages/*.md).
 * Read from disk at request time (relative to process.cwd()) so edits don't need code changes.
 */
import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { cache } from "react";
import matter from "gray-matter";

export interface SiteConfig {
  couple: { displayNames: string; fullNames: string; hashtag: string };
  tagline: string;
  homeCity: string;
  weddingCity: string;
  timezone: string;
  homeTimezone: string;
  dates: { start: string; end: string; display: string };
  /** Morning check-out time shown with the guest's check-out date, e.g. "11:00 AM". */
  checkOutTime?: string;
  venue: { name: string; shortName: string; address: string; mapUrl: string; phone: string };
  transportCoordinator: { name: string; phone: string; whatsapp: string; hours: string };
  donation: { label: string; url: string; blurb: string };
  contact: { name: string; email: string };
  thankYouTamil: string;
}

/** Interface copy (headings, intros, photo captions). See content/ui.json. */
export interface UiCopy {
  eyebrow: string;
  greeting: string;
  featuredLabel: string;
  happeningNow: string;
  scheduleTitle: string;
  scheduleIntro: string;
  storyTitle: string;
  /** Photos in public/images; `position` is an optional CSS object-position focus point. */
  storyPhotos: { src: string; alt: string; caption: string; position?: string }[];
  login: { title: string; intro: string; help: string };
  transportNote: string;
  /** Per-event replacement for `transportNote` (by event slug); such cards get no ride promise / shuttle link. */
  transportNoteByEvent?: Record<string, string>;
  /** Contact line on an overridden event's transport note. */
  transportQuestions: string;
  /**
   * Top of /transport for guests staying at the resort (UI-only `ms_stay` cookie, src/lib/stay.ts): `all` (+ `allMore`)
   * when every one of their events is at the resort, `away` (+ the `awayTitle` / `awayBody` section) when some are
   * elsewhere (e.g. the Reception). Resort guests never see the partner-hotel shuttles (the markdown body).
   */
  transportStay: { eyebrow: string; all: string; allMore: string; away: string; awayTitle: string; awayBody: string };
  /** "Back to the airport" section on /transport (everyone). */
  transportAirport: { title: string; body: string };
  notificationsIntro: string;
  emptySchedule: string;
  footerNote: string;
  /** Arrival form on /travel and the home-page reminder banner. `partyDone` fills {name} and {flight}. */
  arrival: {
    title: string;
    intro: string;
    partyDone: string;
    saved: string;
    /** Home banner's attention label above the title ("Important"). */
    bannerImportant: string;
    bannerTitle: string;
    bannerBody: string;
    bannerCta: string;
    /** Banner's secondary button: "We'll get there ourselves" (saved at once), and the confirmation after it. */
    bannerSelfCta: string;
    bannerSelfDone: string;
    /** /travel when the guest said they'll make their own way, its undo button, and the message after undoing. */
    selfArranged: string;
    selfArrangedUndo: string;
    selfArrangedUndone: string;
    /** /travel when another party member said the party makes its own way ({name}). */
    partyDoneSelf: string;
    /** Default title / message of the admin's "Remind missing guests" notification. */
    reminderTitle: string;
    reminderBody: string;
  };
}

export interface ContentPage {
  slug: string;
  title: string;
  summary: string;
  order: number;
  body: string;
}

const contentDir = () => path.join(process.cwd(), "content");

export const getSite = cache(async (): Promise<SiteConfig> => {
  const raw = await fs.readFile(path.join(contentDir(), "site.json"), "utf8");
  return JSON.parse(raw) as SiteConfig;
});

export const getUi = cache(async (): Promise<UiCopy> => {
  const raw = await fs.readFile(path.join(contentDir(), "ui.json"), "utf8");
  return JSON.parse(raw) as UiCopy;
});

export const getPage = cache(async (slug: string): Promise<ContentPage | null> => {
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  try {
    const raw = await fs.readFile(path.join(contentDir(), "pages", `${slug}.md`), "utf8");
    const { data, content } = matter(raw);
    return {
      slug,
      title: String(data.title ?? slug),
      summary: String(data.summary ?? ""),
      order: Number(data.order ?? 99),
      body: content,
    };
  } catch {
    return null;
  }
});

export const listPages = cache(async (): Promise<ContentPage[]> => {
  const files = await fs.readdir(path.join(contentDir(), "pages"));
  const pages = await Promise.all(
    files.filter((f) => f.endsWith(".md")).map((f) => getPage(f.replace(/\.md$/, ""))),
  );
  return pages.filter((p): p is ContentPage => p !== null).sort((a, b) => a.order - b.order);
});

/** Replaces {firstName}-style placeholders in copy. */
export function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}
