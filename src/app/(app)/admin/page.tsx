import type { Metadata } from "next";
import fs from "node:fs/promises";
import path from "node:path";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { EventManager } from "@/components/admin/EventManager";
import { ApiTokens } from "@/components/admin/ApiTokens";
import { GuestDirectory } from "@/components/admin/GuestDirectory";
import { GuestManager } from "@/components/admin/GuestAdmin";
import { GuestTable } from "@/components/admin/GuestTable";
import { HotelManager } from "@/components/admin/HotelAdmin";
import { NotificationBrowser } from "@/components/admin/NotificationBrowser";
import { NotifyForm } from "@/components/admin/NotifyForm";
import { RoomsAdmin, type RoomsTabParty } from "@/components/admin/RoomsAdmin";
import { ReadOnlyProvider } from "@/components/admin/ReadOnly";
import { TestTools } from "@/components/admin/TestTools";
import { ViewAsGuest, type ViewAsOption } from "@/components/admin/ViewAsGuest";
import { PageHeader } from "@/components/SiteChrome";
import { buildInvitationOptions } from "@/lib/admin-forms";
import { getInvitations, getSite, getUi } from "@/lib/content";
import { buildDirectory } from "@/lib/guest-directory";
import { partyInfoFrom } from "@/lib/party-rooms";
import { roomsWithParties } from "@/lib/rooms";
import { requireStaff } from "@/lib/session";
import { countAllDevices, countDevices, reminderSchedule } from "@/server/admin-tools";
import { listApiTokens } from "@/server/api-tokens";
import { listPartyRooms, listRoomLinks } from "@/server/party-rooms";
import { listRooms } from "@/server/rooms";
import { getViewer, listAdminNotificationPage, listAllEvents, listGuests, listHotels, listNotificationPage } from "@/server/services";

export const metadata: Metadata = { title: "Admin" };

/** The documented sample sheet for "Add guests (table)" (header row + sample rows, TAB-separated). */
async function sampleRows(): Promise<string> {
  try {
    return (await fs.readFile(path.join(process.cwd(), "content/seed/guests.sample.tsv"), "utf8")).trim();
  } catch {
    return "";
  }
}

/** One admin section's data, or `fallback` (logged with the section name and stack) if loading it fails. */
async function section<T>(name: string, load: Promise<T>, fallback: T): Promise<T> {
  try {
    return await load;
  } catch (err) {
    console.error(`[admin] loading "${name}" failed:`, (err as Error)?.stack ?? err);
    return fallback;
  }
}

/** A section's derived data, or `fallback` (logged) if computing it throws. */
function computed<T>(name: string, run: () => T, fallback: T): T {
  try {
    return run();
  } catch (err) {
    console.error(`[admin] computing "${name}" failed:`, (err as Error)?.stack ?? err);
    return fallback;
  }
}

