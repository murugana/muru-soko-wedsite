/**
 * Server-only loader for couple-editable content in /content (site.json, ui.json, pages/*.md).
 * Read from disk at request time (relative to process.cwd()) so edits don't need code changes.
 */
import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { cache } from "react";
import matter from "gray-matter";
import { parseInvitations, type Invitation } from "./invitations";
import type { GuestUpsertField } from "./types";

export interface SiteConfig {
  couple: { displayNames: string; fullNames: string; hashtag: string };
  tagline: string;
  homeCity: string;
  weddingCity: string;
  timezone: string;
  homeTimezone: string;
  dates: { start: string; end: string; display: string };
  /** Hotel check-in time for the timeline's "Check in" entry, e.g. "2:00 PM" (noon when unset). */
  checkInTime?: string;
  /** Morning check-out time shown with the guest's check-out date, e.g. "11:00 AM". */
  checkOutTime?: string;
  venue: { name: string; shortName: string; address: string; mapUrl: string; phone: string };
  transportCoordinator: {
    name: string;
    /** Empty until the coordinator is confirmed — the site then shows `pendingNote` instead of call/WhatsApp. */
    phone: string;
    whatsapp: string;
    hours: string;
    pendingNote: string;
    /** Same, without naming the coordinator (event cards with their own note, e.g. the Mehendi). */
    pendingContactNote: string;
    /** On the /travel#transport coordinator card: getting home (cabs / Uber). Empty = not shown. */
    returnNote?: string;
  };
  /** `url` empty → `pendingNote` is shown instead of the button. */
  donation: { label: string; url: string; blurb: string; pendingNote?: string };
  contact: { name: string; email: string };
  thankYouTamil: string;
}

