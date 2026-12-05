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
  roomNumber: string | null;
  roommates: string | null;
  checkIn: string | null; // YYYY-MM-DD
  checkOut: string | null; // YYYY-MM-DD
  /** An extra bed has been arranged in the room. */
  extraBed: boolean;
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
 * - `{ flightNumber: null, arrivalAt: null }` clears the guest's own arrival details (flight and "own way");
 * - `{ selfArranged: true }` = "We'll get there ourselves" (clears any flight); `{ selfArranged: false }` undoes it.
 */
export type ArrivalInput =
  | { flightNumber: string | null; arrivalAt: string | null; selfArranged?: undefined }
  | { selfArranged: boolean; flightNumber?: null; arrivalAt?: null };

/**
 * Arrival status of the guest's party (guests sharing a party name, ignoring case and extra spaces). The party
 * counts as done once any member has entered flight details OR said they'll make their own way; `filledBy` is that
 * member (the guest themself when they did it; otherwise a member with a flight wins over one who's making their own
 * way). A guest without a party name is a party of one.
 */
export interface PartyArrival {
  partyName: string | null;
  filled: boolean;
  filledBy: {
    guestId: string;
    firstName: string;
    lastName: string;
    /** Their flight, or null when they're making their own way (`selfArranged`). */
    arrival: Arrival | null;
    selfArranged: boolean;
    /** When they last saved their answer (UTC ISO), if known — the "added by …, <when>" line on /travel. */
    updatedAt?: string | null;
  } | null;
}

