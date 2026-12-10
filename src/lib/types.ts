/**
 * Shared domain types — the contract between frontend and backend.
 * Both sides import from here. Change only with care: update docs/ARCHITECTURE.md too.
 * All timestamps crossing the API are ISO-8601 strings in UTC (e.g. "2026-12-10T02:00:00.000Z").
 */

export const EVENT_CATEGORIES = ["wedding", "social", "games", "logistics"] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

/** Lower number = higher priority for the "next event" hero. Wedding events win over games/social. */
export const CATEGORY_PRIORITY: Record<EventCategory, number> = {
  wedding: 0,
  social: 1,
  games: 2,
  logistics: 3,
};

export const CATEGORY_LABEL: Record<EventCategory, string> = {
  wedding: "Wedding",
  social: "Social",
  games: "Games & Activities",
  logistics: "Logistics",
};

/** guest; manager = sees everything in /admin read-only and helps with support requests; admin = full access. */
export type Role = "guest" | "manager" | "admin";
export const ROLES = ["guest", "manager", "admin"] as const;

export interface WeddingEvent {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: EventCategory;
  venueName: string;
  venueAddress: string | null;
  mapUrl: string | null;
  /** True if the event happens at the wedding resort (Fortune Beach Resort, ECR Chennai). */
  onProperty: boolean;
  startsAt: string;
  endsAt: string | null;
  dressCode: string | null;
  /** Invitation keys (content/invitations.json) whose holders see this event — at least one. Guests invited to
   *  `all` see every event without it being listed; a guest with no invitation counts as `reception`. */
  audience: string[];
  /** Minutes before startsAt to push a reminder. null = no reminder. */
  reminderMinutesBefore: number | null;
  reminderSentAt: string | null;
  published: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Payload for creating/updating an event (admin). */
export type EventInput = Omit<
  WeddingEvent,
  "id" | "reminderSentAt" | "createdAt" | "updatedAt" | "slug"
> & { slug?: string };

/** A hotel guests stay at (admin-managed, table `hotels`). */
export interface Hotel {
  id: string;
  name: string;
  address: string | null;
  /** Google Maps link. */
  mapUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  /** Off-site hotels: getting to the wedding venue by car ("3 km away, about 7–10 minutes depending on traffic"). */
  venueTravel: string | null;
  /** Off-site hotels: Google Maps directions from the hotel to the wedding venue. */
  venueDirectionsUrl: string | null;
}

/** Admin view of a hotel. */
export interface HotelRecord extends Hotel {
  /** Number of guests linked to this hotel. */
  guests: number;
}

export type HotelInput = Omit<Hotel, "id">;

export interface Accommodation {
  /** Links the guest to a hotel by name (unknown names create a bare hotel). */
  hotelName: string | null;
  /** Details of that hotel (read-only here; edit them in the admin Hotels tab). */
  hotel?: Hotel | null;
  /** True if staying at the wedding resort itself. */
  stayingOnProperty: boolean;
  /** The room-list room the guest sleeps in (`Room.label`, e.g. "7"); null = not roomed yet. The room number, hotel,
   *  floor, extra beds and who they share with all come from that room (src/lib/party-stay.ts, src/lib/room-plan.ts). */
  room: string | null;
  checkIn: string | null; // YYYY-MM-DD
  checkOut: string | null; // YYYY-MM-DD
  notes: string | null;
}

/** A guest's arrival at Chennai (MAA), entered by the guest on /travel. */
export interface Arrival {
  /** e.g. "EK 544" (upper-cased, single spaces). */
  flightNumber: string;
  /** Landing time as a UTC ISO string (entered and shown in IST). */
  arrivalAt: string;
  updatedAt: string | null;
}

/**
 * Body of PUT /api/me/arrival — one of:
 * - `{ flightNumber, arrivalAt }` saves a flight (and clears "making our own way");
 * - `{ flightNumber: null, arrivalAt: null }` clears the arrival details (flight and "own way");
 * - `{ selfArranged: true }` = "We'll get there ourselves" (clears any flight); `{ selfArranged: false }` undoes it.
 * `applyTo`: who it is for — guest ids in the guest's party (from `members`), or "unanswered" = the guest plus every
 * member without an answer yet; omitted = just the guest.
 */
export type ArrivalInput = (
  | { flightNumber: string | null; arrivalAt: string | null; selfArranged?: undefined }
  | { selfArranged: boolean; flightNumber?: null; arrivalAt?: null }
) & { applyTo?: string[] | "unanswered" };

/**
 * A guest's arrival status. Answers are per person; a party member can give one for others (they choose who it's
 * for). `filled` = the guest has an answer; `filledBy` = who gave it (the guest themself, or another member) with the
 * guest's answer.
 */
export interface PartyArrival {
  partyName: string | null;
  filled: boolean;
  /** Others in the guest's party (not the guest) without an answer yet — the home banner's "Everyone …" choice. */
  othersUnanswered?: number;
  filledBy: {
    guestId: string;
    firstName: string;
    lastName: string;
    /** The flight, or null when making their own way (`selfArranged`). */
    arrival: Arrival | null;
    selfArranged: boolean;
    /** When the answer was last saved (UTC ISO), if known — the "added by …, <when>" line on /travel. */
    updatedAt?: string | null;
  } | null;
}

/** A member of the guest's party on /travel ("Who is this for?"), with their arrival answer. */
export interface ArrivalMember {
  guestId: string;
  firstName: string;
  lastName: string;
  /** The logged-in guest. */
  you: boolean;
  kid: boolean;
  arrival: Arrival | null;
  selfArranged: boolean;
  /** Who gave their answer when it wasn't them: "you" (the logged-in guest) or a name; null = their own / none. */
  by: string | null;
}

/** GET / PUT /api/me/arrival response. */
export interface ArrivalResponse {
  /** The guest's arrival answer (whoever gave it — see `party.filledBy`). */
  arrival: Arrival | null;
  /** The guest is making their own way to the venue. */
  selfArranged: boolean;
  party: PartyArrival;
  /** The guest first, then the rest of their party by name. */
  members: ArrivalMember[];
}

/** What the logged-in user sees about themselves (GET /api/me). Never includes the full phone number. */
export interface GuestProfile {
  id: string;
  firstName: string;
  lastName: string;
  role: Role;
  /** Invitation keys (content/invitations.json), stored in `guests.tags`. Empty = no invitation set → reception only. */
  invitations: string[];
  /** Party (household) name, e.g. "The Sharma family"; the same for everyone in the party. */
  partyName: string | null;
  /** Number of people in the party: partyAdults + partyKids (worked out, not stored); null when not entered. */
  partySize: number | null;
  /** Adults / kids the party said they are — the same for every member; both null = not entered. */
  partyAdults: number | null;
  partyKids: number | null;
  accommodation: Accommodation;
  /** The guest's arrival details (they, or a party member for them, entered a flight). */
  arrival: Arrival | null;
  /** The guest said they'll make their own way to the venue ("We'll get there ourselves"); no flight needed. */
  arrivalSelfArranged: boolean;
  /** A child: rooms and parties show adults and kids ("2 adults, 2 kids") instead of just a number of people. */
  kid?: boolean;
  /** Joined on /join and hasn't finished the welcome questions (/welcome) yet. */
  welcomePending?: boolean;
}

/** Floor a guest needs: "ground" = ground floor (no stairs), "first" = first floor (one flight up). */
export const FLOOR_NEEDS = ["ground", "first"] as const;
export type FloorNeed = (typeof FLOOR_NEEDS)[number];

/**
 * What a guest needs from their room (admin only; guests never see it). Rooms have the matching capabilities (room
 * list: floor, bed type); the admin room views show each room's guests' needs and flag a room that doesn't fit.
 */
export interface GuestRoomNeeds {
  floorNeed?: FloorNeed | null;
  /** Separate (twin) beds, not one king bed. */
  separateBeds?: boolean;
  /** Other guests (ids) this guest shares a room with: their rooms are one room (any number of guests). */
  roomsWith?: string[];
}

/**
 * Profile answers (drizzle/0023), given on /party by the guest or anyone in their party, or by an admin.
 * Every field: null / absent = not answered yet.
 */
export interface GuestAnswers {
  /** "We need transport": yes / no. */
  needsTransport?: boolean | null;
  /** The events (ids) they're coming to, out of the ones they're invited to. */
  attendingEventIds?: string[] | null;
  /** They told us they're not staying at a hotel. */
  noHotel?: boolean;
}

/** Where a party member is staying, as /party asks it. null = not answered. */
export type StayChoice = "resort" | "hotel" | "none" | null;

/** One member on /party (GET /api/me/party). */
export interface PartyMemberView {
  guestId: string;
  firstName: string;
  lastName: string;
  kid: boolean;
  /** The logged-in guest. */
  you: boolean;
  /** Has a phone number, so they can log in themselves. */
  canLogin: boolean;
  stay: StayChoice;
  /** stay "hotel": which one. */
  hotelName: string | null;
  /** Event ids they're coming to (only events they can see); null = not answered. */
  attending: string[] | null;
  needsTransport: boolean | null;
  /** The events they're invited to (published, in schedule order): the choices for "Coming to". */
  events: { id: string; title: string; startsAt: string }[];
  /** Name and "kid" can be corrected, and the member removed, from /party (members who can't log in, not the guest). */
  editable: boolean;
}

/** GET /api/me/party. */
export interface PartyView {
  partyName: string | null;
  /** The guest first, then the rest by name. */
  members: PartyMemberView[];
  /** The wedding resort's short name (first choice under "Staying at"). */
  resortName: string;
  /** The other hotels (Admin → Hotels), by name. */
  hotels: string[];
}

/** Admin view of a guest (includes phone). */
export interface GuestRecord extends GuestProfile, GuestRoomNeeds, GuestAnswers {
  /** Null for a guest who won't log in (no login key; e.g. a child). */
  phone: string | null;
  /** Who gave the guest's arrival answer: their own id, or a party member's who answered for them; null = none. */
  arrivalBy?: string | null;
  /** The sign-up code they joined with (or were added under by someone who did); null = added by an admin. */
  signupCodeId?: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  pushSubscriptions: number;
}

export type GuestInput = {
  firstName: string;
  lastName: string;
  /** null = no login (e.g. a child). */
  phone: string | null;
  role?: Role;
  /** Invitation keys (legacy alias accepted by the API: `tags`). */
  invitations?: string[];
  partyName?: string | null;
  partyAdults?: number | null;
  partyKids?: number | null;
  kid?: boolean;
  floorNeed?: FloorNeed | null;
  separateBeds?: boolean;
  /** Guest ids. */
  roomsWith?: string[];
  noHotel?: boolean;
  /** Event slugs (null = not answered). */
  attending?: string[] | null;
  needsTransport?: boolean | null;
  accommodation?: Partial<Omit<Accommodation, "hotel">>;
};

/**
 * The guest fields of the upsert procedure (POST /api/admin/guests/upsert), in the order of the spreadsheet header.
 * Every field is its own named, typed parameter; the admin bulk form's header row uses exactly these names.
 */
export const GUEST_UPSERT_FIELDS = [
  "firstName",
  "lastName",
  "phone",
  "role",
  "invitations",
  "hotelName",
  "stayingOnProperty",
  "room",
  "checkIn",
  "checkOut",
  "notes",
  "partyName",
  "partyAdults",
  "partyKids",
  "arrivalFlight",
  "arrivalAt",
  "arrivalSelfArranged",
  "kid",
  "floorNeed",
  "separateBeds",
  "roomsWith",
  "noHotel",
  "attending",
  "needsTransport",
] as const;
export type GuestUpsertField = (typeof GUEST_UPSERT_FIELDS)[number];

/**
 * One guest for the upsert procedure. Omitted field = leave unchanged (or the default for a new guest);
 * explicit `null` = clear it. Guests are matched on the login key (last name ignoring case/spaces/accents +
 * last 4 digits of the phone) unless `id` names the guest — needed to change someone's last name or phone.
 */
export interface GuestUpsertInput {
  /** Update exactly this guest (its last name / phone may then change). Without it, match on the login key. */
  id?: string;
  /** Required for a new guest. */
  firstName?: string;
  /** Required unless `id` is given. */
  lastName?: string;
  /** Required unless `id` is given. Any format; guests log in with the last 4 digits. `null` = no phone: the guest
   *  won't log in (e.g. a child); such a guest is matched on last name + first name. */
  phone?: string | null;
  role?: Role;
  /** Invitation keys from content/invitations.json (e.g. ["mehendi", "marriage"]); unknown keys are an error.
   *  `null` / `[]` = no invitation set (→ reception only). */
  invitations?: string[] | null;
  /** @deprecated Legacy alias of `invitations` (don't send both). */
  tags?: string[] | null;
  hotelName?: string | null;
  stayingOnProperty?: boolean | null;
  /** The room-list room the guest sleeps in (its label, e.g. "7"); null = take them out of their room. The room must
   *  be on the room list and have space (maximum occupancy, counting everyone in it after the whole request). */
  room?: string | null;
  /** YYYY-MM-DD */
  checkIn?: string | null;
  /** YYYY-MM-DD */
  checkOut?: string | null;
  /** Accommodation notes shown to the guest. */
  notes?: string | null;
  partyName?: string | null;
  /** Adults in the party (0–50; kids default to 0). A party fact: saved on every member of the party. */
  partyAdults?: number | null;
  /** Kids in the party (0–50). Needs partyAdults (given now or already stored). Saved on every member. */
  partyKids?: number | null;
  /** Arrival flight into Chennai, e.g. "EK 544" (normalised: upper case, single spaces). Needs `arrivalAt` (given
   *  now or already stored). Setting a flight clears `arrivalSelfArranged`; null clears the flight and its time. */
  arrivalFlight?: string | null;
  /** Landing time: an ISO date-time with a zone ("2026-12-08T03:05:00+05:30", "…Z"), or a wall-clock time in the
   *  wedding time zone (IST) like "2026-12-08 03:05" / "2026-12-08T03:05". Reported back in UTC ISO. */
  arrivalAt?: string | null;
  /** "We'll get there ourselves": true clears any flight; false / null unsets it. */
  arrivalSelfArranged?: boolean | null;
  /** Also give this guest's arrival answer (as set by this row) to these party members (guest ids or full names); it
   *  is recorded as given by this guest. */
  arrivalAlsoFor?: string[];
  /** A child (rooms and parties count them as kids); null = no. */
  kid?: boolean | null;
  /** Room need: "ground" (no stairs) or "first" (one flight up); null = any floor. */
  floorNeed?: FloorNeed | null;
  /** Room need: separate (twin) beds; null = no. */
  separateBeds?: boolean | null;
  /**
   * Other guests this guest shares a room with: each a guest id or a full name ("Madhuri Popuri", exactly one guest
   * on the list or in the same request). A comma-separated string is accepted too. [] / null = none.
   */
  roomsWith?: string[] | string | null;
  /** Not staying at a hotel: true clears `hotelName` and `stayingOnProperty` (and can't be sent with a hotel); a
   *  hotel (or staying at the resort) clears it. null = no. */
  noHotel?: boolean | null;
  /** The events they're coming to: event slugs (or ids), out of the events they're invited to; a comma-separated
   *  string is accepted too. [] = none of them; null = not answered. Reported back as slugs. */
  attending?: string[] | string | null;
  /** "We need transport": true / false; null = not answered. */
  needsTransport?: boolean | null;
}

export type GuestUpsertAction = "create" | "update" | "unchanged" | "error";

export interface GuestUpsertResult {
  /** Position in the request's `guests` array (0-based). */
  index: number;
  action: GuestUpsertAction;
  /** The guest's id (for a dry-run create: absent). */
  guestId?: string;
  /** How the guest logs in after the change. */
  login: { lastName: string; phoneLast4: string } | null;
  /** Fields that change, old → new (a new guest: from null). */
  changes?: Partial<Record<GuestUpsertField, { from: unknown; to: unknown }>>;
  /** The hotel the guest links to, and whether it already exists ("new" = will be created as a bare hotel). */
  hotel?: { name: string; status: "existing" | "new" };
  /** The party the guest is in after the change (spelling of an existing party wins), whether it already exists
   *  ("new" = no other guest has this party name — check for typos) and how many other guests are in it. */
  party?: { name: string; status: "existing" | "new"; members: number };
  /** Other guests this row also changes: party members who take the party's adults / kids or arrival answer. */
  alsoUpdates?: { guestId: string; name: string; fields: GuestUpsertField[] }[];
  /** Informational notes by field, never an error (e.g. a room need the chosen room doesn't meet). */
  warnings?: Record<string, string>;
  /** Problems by field ("_" = the row as a whole). */
  errors?: Record<string, string>;
}

export interface GuestUpsertResponse {
  dryRun: boolean;
  results: GuestUpsertResult[];
  summary: { created: number; updated: number; unchanged: number; errors: number };
  /** Set when nothing was saved because a row has errors (HTTP 400). */
  error?: string;
}

/** Bed setup of a room-list room: one king bed or two single (twin) beds. */
export const BED_TYPES = ["king", "twin"] as const;
export type BedType = (typeof BED_TYPES)[number];

/**
 * One room of the room list (table `rooms`): every room the couple has booked, e.g. rooms 1–40 at the wedding resort.
 * `label` is the couple's own number for it; `roomNumber` is the hotel's, once the hotel assigns it.
 */
export interface Room {
  label: string;
  /** null = the wedding resort; otherwise another hotel's name. */
  hotelName: string | null;
  /** 0 = ground floor, 1 = first floor, …; null = not known. */
  floor: number | null;
  bedType: BedType | null;
  /** Whether the room needs an extra bed: null = automatic (a 3rd adult or any kid); true / false = the admin's choice. */
  extraBedNeeded: boolean | null;
  /** Adults the beds sleep (default 2); the extra bed sleeps 1 more adult or 2 kids. */
  maxAdults: number;
  /** The hotel's room number; null until the hotel assigns it. */
  roomNumber: string | null;
  notes: string | null;
}

export const ROOM_FIELDS = ["hotelName", "floor", "bedType", "extraBedNeeded", "maxAdults", "roomNumber", "notes"] as const;
export type RoomField = (typeof ROOM_FIELDS)[number];

/** One room in POST /api/admin/rooms: the room with this label is created or replaced (omitted fields are empty). */
export type RoomInput = { label: string } & { [K in RoomField]?: Room[K] | null };

/** What happens to one room of the room list. */
export interface RoomChange {
  /** Position in the request (`rooms`, then `remove`). */
  index: number;
  label: string | null;
  action: "add" | "update" | "unchanged" | "remove" | "error";
  from: Room | null;
  to: Room | null;
  changes?: Partial<Record<RoomField, { from: unknown; to: unknown }>>;
  /** Problems by field ("label", "floor", …). */
  errors?: Record<string, string>;
  /** Informational: e.g. removing a room guests are in (they become not roomed). */
  warnings?: Record<string, string>;
}

export interface RoomsResponse {
  dryRun: boolean;
  results: RoomChange[];
  summary: { added: number; updated: number; unchanged: number; removed: number; errors: number };
  /** Set when nothing was saved because a room has errors (HTTP 400). */
  error?: string;
}

/** A guest in a room-list room (admin Rooms tab). */
export interface RoomGuest {
  id: string;
  /** "First Last". */
  name: string;
  partyName: string | null;
  kid: boolean;
  /** Their room needs ("first floor (one flight up), separate beds; rooms with Madhuri Popuri"); "" = none. */
  needs: string;
}

/** A room-list room with the guests in it (admin Rooms tab, GET /api/admin/rooms). */
export interface RoomWithGuests extends Room {
  guests: RoomGuest[];
  adults: number;
  kids: number;
  /** Needs the room doesn't meet ("On floor 2 — Sahana Naresh needs the first floor"). */
  unmet: string[];
  /** "Rooms with" that this room splits: "Sahana Naresh rooms with Madhuri Popuri, who is in room 8 / not roomed yet". */
  apart: string[];
  /** The room's "Extra bed needed" bit: `needed` (the admin's choice, else the automatic rule) and what the automatic rule says. */
  extraBed: { needed: boolean; auto: boolean };
  /** "3 adults, 1 kid — room sleeps 2 adults + an extra bed (1 adult or 2 kids)" when it's fuller than that (a warning). */
  overCapacity?: string;
}

/** An admin API token as listed in /admin (the secret itself is only returned once, on creation). */
export interface ApiTokenRecord {
  id: string;
  name: string;
  /** First characters of the token, to recognise it. */
  prefix: string;
  /** The admin the token acts as. */
  owner: { id: string; firstName: string; lastName: string } | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface BroadcastNotification {
  id: string;
  title: string;
  body: string;
  url: string | null;
  /** "broadcast" = sent by an admin; "reminder" = automatic event reminder; "event-update" = event changed;
   *  "arrival-reminder" = admin's "Remind missing guests" (addressed to specific guests only);
   *  "arrival-update" = a guest saved / changed / cleared their arrival details on /travel (addressed to admins only);
   *  "support-request" = a new support request (addressed to admins + managers); "support-update" = a reply,
   *  "arrival-member" = someone in the party gave / changed this guest's arrival (addressed to that guest only);
   *  "guest-change" = guests added / changed / removed (addressed to admins + managers, except who saved);
   *  "guest-signup" = someone joined with a sign-up code on /join (admins + managers);
   *  "party-update" = someone in the party changed this guest's details on /party or added them (that guest only);
   *  resolution or reopening on a support request (addressed to its creator + everyone who acted on it);
   *  "transport-request" = a guest said they or a party member need transport (admins + managers);
   *  "hunt-finished" = a player found the last treasure-hunt code (admins + managers). */
  kind: "broadcast" | "reminder" | "event-update" | "arrival-reminder" | "arrival-update" | "arrival-member" | "guest-change" | "guest-signup" | "party-update" | "support-request" | "support-update" | "transport-request" | "hunt-finished";
  eventId: string | null;
  /** Who it was addressed to: invitation keys (`none` = guests with no invitation set). Empty = everyone (only
   *  notifications sent before invitations existed, and the arrival reminder, which uses a recipient list). */
  audience: string[];
  sentAt: string;
  recipients: number;
}

export type NotificationKind = BroadcastNotification["kind"];

/**
 * One page of notifications, newest first (`GET /api/me/notifications`). `nextCursor` is passed back as `before` to
 * get the next (older) page; null = nothing older.
 */
export interface NotificationPage {
  notifications: BroadcastNotification[];
  nextCursor: string | null;
}

/** Admin view of a stored notification: who it was addressed to by id (and name). */
export interface AdminNotification extends BroadcastNotification {
  /** Addressed to exactly these guests (arrival reminder → the missing guests; arrival update → the admins). Empty =
   *  everyone in `audience`. */
  recipientGuestIds: string[];
  /** Names of `recipientGuestIds`, same order ("First Last"; "(removed guest)" for a guest that no longer exists). */
  recipientNames: string[];
}

/** `GET /api/admin/notifications` — every stored notification, or exactly the ones a guest can see (`guest`). */
export interface AdminNotificationPage {
  notifications: AdminNotification[];
  nextCursor: string | null;
  /** The guest filter, when `guestId` was given. */
  guest: { id: string; firstName: string; lastName: string; role: Role } | null;
}

/** A party with members who haven't got arrival details yet (`guests` = those members). */
export interface MissingArrivalParty {
  /** null = a guest without a party name (a party of one). */
  partyName: string | null;
  guests: { id: string; firstName: string; lastName: string }[];
}

/** Body of POST /api/admin/notify/arrival-reminder (title/body default to content/ui.json `arrival.reminder*`). */
export interface ArrivalReminderInput {
  title?: string;
  body?: string;
  dryRun?: boolean;
}

/** Response of POST /api/admin/notify/arrival-reminder: who it reaches (dry run) / reached. */
export interface ArrivalReminderResponse {
  dryRun: boolean;
  title: string;
  body: string;
  /** Always "/travel#arrival". */
  url: string;
  parties: MissingArrivalParty[];
  counts: { guests: number; parties: number };
  /** The inbox entry (real send only). */
  notification?: BroadcastNotification;
}

/** JSON payload delivered via Web Push to the service worker (public/sw.js). */
export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export interface ApiError {
  error: string;
  /** Optional field-level validation messages. */
  issues?: Record<string, string>;
}

// ---------------------------------------------------------------------------------------------
// Support requests (Help page; admin → Support). See docs/ARCHITECTURE.md → Support requests.

export type SupportStatus = "open" | "resolved";

export interface SupportMessage {
  id: string;
  /** message = chat message; resolution = "Resolved" with this message; reopened = the creator wrote after it was resolved. */
  kind: "message" | "resolution" | "reopened";
  body: string;
  createdAt: string;
  authorName: string;
  /** Written by an admin / manager helping (not by the creator). */
  authorStaff: boolean;
  /** Written by the person looking at it (they can edit it unless it's a resolution). */
  mine: boolean;
  /** When the author last edited it, or null. */
  editedAt: string | null;
}

export interface SupportRequest {
  id: string;
  subject: string;
  status: SupportStatus;
  createdAt: string;
  /** Last activity. */
  updatedAt: string;
  resolvedAt: string | null;
  resolution: string | null;
  resolvedByName: string | null;
  /** Who asked. */
  guest: { id: string; firstName: string; lastName: string; partyName: string | null };
  messages: SupportMessage[];
  /** Only for admins / managers (Admin → Support); never sent to guests. */
  staff?: SupportStaffView;
}

/** One entry in a request's History (Admin → Support). */
export interface SupportHistoryEntry {
  id: string;
  kind: "created" | "assigned" | "replied" | "edited" | "resolved" | "reopened";
  actorName: string;
  /** assigned: the previous assignee's name (null = unassigned); edited: the old text. */
  fromText: string | null;
  /** created / assigned: the assignee's name; edited: the new text. */
  toText: string | null;
  createdAt: string;
}

/** What admins and managers see on top of the conversation: who it's assigned to and what happened (oldest first). */
export interface SupportStaffView {
  assignee: { id: string; name: string } | null;
  history: SupportHistoryEntry[];
}

/** An admin or manager a request can be assigned to. */
export interface SupportStaffMember {
  id: string;
  name: string;
  role: "admin" | "manager";
}

/** POST /api/support. */
export interface SupportRequestInput {
  subject: string;
  message: string;
}

/** A sign-up code (Admin → Guests → Sign-up codes; guests join with it on /join). */
export interface SignupCode {
  id: string;
  code: string;
  label: string | null;
  /** What joiners get (content/invitations.json keys); empty = reception only. */
  invitations: string[];
  active: boolean;
  createdAt: string;
}

/** A sign-up code with who joined with it, by party (Admin). */
export interface SignupCodeSummary extends SignupCode {
  guestCount: number;
  parties: { name: string; members: { id: string; name: string; canLogin: boolean; joinedAt: string }[] }[];
}

// ---------------------------------------------------------------------------------------------
// Treasure hunt (/hunt; Admin → Hunt). See docs/ARCHITECTURE.md → Treasure hunt.

/** Where a player is: not started (hasn't scanned the starting code), playing, or finished (found every code). */
export type HuntStatus = "not-started" | "playing" | "finished";

/** A player's own view of the hunt (`GET /api/hunt`). */
export interface HuntView {
  /** False while the hunt is closed (staff can still play, to test the codes). */
  open: boolean;
  /** Staff playing while the hunt is still closed to guests (to test the codes). */
  preview: boolean;
  /** How many codes there are. */
  total: number;
  /** How many they've found, in order (the last one found is code `found`). */
  found: number;
  status: HuntStatus;
  /** The clue on the last code they found (it leads to the next one); null = not written yet / not started. */
  clue: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Everyone who has started, ranked like Admin → Hunt (finished fastest first, then most codes found). */
  leaderboard: HuntLeader[];
}

/** One row of the guests' leaderboard on /hunt: short name only (see leaderboardName in src/lib/hunt.ts). */
export interface HuntLeader {
  name: string;
  found: number;
  status: HuntStatus;
  /** Play time in ms, once finished. */
  durationMs: number | null;
  /** This row is the guest looking at it. */
  you: boolean;
}

/**
 * What a scan did. started / advanced / finished: it was the next code (progress moved on); already-found: a code
 * they'd found before; out-of-order: a code further along than the next one (nothing changes); closed: the hunt isn't
 * open yet; unknown: not a hunt code (or it was deleted).
 */
export type HuntScanOutcome = "started" | "advanced" | "finished" | "already-found" | "out-of-order" | "closed" | "unknown";

export interface HuntScanResult {
  outcome: HuntScanOutcome;
  view: HuntView;
}

export interface HuntStep {
  id: string;
  /** 1 = the starting code. Fixed once printed. */
  position: number;
  /** The unguessable part of the code's link: /hunt/<token>. */
  token: string;
  question: string | null;
  /** Players who have found this code. */
  foundBy: number;
}

export interface HuntPlayer {
  guestId: string;
  name: string;
  partyName: string | null;
  found: number;
  status: HuntStatus;
  startedAt: string;
  finishedAt: string | null;
}

/** Admin → Hunt (`GET /api/admin/hunt`). Players: finished first (fastest first), then by codes found. */
export interface HuntAdminView {
  open: boolean;
  signupCode: { id: string; code: string; label: string | null; active: boolean } | null;
  steps: HuntStep[];
  players: HuntPlayer[];
}
