/**
 * Drizzle schema. After changing it run `npm run db:generate` to create a SQL migration in drizzle/.
 * NOTE: no "server-only" import here — this module is also used by tsx scripts (migrate/seed).
 */
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  type AnyPgColumn,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * Hotels guests stay at. Guests link to a hotel by its name (guests.hotel_name → hotels.name), so renaming a hotel
 * updates its guests automatically, and a guest saved with an unknown hotel name creates a bare hotel row
 * (trigger in drizzle/0003_*.sql; names match case-insensitively).
 */
export const hotels = pgTable(
  "hotels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    address: text("address"),
    /** Google Maps link shown to guests. */
    mapUrl: text("map_url"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    phone: text("phone"),
    /** Off-site hotels: getting to the wedding venue by car, shown to guests ("3 km away, about 7–10 minutes"). */
    venueTravel: text("venue_travel"),
    /** Off-site hotels: Google Maps directions from the hotel to the wedding venue. */
    venueDirectionsUrl: text("venue_directions_url"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("hotels_name_key").on(t.name), uniqueIndex("hotels_name_lower_key").on(sql`lower(${t.name})`)],
).enableRLS();

export const guests = pgTable(
  "guests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    lastNameNormalized: text("last_name_normalized").notNull(),
    /** Null for a guest who won't log in (e.g. a child): no login key, still in their party and rooms. */
    phone: text("phone"),
    phoneLast4: text("phone_last4"),
    role: text("role", { enum: ["guest", "manager", "admin"] }).notNull().default("guest"),
    /** Invitation keys (content/invitations.json); the column keeps its old name `tags`. Empty = reception only. */
    invitations: text("tags").array().notNull().default([]),
    hotelName: text("hotel_name").references(() => hotels.name, { onDelete: "set null", onUpdate: "cascade" }),
    stayingOnProperty: boolean("staying_on_property").notNull().default(false),
    /** The room-list room the guest sleeps in (rooms.label; drizzle/0020). Null = not roomed yet. Room number, hotel,
     *  floor, extra beds and "sharing with" all come from the room and the other guests in it. A deferred trigger
     *  refuses a room with more guests than its maximum occupancy (rooms.max_adults / max_kids). */
    roomLabel: text("room_label").references((): AnyPgColumn => rooms.label, { onDelete: "set null", onUpdate: "cascade" }),
    checkIn: date("check_in", { mode: "string" }),
    checkOut: date("check_out", { mode: "string" }),
    accommodationNotes: text("accommodation_notes"),
    /** Party (household) name, e.g. "The Sharma family". Guests with the same party name (ignoring case and extra
     *  spaces, SQL `party_key()`) are one party. */
    partyName: text("party_name"),
    /** Adults / kids the party said they are (party size = adults + kids). The same for every member: a trigger
     *  (drizzle/0020 `sync_party_counts`) copies a change to the whole party, and a new member takes the party's. */
    partyAdults: smallint("party_adults"),
    partyKids: smallint("party_kids"),
    /** Arrival at Chennai (MAA), entered by the guest on /travel. */
    arrivalFlight: text("arrival_flight"),
    arrivalAt: ts("arrival_at"),
    arrivalUpdatedAt: ts("arrival_updated_at"),
    /** The guest said they'll make their own way to the venue (no flight details needed). The app keeps it exclusive
     *  with a flight (setting one clears the other); no DB constraint, so code still running without this column can
     *  save flights — readers treat a flight as winning if both are ever set. */
    arrivalSelfArranged: boolean("arrival_self_arranged").notNull().default(false),
    /** Whose answer the arrival fields hold (drizzle/0020): the guest's own id when they (or an admin for them)
     *  answered; another member's id when it was copied from them. A trigger (`sync_party_arrival`) keeps every party
     *  member without an answer of their own on the party's answer (a flight wins over "own way"; latest first). */
    arrivalBy: uuid("arrival_by").references((): AnyPgColumn => guests.id, { onDelete: "set null" }),
    /** A child: rooms and parties show "2 adults, 2 kids" instead of "4 people" (src/lib/party-rooms.ts roomPeople). */
    kid: boolean("is_kid").notNull().default(false),
    /** Room needs (drizzle/0018, admin only): "ground" / "first" floor, separate beds, and the other guests (ids,
     *  drizzle/0019) they share a room with. Rooms have the matching capabilities (rooms.floor / bed_type). */
    floorNeed: text("floor_need"),
    separateBeds: boolean("separate_beds").notNull().default(false),
    roomsWith: uuid("rooms_with").array().notNull().default(sql`'{}'::uuid[]`),
    /** Profile answers (drizzle/0023), given on /party by the guest or anyone in their party, or by an admin.
     *  `needsTransport`: "we need transport" yes / no; null = not answered. */
    needsTransport: boolean("needs_transport"),
    /** The events (ids) the guest is coming to, out of the ones they are invited to; null = not answered. Ids of
     *  deleted or no-longer-visible events are ignored when read. */
    attendingEventIds: uuid("attending_event_ids").array(),
    /** The guest told us they are not staying at a hotel (exclusive with hotelName / stayingOnProperty). */
    noHotel: boolean("no_hotel").notNull().default(false),
    tokenVersion: integer("token_version").notNull().default(1),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastLoginAt: ts("last_login_at"),
    /** When the guest's notification backlog (their inbox so far) was pushed to their first device (drizzle/0017).
     *  Null = never: the first time they turn on notifications, what they missed is sent to that device, once. */
    pushBacklogSentAt: ts("push_backlog_sent_at"),
    /** The sign-up code the guest joined with (drizzle/0024): set on /join, and on members a joined guest adds from
     *  /party. Null = added by an admin. */
    signupCodeId: uuid("signup_code_id").references((): AnyPgColumn => signupCodes.id, { onDelete: "set null" }),
    /** Joined on /join and hasn't finished (or skipped) the welcome questions yet: the home page sends them to /welcome. */
    welcomePending: boolean("welcome_pending").notNull().default(false),
  },
  (t) => [
    uniqueIndex("guests_login_key").on(t.lastNameNormalized, t.phoneLast4),
    // Login looks guests up by phone ending alone and matches last-name parts in code (drizzle/0011).
    index("guests_phone_last4_idx").on(t.phoneLast4),
    index("guests_room_label_idx").on(t.roomLabel),
    check("guests_party_adults_check", sql`${t.partyAdults} >= 0`),
    check("guests_party_kids_check", sql`${t.partyKids} >= 0`),
  ],
).enableRLS();

