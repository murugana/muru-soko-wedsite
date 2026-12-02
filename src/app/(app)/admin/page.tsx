import type { Metadata } from "next";
import fs from "node:fs/promises";
import path from "node:path";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { EventManager } from "@/components/admin/EventManager";
import { ApiTokens } from "@/components/admin/ApiTokens";
import { GuestManager } from "@/components/admin/GuestAdmin";
import { GuestTable } from "@/components/admin/GuestTable";
import { HotelManager } from "@/components/admin/HotelAdmin";
import { NotifyForm } from "@/components/admin/NotifyForm";
import { TestTools } from "@/components/admin/TestTools";
import { PageHeader } from "@/components/SiteChrome";
import { buildInvitationOptions } from "@/lib/admin-forms";
import { getInvitations, getSite, getUi } from "@/lib/content";
import { invitationLabel } from "@/lib/invitations";
import { formatDateTimeShort } from "@/lib/time";
import { requireAdmin } from "@/lib/session";
import { countAllDevices, countDevices, reminderSchedule } from "@/server/admin-tools";
import { listApiTokens } from "@/server/api-tokens";
import { listPartyRooms } from "@/server/party-rooms";
import { listAllEvents, listGuests, listHotels, listNotifications } from "@/server/services";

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
  const [site, ui, invitations, events, guests, hotels, notifications, example, myDevices, totalDevices, tokens, partyRooms] = await Promise.all([
    getSite(),
    getUi(),
    getInvitations(),
    listAllEvents(),
    listGuests(),
    listHotels(),
    listNotifications(50),
    sampleRows(),
    countDevices(admin.id),
    countAllDevices(),
    listApiTokens(),
    listPartyRooms(),
  ]);

  // The invitation list + guest counts for the Invitations / Send to pickers; from the cached guest list, no extra query.
  const invitationOptions = buildInvitationOptions(guests, invitations);

  const kindLabel = { broadcast: "Broadcast", reminder: "Reminder", "event-update": "Event update", "arrival-reminder": "Arrival reminder", "arrival-update": "Arrival update" } as const;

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
                      History
                    </h2>
                    <ul className="card divide-y divide-[var(--line-soft)]">
                      {notifications.length === 0 ? <li className="p-5 text-ink-soft italic">Nothing sent yet.</li> : null}
                      {notifications.map((n) => (
                        <li key={n.id} className="p-4 sm:p-5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="chip">{kindLabel[n.kind]}</span>
                            <span className="text-sm text-ink-soft tabular-nums">
                              {formatDateTimeShort(n.sentAt, site.timezone)} IST · {n.recipients} device{n.recipients === 1 ? "" : "s"}
                            </span>
                          </div>
                          <p className="mt-2 text-lg">{n.title}</p>
                          <p className="text-ink-soft">{n.body}</p>
                          {n.audience.length && n.kind === "broadcast" ? (
                            <p className="text-sm text-ink-soft">To: {n.audience.map((k) => invitationLabel(k, invitations)).join(", ")}</p>
                          ) : null}
                          {n.url ? <p className="text-sm text-ink-soft">{n.url}</p> : null}
                        </li>
                      ))}
                    </ul>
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
      </div>
    </>
  );
}
