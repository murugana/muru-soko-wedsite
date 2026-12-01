import { NextResponse } from "next/server";
import { getSite } from "@/lib/content";
import { buildIcs } from "@/lib/ics";
import { getCurrentGuest, listEventsForGuest } from "@/server/services";

/** GET /calendar/:slug → .ics for one event; /calendar/all → every event visible to the guest. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guest = await getCurrentGuest();
  if (!guest) return NextResponse.redirect(new URL("/login", request.url));
  const [site, events] = await Promise.all([getSite(), listEventsForGuest(guest)]);
  const selected = slug === "all" ? events : events.filter((e) => e.slug === slug);
  if (selected.length === 0) return new NextResponse("Not found", { status: 404 });
  const ics = buildIcs(selected, { calendarName: site.couple.displayNames });
  const filename = slug === "all" ? "muru-soko-wedding" : slug;
  return new NextResponse(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename.replace(/[^a-z0-9-]/gi, "")}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