/**
 * The room list: every room the couple has booked (e.g. rooms 1–40 at the wedding resort), with what the hotel tells
 * us about it. `label` is the couple's own number for the room (1–40), not the hotel's room number (`roomNumber`,
 * null until the hotel assigns it). Guests are placed in a room by label (guests.room_label).
 * Hand-written migration: drizzle/0013_rooms.sql (data_versions trigger included).
 */
export const rooms = pgTable(
  "rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The couple's number for the room: "1" … "40" (unique, any text up to 20 characters). */
    label: text("label").notNull(),
    /** null = the wedding resort (content/site.json venue); otherwise another hotel's name (free text). */
    hotelName: text("hotel_name"),
    /** 0 = ground floor, 1 = first floor, …; null = not known. */
    floor: smallint("floor"),
    /** "king" (one king bed) or "twin" (two single beds); null = not known. */
    bedType: text("bed_type", { enum: ["king", "twin"] }),
    /** Whether the room needs an extra bed (drizzle/0021): null = automatic (a 3rd adult or any kid — see
     *  src/lib/room-needs.ts extraBedAuto); true / false = the admin's choice (e.g. a baby who doesn't need a bed). */
    extraBedNeeded: boolean("extra_bed_needed"),
    /** Adults the room's beds sleep (drizzle/0019; default 2). The extra bed sleeps 1 more adult or 2 kids. */
    maxAdults: smallint("max_adults").notNull().default(2),
    /** The hotel's room number, once the hotel assigns it. */
    roomNumber: text("room_number"),
    notes: text("notes"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("rooms_label_key").on(t.label)],
).enableRLS();
export type RoomRow = typeof rooms.$inferSelect;

