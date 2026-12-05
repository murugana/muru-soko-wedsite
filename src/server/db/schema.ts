/**
 * Drizzle schema. After changing it run `npm run db:generate` to create a SQL migration in drizzle/.
 * NOTE: no "server-only" import here — this module is also used by tsx scripts (migrate/seed).
 */
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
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
);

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
    roomNumber: text("room_number"),
    roommates: text("roommates"),
    checkIn: date("check_in", { mode: "string" }),
    checkOut: date("check_out", { mode: "string" }),
    accommodationNotes: text("accommodation_notes"),
    /** Party (household) name, e.g. "The Sharma family". Guests with the same party name (ignoring case) share
     *  arrival details: once any member fills them in, the whole party counts as done. */
    partyName: text("party_name"),
    /** Number of people in the party (the total; = partyAdults + partyKids whenever the split is known). */
    partySize: integer("party_size"),
    /** Adults / kids in the party (drizzle/0010). Both null = split unknown (older guests keep just partySize). The
     *  upsert procedure keeps partySize = adults + kids (resolvePartyCounts in src/lib/party-counts.ts). */
    partyAdults: smallint("party_adults"),
    partyKids: smallint("party_kids"),
    extraBed: boolean("extra_bed").notNull().default(false),
    /** Arrival at Chennai (MAA), entered by the guest on /travel. */
    arrivalFlight: text("arrival_flight"),
    arrivalAt: ts("arrival_at"),
    arrivalUpdatedAt: ts("arrival_updated_at"),
    /** The guest said they'll make their own way to the venue (no flight details needed). The app keeps it exclusive
     *  with a flight (setting one clears the other); no DB constraint, so code still running without this column can
     *  save flights — readers treat a flight as winning if both are ever set. */
    arrivalSelfArranged: boolean("arrival_self_arranged").notNull().default(false),
    /** A child: rooms and parties show "2 adults, 2 kids" instead of "4 people" (src/lib/party-rooms.ts roomPeople). */
    kid: boolean("is_kid").notNull().default(false),
    /** Room needs (drizzle/0018, admin only): "ground" / "first" floor, separate beds, and the other guests (ids,
     *  drizzle/0019) they share a room with. Rooms have the matching capabilities (rooms.floor / bed_type / max_*). */
    floorNeed: text("floor_need"),
    separateBeds: boolean("separate_beds").notNull().default(false),
    roomsWith: uuid("rooms_with").array().notNull().default(sql`'{}'::uuid[]`),
    tokenVersion: integer("token_version").notNull().default(1),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastLoginAt: ts("last_login_at"),
    /** When the guest's notification backlog (their inbox so far) was pushed to their first device (drizzle/0017).
     *  Null = never: the first time they turn on notifications, what they missed is sent to that device, once. */
    pushBacklogSentAt: ts("push_backlog_sent_at"),
  },
  (t) => [
    uniqueIndex("guests_login_key").on(t.lastNameNormalized, t.phoneLast4),
    // Login looks guests up by phone ending alone and matches last-name parts in code (drizzle/0011).
    index("guests_phone_last4_idx").on(t.phoneLast4),
    check("guests_party_adults_check", sql`${t.partyAdults} >= 0`),
    check("guests_party_kids_check", sql`${t.partyKids} >= 0`),
  ],
);

/**
 * Rooms of a party (household): a party can have several rooms (e.g. the son's family in one, the parents in another).
 * Rooms belong to the party, not to a guest: `party_key` is the party name ignoring case and extra spaces (`partyKey()`
 * in src/lib/arrival.ts), the same key that groups guests into parties. A party without rows here falls back to its
 * members' own room fields (guests.room_number, roommates, extra_bed). Written only by the party rooms procedure
 * (POST /api/admin/parties/rooms), which replaces a party's whole list. `sort` = order shown (0-based).
/**
 * The room list: every room the couple has booked (e.g. rooms 1–40 at the wedding resort), with what the hotel tells
 * us about it. `label` is the couple's own number for the room (1–40), not the hotel's room number (`roomNumber`,
 * null until the hotel assigns it). Party rooms point at a room by label (party_rooms.room_label).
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
    extraBeds: smallint("extra_beds").notNull().default(0),
    /** Maximum occupancy (drizzle/0019): adults, plus kids on top (a kid can take an adult's place). */
    maxAdults: smallint("max_adults").notNull().default(2),
    maxKids: smallint("max_kids").notNull().default(2),
    /** The hotel's room number, once the hotel assigns it. */
    roomNumber: text("room_number"),
    notes: text("notes"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("rooms_label_key").on(t.label)],
);
export type RoomRow = typeof rooms.$inferSelect;

/**
 * Hand-written migration: drizzle/0009_party_rooms.sql (data_versions trigger included).
 */
export const partyRooms = pgTable(
  "party_rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partyKey: text("party_key").notNull(),
    sort: integer("sort").notNull().default(0),
    /** null = not assigned yet ("Room to be assigned"). */
    roomNumber: text("room_number"),
    /** Who's in it, free text: "Ram, Priya + 2 kids". */
    occupants: text("occupants"),
    /** Number of people in the room. */
    people: integer("people"),
    extraBed: boolean("extra_bed").notNull().default(false),
    /** Only when different from the party's hotel (free text, display only). */
    hotelName: text("hotel_name"),
    checkIn: date("check_in", { mode: "string" }),
    checkOut: date("check_out", { mode: "string" }),
    notes: text("notes"),
    /** The room-list room this party room is in (rooms.label); null = not assigned yet. */
    roomLabel: text("room_label").references(() => rooms.label, { onDelete: "set null", onUpdate: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("party_rooms_party_key_idx").on(t.partyKey, t.sort)],
);
export type PartyRoomRow = typeof partyRooms.$inferSelect;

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
);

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
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    url: text("url"),
    kind: text("kind", { enum: ["broadcast", "reminder", "event-update", "arrival-reminder", "arrival-update", "support-request", "support-update"] }).notNull(),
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
);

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
);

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
);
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
  },
  (t) => [index("support_requests_status_updated_idx").on(t.status, t.updatedAt), index("support_requests_guest_idx").on(t.guestId)],
);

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
  },
  (t) => [index("support_messages_request_idx").on(t.requestId, t.createdAt)],
);
export type SupportRequestRow = typeof supportRequests.$inferSelect;
export type SupportMessageRow = typeof supportMessages.$inferSelect;

/** Small key/value table for one-off flags (e.g. whether seed events were ever loaded). */
export const appMeta = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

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
});
export type DataVersionRow = typeof dataVersions.$inferSelect;
