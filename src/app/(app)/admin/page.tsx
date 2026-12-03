import type { Metadata } from "next";
import fs from "node:fs/promises";
import path from "node:path";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { EventManager } from "@/components/admin/EventManager";
import { ApiTokens } from "@/components/admin/ApiTokens";
import { GuestManager } from "@/components/admin/GuestAdmin";
import { GuestTable } from "@/components/admin/GuestTable";
import { HotelManager } from "@/components/admin/HotelAdmin";
import { NotificationBrowser } from "@/components/admin/NotificationBrowser";
import { NotifyForm } from "@/components/admin/NotifyForm";
import { RoomsAdmin, type RoomsTabParty } from "@/components/admin/RoomsAdmin";
import { TestTools } from "@/components/admin/TestTools";
import { PageHeader } from "@/components/SiteChrome";
import { buildInvitationOptions } from "@/lib/admin-forms";
import { getInvitations, getSite, getUi } from "@/lib/content";
import { partyInfoFrom } from "@/lib/party-rooms";
import { roomsWithParties } from "@/lib/rooms";
import { requireAdmin } from "@/lib/session";
import { countAllDevices, countDevices, reminderSchedule } from "@/server/admin-tools";
import { listApiTokens } from "@/server/api-tokens";
import { listPartyRooms, listRoomLinks } from "@/server/party-rooms";
import { listRooms } from "@/server/rooms";
import { listAdminNotificationPage, listAllEvents, listGuests, listHotels, listNotificationPage } from "@/server/services";

export const metadata: Metadata = { title: "Admin" };

/** The documented sample sheet for "Add guests (table)" (header row + sample rows, TAB-separated). */
async function sampleRows(): Promise<string> {
  try {
    return (await fs.readFile(path.join(process.cwd(), "content/seed/guests.sample.tsv"), "utf8")).trim();
  } catch {
    return "";
  }
}

export default async function AdminPage() {
  const admin = await requireAdmin();
  const [site, ui, invitations, events, guests, hotels, allNotifications, myNotifications, example, myDevices, totalDevices, tokens, partyRooms, roomLinks, roomList] = await Promise.all([
    getSite(),
    getUi(),
    getInvitations(),
    listAllEvents(),
    listGuests(),
    listHotels(),
    listAdminNotificationPage({}),
    listNotificationPage(admin),
    sampleRows(),
    countDevices(admin.id),
    countAllDevices(),
    listApiTokens(),
    listPartyRooms(),
    listRoomLinks(),
    listRooms(),
  ]);

  // Rooms tab: each room-list room with its party rooms; every party (for assigning), from the cached guest list.
  const rooms = roomsWithParties(roomList, roomLinks.list);
  const roomParties: RoomsTabParty[] = Object.entries(partyInfoFrom(guests.map((g) => ({ partyName: g.partyName, hotelName: g.accommodation.hotelName }))))
    .map(([key, info]) => ({
      key,
      name: info.name,
      rooms: partyRooms[key] ?? [],
      members: guests.filter((g) => (g.partyName ?? "").trim().replace(/\s+/g, " ").toLowerCase() === key).map((g) => `${g.firstName} ${g.lastName}`),
    }))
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
        <AdminTabs
          tabs={[
            { id: "events", label: "Events", content: <EventManager events={events} timeZone={site.timezone} invitationOptions={invitationOptions} /> },
            {
              id: "notify",
              label: "Notify",
              content: (
                <div className="grid gap-8">
                  <section className="card p-5 sm:p-8" aria-labelledby="notify-title">
                    <h2 id="notify-title" className="mb-5 text-2xl">
                      Send a notification
                    </h2>
                    <NotifyForm invitationOptions={invitationOptions} />
                  </section>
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
                    reminderDefaults={{ title: ui.arrival.reminderTitle, body: ui.arrival.reminderBody }}
                    partyRooms={partyRooms}
                    roomLinks={roomLinks}
                  />
                  <section className="card min-w-0 p-5 sm:p-8" aria-labelledby="bulk-title">
                    <h2 id="bulk-title" className="mb-5 text-2xl">
                      Add guests (table)
                    </h2>
                    <GuestTable guests={guests} invitations={invitations} hotelNames={hotels.map((h) => h.name)} timeZone={site.timezone} example={example} />
                  </section>
                </div>
              ),
            },
            { id: "rooms", label: "Rooms", content: <RoomsAdmin rooms={rooms} parties={roomParties} /> },
            { id: "hotels", label: "Hotels", content: <HotelManager hotels={hotels} /> },
            {
              id: "test",
              label: "Test",
              content: (
                <div className="grid gap-10">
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
          ]}
        />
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