export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    category: text("category", { enum: ["wedding", "social", "games", "logistics"] }).notNull(),
    venueName: text("venue_name").notNull(),
    venueAddress: text("venue_address"),
    mapUrl: text("map_url"),
    onProperty: boolean("on_property").notNull().default(true),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at"),
    dressCode: text("dress_code"),
    /** Invitation keys whose holders see the event (≥1; `all` holders see every event). drizzle/0008 filled the
     *  empty audiences of the old "everyone" model. */
    audience: text("audience").array().notNull().default([]),
    reminderMinutesBefore: integer("reminder_minutes_before"),
    reminderSentAt: ts("reminder_sent_at"),
    published: boolean("published").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("events_slug_key").on(t.slug), index("events_starts_at_idx").on(t.startsAt)],
).enableRLS();

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    guestId: uuid("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    userAgent: text("user_agent"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("push_subscriptions_endpoint_key").on(t.endpoint),
    index("push_subscriptions_guest_idx").on(t.guestId),
  ],
).enableRLS();

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    url: text("url"),
    kind: text("kind", { enum: ["broadcast", "reminder", "event-update", "arrival-reminder", "arrival-update", "arrival-member", "guest-change", "guest-signup", "party-update", "support-request", "support-update", "transport-request", "hunt-finished"] }).notNull(),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
    /** Who it is for. Admin broadcasts: the chosen invitation keys, exact match (`none` = guests with no invitation).
     *  Event updates / reminders: the event's audience (whoever can see the event). Empty = everyone (old rows). */
    audience: text("audience").array().notNull().default([]),
    /** Addressed to exactly these guests (e.g. the arrival reminder). Empty = everyone in `audience`. The guest inbox
     *  shows a notification only if the audience matches AND (this is empty OR it contains the guest). */
    recipientGuestIds: uuid("recipient_guest_ids").array().notNull().default([]),
    sentAt: ts("sent_at").notNull().defaultNow(),
    recipients: integer("recipients").notNull().default(0),
  },
  (t) => [index("notifications_sent_at_idx").on(t.sentAt)],
).enableRLS();

export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ip: text("ip").notNull(),
    lastNameNormalized: text("last_name_normalized").notNull(),
    success: boolean("success").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("login_attempts_ip_created_idx").on(t.ip, t.createdAt)],
).enableRLS();

/**
 * Admin API tokens for programmatic callers (scripts, Claude via HTTP): `Authorization: Bearer <token>` on admin API
 * routes. Only the SHA-256 of the secret is stored; `prefix` (first characters) is kept to recognise a token in the
 * list. A token acts as its admin and works only while that guest still exists and is an admin, and until revoked.
 * Never cached (every request looks the hash up), so it needs no data_versions trigger.
 */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    guestId: uuid("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    prefix: text("prefix").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastUsedAt: ts("last_used_at"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [uniqueIndex("api_tokens_token_hash_key").on(t.tokenHash), index("api_tokens_guest_idx").on(t.guestId)],
).enableRLS();
export type ApiTokenRow = typeof apiTokens.$inferSelect;

/**
 * Support requests ("Help" page): a guest asks for help; admins and managers reply and resolve it. The thread is
 * `support_messages`. Read fresh (not cached). See docs/ARCHITECTURE.md → Support requests.
 */
export const supportRequests = pgTable(
  "support_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Who asked (the request's creator). */
    guestId: uuid("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    status: text("status", { enum: ["open", "resolved"] }).notNull().default("open"),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** Last activity (new message, resolution, reopening): the queue's sort order. */
    updatedAt: ts("updated_at").notNull().defaultNow(),
    resolvedAt: ts("resolved_at"),
    resolvedById: uuid("resolved_by_id").references(() => guests.id, { onDelete: "set null" }),
    /** The resolution message (also in the thread as a `resolution` message). */
    resolution: text("resolution"),
    /** The admin / manager looking after it (set when it's opened; anyone can change it). Null = unassigned. */
    assigneeId: uuid("assignee_id").references(() => guests.id, { onDelete: "set null" }),
  },
  (t) => [index("support_requests_status_updated_idx").on(t.status, t.updatedAt), index("support_requests_guest_idx").on(t.guestId)],
).enableRLS();

export const supportMessages = pgTable(
  "support_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => supportRequests.id, { onDelete: "cascade" }),
    /** Null once the author's guest record is deleted; `author_name` keeps the name. */
    authorId: uuid("author_id").references(() => guests.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    /** Whether the author answered as an admin / manager (the creator's own messages are never staff). */
    authorStaff: boolean("author_staff").notNull().default(false),
    /** message = a chat message; resolution = resolved with this message; reopened = the creator wrote again after it was resolved. */
    kind: text("kind", { enum: ["message", "resolution", "reopened"] }).notNull().default("message"),
    body: text("body").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** When the author last edited it (null = never). A resolution message is never edited. */
    editedAt: ts("edited_at"),
  },
  (t) => [index("support_messages_request_idx").on(t.requestId, t.createdAt)],
).enableRLS();
/**
 * What happened to a request, for its History (admins / managers only): opened, assigned, replied, edited, resolved,
 * reopened. Names are copied at write time so they survive the people's removal. `fromText` / `toText`: the old and
 * new assignee names (assigned), the old and new text (edited) (created entries from before Dec 2026 may name a first assignee).
 */