/** Interface copy (headings, intros, photo captions). See content/ui.json. */
export interface UiCopy {
  /**
   * "guest-change" notification to admins + managers whenever guests are added, changed or removed (one per save; see
   * src/server/guest-change-notify.ts). `{actor}` = who saved, `{names}` = guests (with the changed fields for updates).
   * `fields` = how each changed field is named (never the values).
   */
  guestChanges: {
    title: string;
    added: string;
    updated: string;
    removed: string;
    more: string;
    someone: string;
    fields: Record<GuestUpsertField, string>;
  };
  eyebrow: string;
  greeting: string;
  featuredLabel: string;
  openInMaps?: string;
  happeningNow: string;
  scheduleTitle: string;
  scheduleIntro: string;
  storyTitle: string;
  /** Photos in public/images; `position` is an optional CSS object-position focus point. */
  storyPhotos: { src: string; alt: string; caption: string; position?: string }[];
  /** The Google Photos shared album, linked at the bottom of the home page (omit or empty url = no link). */
  sharedAlbum?: { text: string; url: string };
  login: { title: string; intro: string; help: string };
  transportNote: string;
  /** Event card note for an event AT the resort, shown to guests staying elsewhere. */
  transportAtResort?: string;
  /** Per-event replacement for `transportNote` (by event slug); such cards get no ride promise / shuttle link. */
  transportNoteByEvent?: Record<string, string>;
  /** Contact line on an overridden event's transport note. */
  transportQuestions: string;
  /**
   * Top of the transport section (/travel#transport) for guests staying at the resort (UI-only `ms_stay` cookie, src/lib/stay.ts): `all` (+ `allMore`)
   * when every one of their events is at the resort, `away` (+ the `awayTitle` / `awayBody` section) when some are
   * elsewhere (e.g. the Reception). Resort guests never see the partner-hotel shuttles (the markdown body).
   */
  /** /hunt (treasure hunt). progress: {found}, {total}; remaining: {left}; complete: {percent}; outcomeAdvanced: {found};
   *  finishedBody: {duration}; finishedNotice*: {name}, {total}, {duration} (admins + managers);
   *  leaderboardFinished: {duration}; leaderboardPlaying: {found}, {total}. */
  hunt: {
    menuLabel: string;
    menuSummary: string;
    title: string;
    intro: string;
    notStarted: string;
    closed: string;
    staffPreview: string;
    progress: string;
    remaining: string;
    complete: string;
    clueTitle: string;
    clueMissing: string;
    outcomeStarted: string;
    outcomeAdvanced: string;
    outcomeAlready: string;
    outcomeOutOfOrder: string;
    outcomeUnknown: string;
    outcomeError: string;
    finishedTitle: string;
    finishedBody: string;
    signInTitle: string;
    signInBody: string;
    signUpPrompt: string;
    signUpLink: string;
    signUpAfter: string;
    finishedNoticeTitle: string;
    finishedNoticeBody: string;
    printTitle: string;
    leaderboardTitle: string;
    leaderboardEmpty: string;
    leaderboardFinished: string;
    leaderboardPlaying: string;
    leaderboardYou: string;
  };
  transportStay: { eyebrow: string; all: string; allMore: string; away: string; awayTitle: string; awayBody: string };
  notificationsIntro: string;
  emptySchedule: string;
  footerNote: string;
  /** Burger menu, above Log out: who is logged in, and who they are viewing the site as (admin → Test). */
  menu?: { loggedIn: string; viewingAs: string };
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
    /** Link text that replaces `{page}` in bannerSelfDone (links to the arrival form). */
    bannerSelfDoneLink: string;
    /**
     * When others in the guest's party have no answer yet, "We'll get there ourselves" first asks who for:
     * `bannerSelfWho` (the question), `bannerSelfJustMe`, `bannerSelfEveryone` (`{n}` = members without an answer,
     * the guest included) and `bannerSelfDoneParty` (confirmation; `{page}` as in bannerSelfDone).
     */
    bannerSelfWho: string;
    bannerSelfJustMe: string;
    bannerSelfEveryone: string;
    bannerSelfDoneParty: string;
    /** /travel when the guest said they'll make their own way, its undo button, and the message after undoing. */
    selfArranged: string;
    selfArrangedUndo: string;
    selfArrangedUndone: string;
    /** /travel when another party member said the guest makes their own way ({name}). */
    partyDoneSelf: string;
    /** Default title / message of the admin's "Remind missing guests" notification. */
    reminderTitle: string;
    reminderBody: string;
    /** /travel summary once arrival details are entered: "Added by {name} · {when}" (or without {when}), its buttons. */
    summaryBy: string;
    summaryByNoDate: string;
    summaryEdit: string;
    /** Button when another party member answered for the guest: open the form to change it ("Change mine"). */
    summaryAddOwn: string;
    summaryCancel: string;
    /** "Who is this for?" checklist of the party on the /travel form: heading, the guest's own label, a member's
     *  status (not added yet / own way / "added by {name}") and the error when nobody is ticked. */
    whoFor: string;
    whoForYou: string;
    whoForNotYet: string;
    whoForOwnWay: string;
    whoForAddedBy: string;
    whoForPickOne: string;
    /**
     * "arrival-member" notification to a party member whose answer someone else gave or changed (`{name}` = who did
     * it, `{flight}` = flight · landing time): see src/server/arrival-notify.ts.
     */
    memberNoticeTitle: string;
    memberNoticeFlight: string;
    memberNoticeFlightChanged: string;
    memberNoticeSelf: string;
    memberNoticeCleared: string;
    /** Admins' "arrival-update" notification (see ArrivalNoticeCopy in src/lib/arrival-summary.ts). */
    adminNoticeTitle: string;
    adminNoticePartyOf: string;
    adminNoticeFlight: string;
    adminNoticeFlightChanged: string;
    adminNoticeSelf: string;
    adminNoticeCleared: string;
    adminNoticePreviousSelf: string;
  };
  /**
   * Help page (/support) and the support-request notifications (src/server/support.ts). Notification titles fill
   * {name} (who wrote / resolved / asked) and {subject}.
   */
  /** Member cards and "Add someone to your party" on /profile; notifications to affected members. */
  party: {
    you: string;
    kid: string;
    noLogin: string;
    stayLabel: string;
    stayNotAnswered: string;
    /** `{resort}` = the venue's short name. */
    stayResort: string;
    stayNone: string;
    eventsLabel: string;
    eventsNone: string;
    eventsNoneChosen: string;
    transportLabel: string;
    transportYes: string;
    transportNo: string;
    save: string;
    saving: string;
    saved: string;
    savedFor: string;
    addTitle: string;
    addIntro: string;
    firstName: string;
    lastName: string;
    phone: string;
    phoneHelp: string;
    kidLabel: string;
    answersTitle: string;
    answersIntro: string;
    sameAs: string;
    add: string;
    added: string;
    addConflict: string;
    editName: string;
    saveName: string;
    cancel: string;
    remove: string;
    removeConfirm: string;
    removed: string;
    error: string;
    /** Party name given to a guest without one when they add their first member. */
    newPartyName: string;
    noticeTitle: string;
    /** `{name}` = who did it, `{fields}` = what changed ("events, transport"). */
    noticeUpdated: string;
    noticeAdded: string;
    /** Admins' + managers' "transport-request" notice: {actor}, {name}, {party}. */
    transportNoticeTitle: string;
    transportNoticeSelf: string;
    transportNoticeOther: string;
  };
  /** /profile ("Your profile"). stayNote: {page}. */
  profile: {
    menuLabel: string;
    menuSummary: string;
    title: string;
    intro: string;
    partyTitle: string;
    stayNote: string;
    stayPage: string;
  };
  join: {
    title: string;
    intro: string;
    code: string;
    firstName: string;
    lastName: string;
    phone: string;
    phoneHelp: string;
    partyName: string;
    partyNameHelp: string;
    submit: string;
    submitting: string;
    badCode: string;
    loginInstead: string;
    loginLink: string;
    partyTaken: string;
    tooMany: string;
    error: string;
    haveLogin: string;
    noticeTitle: string;
    noticeBody: string;
    noticeBodyLabel: string;
  };
  welcome: {
    title: string;
    intro: string;
    step: string;
    stayTitle: string;
    eventsTitle: string;
    transportTitle: string;
    transportHelp: string;
    arrivalTitle: string;
    partyTitle: string;
    partyIntro: string;
    next: string;
    back: string;
    skip: string;
    finish: string;
    added: string;
    notifyTitle: string;
    notifyIntro: string;
    notifyEnable: string;
    notifyEnabling: string;
    notifyOn: string;
    notifyNo: string;
    notifyIos: string;
    notifyLater: string;
    notifyBlocked: string;
    notifyUnsupported: string;
    notifyContinue: string;
  };
  /** The "turn on notifications" banner under the header (NotifyBanner). */
  notifyBanner: {
    text: string;
    enable: string;
    enabling: string;
    enabled: string;
    notNow: string;
    ios: string;
    iosHow: string;
    blocked: string;
  };
  support: {
    menuLabel: string;
    menuSummary: string;
    title: string;
    intro: string;
    newTitle: string;
    subjectLabel: string;
    subjectPlaceholder: string;
    messageLabel: string;
    messagePlaceholder: string;
    send: string;
    sending: string;
    sent: string;
    openTitle: string;
    resolvedTitle: string;
    empty: string;
    statusOpen: string;
    statusResolved: string;
    you: string;
    replyLabel: string;
    replySend: string;
    reopenNote: string;
    resolvedBy: string;
    reopened: string;
    edit: string;
    editLabel: string;
    editSave: string;
    editCancel: string;
    edited: string;
    notifyAssignedTitle: string;
    notifyNewTitle: string;
    notifyReplyTitle: string;
    notifyResolvedTitle: string;
    notifyReopenedTitle: string;
  };
  /** Home timeline: the guest's own check-in / check-out (`StayCard`). Titles fill {hotel}; `room` fills {number}. */
  stay?: {
    checkInLabel: string;
    checkOutLabel: string;
    checkInTitle: string;
    checkOutTitle: string;
    checkInNoHotel: string;
    checkOutNoHotel: string;
    room: string;
    link: string;
  };
  /** /accommodation when the guest's party has several rooms (party rooms). `room` fills {number}. */
  accommodation: {
    roomsTitle: string;
    /** Heading when the party list also has members who aren't in a party room ("Your party"). */
    partyTitle?: string;
    room: string;
    roomUnassigned: string;
    /** Marks the guest's own room. */
    yourRoom: string;
    extraBed: string;
    /** A room shared with another party's guests: `{who}` = "Karthik (The Karthik family)". */
    sharingWith: string;
    /** Card heading when the party has rooms but no hotel is set yet. */
    noHotel: string;
    /** Party row's adults / kids ("The Sharma family · 4 people · 2 adults, 2 kids"); `{n}` = the number, partySplit
     *  joins both parts. Only shown when the split is known (see src/lib/party-counts.ts). */
    partyAdult: string;
    partyAdults: string;
    partyKid: string;
    partyKids: string;
    partySplit: string;
    /** Line under the hotel name: staying at the wedding resort / at another hotel. */
    onProperty: string;
    offProperty: string;
    /** "Getting to the venue" section for guests at another hotel: `{venue}` = the resort's short name, `{travel}` =
     *  the hotel's "Getting to the venue" note (admin Hotels tab); venueShuttlesNoTravel when the hotel has none. */
    venueTitle: string;
    venueWhere: string;
    venueShuttles: string;
    venueShuttlesNoTravel: string;
    venueDirections: string;
    /** A room-list room's floor / accessibility (`{n}` = the floor number, floor 2 and up). */
    floorGround: string;
    floorFirst: string;
    floorN: string;
    /** A room-list room without an extra bed. */
    noExtraBed: string;
    /** /accommodation for a guest with no stay (no hotel, no room). */
    noStay: string;
  };
}

export interface ContentPage {
  slug: string;
  title: string;
  summary: string;
  order: number;
  /** false (frontmatter `menu: false`): not in the site menu, e.g. a section shown inside another page. */
  menu: boolean;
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

/**
 * The invitation list (content/invitations.json), in the couple's order, validated (see src/lib/invitations.ts).
 * Server code that needs the keys synchronously (API validation, visibility rules) uses the same file through
 * `INVITATIONS` in src/lib/invitations.ts (bundled at build time — the same deploy, so always identical).
 */
export const getInvitations = cache(async (): Promise<Invitation[]> => {
  const raw = await fs.readFile(path.join(contentDir(), "invitations.json"), "utf8");
  return parseInvitations(JSON.parse(raw));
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
      menu: data.menu !== false,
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