export default async function AdminPage() {
  // Admins and viewers (read-only: no forms or edit buttons; the API refuses their changes too).
  const admin = await requireStaff();
  const readOnly = admin.role !== "admin";
  const [site, ui, invitations] = await Promise.all([getSite(), getUi(), getInvitations()]);
  // Each database-backed section loads on its own: if one fails, the rest of the page still renders (that section
  // shows empty) and the failure is logged with its name and stack, instead of the whole page erroring.
  const [events, guests, hotels, allNotifications, myNotifications, example, myDevices, totalDevices, tokens, partyRooms, roomLinks, roomList] = await Promise.all([
    section("events", listAllEvents(), []),
    section("guests", listGuests(), []),
    section("hotels", listHotels(), []),
    section("allNotifications", listAdminNotificationPage({}), { notifications: [], nextCursor: null, guest: null }),
    section("myNotifications", listNotificationPage(admin), { notifications: [], nextCursor: null }),
    sampleRows(),
    section("myDevices", countDevices(admin.id), 0),
    section("totalDevices", countAllDevices(), 0),
    readOnly ? Promise.resolve([]) : section("apiTokens", listApiTokens(), []),
    section("partyRooms", listPartyRooms(), {}),
    section("roomLinks", listRoomLinks(), { list: [], shares: {} }),
    section("rooms", listRooms(), []),
  ]);

  // Rooms tab: each room-list room with its party rooms; every party (for assigning), from the cached guest list.
  const rooms = computed("rooms", () => roomsWithParties(roomList, roomLinks.list), []);
  const roomParties: RoomsTabParty[] = computed(
    "roomParties",
    () =>
      Object.entries(partyInfoFrom(guests.map((g) => ({ partyName: g.partyName, hotelName: g.accommodation.hotelName }))))
        .map(([key, info]) => ({
          key,
          name: info.name,
          rooms: partyRooms[key] ?? [],
          members: guests.filter((g) => (g.partyName ?? "").trim().replace(/\s+/g, " ").toLowerCase() === key).map((g) => `${g.firstName} ${g.lastName}`),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [],
  );

  // Directory tab: every guest with their room, extra bed, floor and hotel (from the same cached data).
  const directory = computed("directory", () => buildDirectory({
    guests,
    partyRooms,
    shares: roomLinks.shares,
    rooms: roomList,
    resortNames: [site.venue.name, site.venue.shortName],
    resortLabel: site.venue.shortName,
  }), []);

  // Test → "View as guest": every other guest, and who the admin is viewing as right now.
  const { viewingAs } = await getViewer();
  const toOption = (g: { id: string; firstName: string; lastName: string; partyName: string | null }): ViewAsOption => ({
    id: g.id,
    name: `${g.firstName} ${g.lastName}`.trim(),
    partyName: g.partyName,
  });
  const viewAsOptions = guests
    .filter((g) => g.id !== admin.id)
    .map(toOption)
    .sort((a, b) => a.name.localeCompare(b.name));

  // The invitation list + guest counts for the Invitations / Send to pickers; from the cached guest list, no extra query.
  const invitationOptions = buildInvitationOptions(guests, invitations);

  // Guest picker for "All notifications" → filter by guest (from the cached guest list).
  const pickerGuests = guests
    .map((g) => ({ id: g.id, firstName: g.firstName, lastName: g.lastName, partyName: g.partyName, role: g.role }))
    .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));

  return (
    <>
      <PageHeader title="Admin" eyebrow={site.couple.displayNames} />
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <ReadOnlyProvider readOnly={readOnly}>
        {readOnly ? (
          <p className="mb-4 text-center text-sm text-ink-soft" data-testid="admin-read-only">
            You can see everything here, but not change it.
          </p>
        ) : null}
        <AdminTabs
          tabs={[
            { id: "events", label: "Events", content: <EventManager events={events} timeZone={site.timezone} invitationOptions={invitationOptions} /> },
            {
              id: "notify",
              label: "Notify",
              content: (
                <div className="grid gap-8">
                  {readOnly ? null : (
                  <section className="card p-5 sm:p-8" aria-labelledby="notify-title">
                    <h2 id="notify-title" className="mb-5 text-2xl">
                      Send a notification
                    </h2>
                    <NotifyForm invitationOptions={invitationOptions} />
                  </section>
                  )}
                  <section aria-labelledby="history-title">
                    <h2 id="history-title" className="mb-4 text-2xl">
                      Notifications
                    </h2>
                    <NotificationBrowser
                      initialAll={allNotifications}
                      initialMine={myNotifications}
                      guests={pickerGuests}
                      timeZone={site.timezone}
                      invitations={invitations}
                    />
                  </section>
                </div>
              ),
            },
            // Guest details (phones, logins, invitations, edits) are for admins only — never viewers.
            ...(readOnly
              ? []
              : [
            {
              id: "guests",
              label: "Guests",
              content: (
                <div className="grid gap-10">
                  <GuestManager
                    guests={guests}
                    invitations={invitations}
                    hotelNames={hotels.map((h) => h.name)}
                    timeZone={site.timezone}
                    reminderDefaults={readOnly ? undefined : { title: ui.arrival.reminderTitle, body: ui.arrival.reminderBody }}
                    partyRooms={partyRooms}
                    roomLinks={roomLinks}
                  />
                  {readOnly ? null : (
                  <section className="card min-w-0 p-5 sm:p-8" aria-labelledby="bulk-title">
                    <h2 id="bulk-title" className="mb-5 text-2xl">
                      Add guests (table)
                    </h2>
                    <GuestTable guests={guests} invitations={invitations} hotelNames={hotels.map((h) => h.name)} timeZone={site.timezone} example={example} />
                  </section>
                  )}
                </div>
              ),
            },
                ]),
            { id: "directory", label: "Directory", content: <GuestDirectory rows={directory} /> },
            { id: "rooms", label: "Rooms", content: <RoomsAdmin rooms={rooms} parties={roomParties} /> },
            { id: "hotels", label: "Hotels", content: <HotelManager hotels={hotels} /> },
            ...(readOnly
              ? []
              : [
            {
              id: "test",
              label: "Test",
              content: (
                <div className="grid gap-10">
                  <section className="card p-5 sm:p-8" aria-labelledby="view-as-title">
                    <h2 id="view-as-title" className="mb-5 text-2xl">
                      View as guest
                    </h2>
                    <ViewAsGuest guests={viewAsOptions} current={viewingAs ? toOption(viewingAs) : null} />
                  </section>
                  <TestTools
                    myDevices={myDevices}
                    totalDevices={totalDevices}
                    schedule={reminderSchedule(events)}
                    timeZone={site.timezone}
                  />
                  <section className="card p-5 sm:p-8" aria-labelledby="api-access-title">
                    <h2 id="api-access-title" className="mb-5 text-2xl">
                      API access
                    </h2>
                    <ApiTokens tokens={tokens} timeZone={site.timezone} />
                  </section>
                </div>
              ),
            },
                ]),
          ]}
        />
        </ReadOnlyProvider>
        {/* "Room in the room list" suggestions in the party rooms editor (Guests → By party). */}
        <datalist id="room-list-labels">
          {roomList.map((r) => (
            <option key={r.label} value={r.label} />
          ))}
        </datalist>
      </div>
    </>
  );
}