export const supportHistory = pgTable(
  "support_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => supportRequests.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => guests.id, { onDelete: "set null" }),
    actorName: text("actor_name").notNull(),
    kind: text("kind", { enum: ["created", "assigned", "replied", "edited", "resolved", "reopened"] }).notNull(),
    fromText: text("from_text"),
    toText: text("to_text"),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** Write order: keeps entries made in the same instant (e.g. a reply and the helper taking it) in order. */
    seq: bigserial("seq", { mode: "number" }).notNull(),
  },
  (t) => [index("support_history_request_idx").on(t.requestId, t.createdAt)],
).enableRLS();
export type SupportRequestRow = typeof supportRequests.$inferSelect;
export type SupportHistoryRow = typeof supportHistory.$inferSelect;
export type SupportMessageRow = typeof supportMessages.$inferSelect;

/** Small key/value table for one-off flags (e.g. whether seed events were ever loaded). */
export const appMeta = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}).enableRLS();

export type GuestRow = typeof guests.$inferSelect;
export type HotelRow = typeof hotels.$inferSelect;
export type EventRow = typeof events.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

/**
 * Last-change stamp per data table, maintained by Postgres triggers (see drizzle/0002_*.sql) on every
 * INSERT/UPDATE/DELETE/TRUNCATE — including edits made outside the app (e.g. the Supabase dashboard).
 * The data cache (src/server/cache.ts) compares these stamps with the ones a cache entry was built from.
 */
export const dataVersions = pgTable("data_versions", {
  key: text("key").primaryKey(),
  /** Strictly increasing on every change to the table — the value caches compare. */
  version: bigint("version", { mode: "number" }).notNull().default(1),
  /** Wall-clock time of the last change (for humans / debugging). */
  updatedAt: ts("updated_at").notNull().defaultNow(),
}).enableRLS();
export type DataVersionRow = typeof dataVersions.$inferSelect;

/**
 * Sign-up codes (drizzle/0024): an admin makes a code and shares the /join link; anyone with it can add themselves
 * (and a new party) to the guest list — no approval. `invitations` are what joiners get (empty = reception only).
 * An inactive code stops working; guests who joined with it keep it (guests.signup_code_id).
 */
export const signupCodes = pgTable("signup_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Upper case letters and digits; matched ignoring case. */
  code: text("code").notNull().unique(),
  label: text("label"),
  invitations: text("invitations").array().notNull().default([]),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
  createdBy: uuid("created_by").references((): AnyPgColumn => guests.id, { onDelete: "set null" }),
}).enableRLS();

export type SignupCodeRow = typeof signupCodes.$inferSelect;

/**
 * Treasure hunt (drizzle/0027). One hunt: printed QR codes in a fixed order, each opening /hunt/<token>.
 * `position` is 1-based and never changes once printed; `token` is the unguessable part of the QR link.
 * `question` is the clue shown after finding this code (it leads to the next one); null = not written yet.
 */
export const huntSteps = pgTable("hunt_steps", {
  id: uuid("id").primaryKey().defaultRandom(),
  position: integer("position").notNull().unique(),
  token: text("token").notNull().unique(),
  question: text("question"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}).enableRLS();
export type HuntStepRow = typeof huntSteps.$inferSelect;

/**
 * Each player's place in the hunt: `found` = how many codes they've found, in order (code `found` was the last;
 * code `found + 1` is the one they're looking for). A row exists once they've scanned the starting code.
 */
export const huntProgress = pgTable("hunt_progress", {
  guestId: uuid("guest_id")
    .primaryKey()
    .references(() => guests.id, { onDelete: "cascade" }),
  found: integer("found").notNull().default(0),
  startedAt: ts("started_at").notNull().defaultNow(),
  /** When they found the last code (reset if codes are added after that). */
  finishedAt: ts("finished_at"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}).enableRLS();
export type HuntProgressRow = typeof huntProgress.$inferSelect;

/** Hunt settings: a single row (id = 1). Closed until an admin opens it; admins can always play (to test). */
export const huntSettings = pgTable("hunt_settings", {
  id: integer("id").primaryKey().default(1),
  open: boolean("open").notNull().default(false),
  /** Sign-up code offered to people who scan a code but aren't on the guest list. */
  signupCodeId: uuid("signup_code_id").references(() => signupCodes.id, { onDelete: "set null" }),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}).enableRLS();
export type HuntSettingsRow = typeof huntSettings.$inferSelect;