/** GET / PUT /api/me/arrival response. */
export interface ArrivalResponse {
  arrival: Arrival | null;
  /** The guest said they'll make their own way to the venue. */
  selfArranged: boolean;
  party: PartyArrival;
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
  /** Number of people in the party (the total; = partyAdults + partyKids when the split is known). */
  partySize: number | null;
  /** Adults / kids in the party; both null = split unknown (src/lib/party-counts.ts). */
  partyAdults: number | null;
  partyKids: number | null;
  accommodation: Accommodation;
  /** The guest's own arrival details (the party may already be covered by another member — see PartyArrival). */
  arrival: Arrival | null;
  /** The guest said they'll make their own way to the venue ("We'll get there ourselves"); no flight needed. */
  arrivalSelfArranged: boolean;
  /** A child: rooms and parties show adults and kids ("2 adults, 2 kids") instead of just a number of people. */
  kid?: boolean;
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

/** Admin view of a guest (includes phone). */
export interface GuestRecord extends GuestProfile, GuestRoomNeeds {
  /** Null for a guest who won't log in (no login key; e.g. a child). */
  phone: string | null;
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
  partySize?: number | null;
  partyAdults?: number | null;
  partyKids?: number | null;
  kid?: boolean;
  floorNeed?: FloorNeed | null;
  separateBeds?: boolean;
  /** Guest ids. */
  roomsWith?: string[];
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
  "roomNumber",
  "roommates",
  "checkIn",
  "checkOut",
  "notes",
  "partyName",
  "partySize",
  "partyAdults",
  "partyKids",
  "extraBed",
  "arrivalFlight",
  "arrivalAt",
  "arrivalSelfArranged",
  "kid",
  "floorNeed",
  "separateBeds",
  "roomsWith",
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
  roomNumber?: string | null;
  roommates?: string | null;
  /** YYYY-MM-DD */
  checkIn?: string | null;
  /** YYYY-MM-DD */
  checkOut?: string | null;
  /** Accommodation notes shown to the guest. */
  notes?: string | null;
  partyName?: string | null;
  /** Number of people in the party (1–50). Alone it keeps the stored adults/kids only while they still add up to it
   *  (else they are cleared); with partyAdults/partyKids it must equal their sum. */
  partySize?: number | null;
  /** Adults in the party (0–50). With partyKids sets partySize = adults + kids (partyKids defaults to 0). */
  partyAdults?: number | null;
  /** Kids in the party (0–50). Needs partyAdults (given now or already stored). */
  partyKids?: number | null;
  extraBed?: boolean | null;
  /** Arrival flight into Chennai, e.g. "EK 544" (normalised: upper case, single spaces). Needs `arrivalAt` (given
   *  now or already stored). Setting a flight clears `arrivalSelfArranged`; null clears the flight and its time. */
  arrivalFlight?: string | null;
  /** Landing time: an ISO date-time with a zone ("2026-12-08T03:05:00+05:30", "…Z"), or a wall-clock time in the
   *  wedding time zone (IST) like "2026-12-08 03:05" / "2026-12-08T03:05". Reported back in UTC ISO. */
  arrivalAt?: string | null;
  /** "We'll get there ourselves": true clears any flight; false / null unsets it. */
  arrivalSelfArranged?: boolean | null;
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

/**
 * One room of a party (table `party_rooms`). A party (guests sharing a party name, ignoring case / extra spaces) can
 * have several rooms; with none, guests see their own room fields (`Accommodation`) as before.
 */
export interface PartyRoom {
  /** null = not assigned yet ("Room to be assigned"). */
  roomNumber: string | null;
  /** Who's in it, free text: "Ram, Priya + 2 kids", "Parents: Raghavan & Lakshmi". */
  occupants: string | null;
  /** Number of people in the room. */
  people: number | null;
  extraBed: boolean;
  /** Only when different from the party's hotel. */
  hotelName: string | null;
  /** YYYY-MM-DD, only when different from the party's dates. */
  checkIn: string | null;
  checkOut: string | null;
  notes: string | null;
  /**
   * The room-list room (`Room.label`, e.g. "7") this party room is in; null = not assigned yet. When set, guests see
   * that room's hotel number, floor and extra beds instead of `roomNumber` / `extraBed` / `hotelName`.
   */
  room: string | null;
}

/** The fields of a room, in the order of the procedure / admin editor. */
export const PARTY_ROOM_FIELDS = ["roomNumber", "occupants", "people", "extraBed", "hotelName", "checkIn", "checkOut", "notes", "room"] as const;
export type PartyRoomField = (typeof PARTY_ROOM_FIELDS)[number];

/** One room in POST /api/admin/parties/rooms: omitted fields are empty (`extraBed` false) — the list is replaced. */
export type PartyRoomInput = { [K in PartyRoomField]?: PartyRoom[K] | null };

/** One party in POST /api/admin/parties/rooms: `rooms` is the party's complete new list (`[]` removes every room). */
export interface PartyRoomsInput {
  /** An existing party's name (any capitalisation / spacing). */
  partyName: string;
  rooms: PartyRoomInput[];
}

/** What happens to one room position (room 1, room 2, …) of a party. */
export interface PartyRoomChange {
  /** 0-based position in the party's list. */
  index: number;
  action: "add" | "update" | "remove" | "unchanged";
  from: PartyRoom | null;
  to: PartyRoom | null;
  /** Fields that change (update only). */
  changes?: Partial<Record<PartyRoomField, { from: unknown; to: unknown }>>;
}

export interface PartyRoomsResult {
  /** Position in the request's `parties` array. */
  index: number;
  action: "update" | "unchanged" | "error";
  /** The party as found: its spelling (most common among members), key and members on the guest list. */
  party: { name: string; key: string; members: { id: string; firstName: string; lastName: string }[] } | null;
  rooms: PartyRoomChange[];
  /** Problems by field ("partyName", "rooms.1.people", "_" = the row). */
  errors?: Record<string, string>;
  /**
   * Informational notes, never an error: "rooms.<i>.roomNumber" when that room number is also used by another party
   * at the same hotel (both parties will be shown as sharing the room).
   */
  warnings?: Record<string, string>;
}

export interface PartyRoomsResponse {
  dryRun: boolean;
  results: PartyRoomsResult[];
  summary: { updated: number; unchanged: number; errors: number; roomsAdded: number; roomsUpdated: number; roomsRemoved: number };
  /** Set when nothing was saved because a party has errors (HTTP 400). */
  error?: string;
}

/**
 * Another party's room entry in the same room as one of this party's rooms: same room number (ignoring case and
 * spaces) at the same hotel. Guests are shown only `occupants` + `partyName` of these.
 */
export interface RoomShare {
  partyKey: string;
  /** The other party's name as spelled by most of its members. */
  partyName: string;
  /** Position of the entry in the other party's room list. */
  roomIndex: number;
  occupants: string | null;
  people: number | null;
}

/** One party's entry in a Room list line, with what its guests need and what the assigned room doesn't meet. */
export interface RoomListEntryParty extends RoomShare {
  extraBed: boolean;
  /** Its guests' needs, one line each ("Sahana Naresh: first floor (one flight up), separate beds"). */
  needs?: string[];
  /** Needs the assigned room-list room doesn't meet ("On floor 2 — Sahana Naresh needs the first floor"). */
  unmet?: string[];
  /** Kids among its people. */
  kids?: number;
}

/** One line of the admin "Room list": a room (number + hotel) with every party's entry in it. */
export interface RoomListEntry {
  /** The room-list room (label) when the entries are assigned to one. */
  room?: string | null;
  /** null = not assigned yet (each such entry is a line of its own). */
  roomNumber: string | null;
  /** The room's hotel (the entry's own, else its party's); null = the wedding resort. */
  hotelName: string | null;
  entries: RoomListEntryParty[];
  /** The room-list room's floor and beds (when assigned to one), for checking the guests' needs. */
  floor?: number | null;
  bedType?: BedType | null;
  /** People across the entries (entries without a count add nothing). */
  people: number;
  /** Of those, kids (party members ticked as kids whose room it is). */
  kids?: number;
  /** The room-list room's maximum occupancy (when assigned to one). */
  maxAdults?: number | null;
  maxKids?: number | null;
  /** "3 adults, 1 kid — room holds 2 adults + 2 kids" when the entries are more than the room holds. */
  overCapacity?: string;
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
  extraBeds: number;
  /** Maximum occupancy: adults, and kids on top (a kid can also take an adult's place). Default 2 + 2. */
  maxAdults: number;
  maxKids: number;
  /** The hotel's room number; null until the hotel assigns it. */
  roomNumber: string | null;
  notes: string | null;
}

export const ROOM_FIELDS = ["hotelName", "floor", "bedType", "extraBeds", "maxAdults", "maxKids", "roomNumber", "notes"] as const;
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
  /** Informational: e.g. removing a room that party rooms are assigned to (they become unassigned). */
  warnings?: Record<string, string>;
}

export interface RoomsResponse {
  dryRun: boolean;
  results: RoomChange[];
  summary: { added: number; updated: number; unchanged: number; removed: number; errors: number };
  /** Set when nothing was saved because a room has errors (HTTP 400). */
  error?: string;
}

/** A room-list room with the party rooms assigned to it (admin Rooms tab). */
export interface RoomWithParties extends Room {
  entries: RoomListEntryParty[];
  /** People across the entries. */
  people: number;
  /** "3 adults, 1 kid — room holds 2 adults + 2 kids" when the entries are more than the room holds. */
  overCapacity?: string;
}

/** Cross-party room links: per party key, per room (same order as the party's rooms), the other parties' entries. */
export type RoomShares = Record<string, RoomShare[][]>;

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
   *  resolution or reopening on a support request (addressed to its creator + everyone who acted on it). */
  kind: "broadcast" | "reminder" | "event-update" | "arrival-reminder" | "arrival-update" | "support-request" | "support-update";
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

/** A party that hasn't added arrival details (no member has a flight or is making their own way). */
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
  /** Written by the person looking at it. */
  mine: boolean;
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
}

/** POST /api/support. */
export interface SupportRequestInput {
  subject: string;
  message: string;
}
