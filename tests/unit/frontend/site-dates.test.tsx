import { act, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { SiteDates, SyncSiteDates } from "@/components/SiteDates";
import { formatDayRange, guestDatesDisplay, guestDayRange } from "@/lib/events";
import { datesCookieValue, inlineDatesScript, readDatesCookie } from "@/lib/site-dates";
import { ist, makeEvent } from "./fixtures";
import siteJson from "../../../content/site.json";
import seedEvents from "../../../content/seed/events.json";

const DATES = { start: "2026-12-09", end: "2026-12-10", display: "December 9 – 10, 2026" };
const TZ = "Asia/Kolkata";
const clearCookie = () => {
  document.cookie = "ms_dates=; path=/; max-age=0";
};

describe("guestDayRange / guestDatesDisplay", () => {
  const mixer = makeEvent({ slug: "welcome-mixer", audience: ["resort-events", "social-mixer"], startsAt: ist("2026-12-08T19:00:00") });
  const mehendi = makeEvent({ slug: "mehendi", audience: ["mehendi"], startsAt: ist("2026-12-08T16:00:00") });
  const muhurtham = makeEvent({ slug: "muhurtham", audience: ["marriage"], startsAt: ist("2026-12-10T07:30:00") });

  it("keeps the wedding dates (and the couple's wording) unless the guest sees a date-extending (Mehendi) event", () => {
    // The Dec 8 welcome mixer's invitations don't have `extendsDates`, so it does not widen the range.
    expect(guestDayRange([mixer, muhurtham], DATES, TZ)).toEqual({ start: "2026-12-09", end: "2026-12-10" });
    expect(guestDatesDisplay([mixer, muhurtham], DATES, TZ)).toBe("December 9 – 10, 2026");
    expect(guestDatesDisplay([], DATES, TZ)).toBe("December 9 – 10, 2026");
  });

  it("widens to include an event for an `extendsDates` invitation (content/invitations.json: mehendi)", () => {
    expect(guestDayRange([mixer, mehendi, muhurtham], DATES, TZ)).toEqual({ start: "2026-12-08", end: "2026-12-10" });
    expect(guestDatesDisplay([mehendi], DATES, TZ)).toBe("December 8 – 10, 2026");
    const after = makeEvent({ audience: ["marriage", "mehendi"], startsAt: ist("2026-12-11T10:00:00") });
    expect(guestDatesDisplay([after], DATES, TZ)).toBe("December 9 – 11, 2026");
    // The keys are a parameter (defaults to the content list).
    expect(guestDatesDisplay([mixer], DATES, TZ, ["social-mixer"])).toBe("December 8 – 10, 2026");
  });

  it("uses the IST day of the start and ignores unpublished events", () => {
    // 11:30 PM UTC Dec 7 = 5:00 AM IST Dec 8.
    expect(guestDayRange([makeEvent({ audience: ["mehendi"], startsAt: "2026-12-07T23:30:00.000Z" })], DATES, TZ).start).toBe("2026-12-08");
    expect(guestDatesDisplay([{ ...mehendi, published: false }], DATES, TZ)).toBe(DATES.display);
  });

  it("matches the real content: guests who see the seeded Mehendi get Dec 8 – 10, everyone else site.json's dates", () => {
    const events = seedEvents.map((e) => makeEvent({ ...e, endsAt: e.endsAt ?? null } as Partial<ReturnType<typeof makeEvent>>));
    const site = siteJson as { dates: typeof DATES; timezone: string };
    expect(guestDatesDisplay(events, site.dates, site.timezone)).toBe("December 8 – 10, 2026");
    const uninvited = events.filter((e) => !e.audience.includes("mehendi"));
    expect(uninvited.map((e) => e.slug)).toContain("welcome-mixer"); // Dec 8 too, but no widening
    expect(guestDatesDisplay(uninvited, site.dates, site.timezone)).toBe(site.dates.display);
  });
});

describe("formatDayRange", () => {
  it.each([
    [{ start: "2026-12-08", end: "2026-12-10" }, "December 8 – 10, 2026"],
    [{ start: "2026-12-09", end: "2026-12-09" }, "December 9, 2026"],
    [{ start: "2026-11-30", end: "2026-12-02" }, "November 30 – December 2, 2026"],
    [{ start: "2026-12-31", end: "2027-01-01" }, "December 31, 2026 – January 1, 2027"],
  ])("%o → %s", (range, text) => {
    expect(formatDayRange(range)).toBe(text);
  });
});

describe("ms_dates cookie (UI only)", () => {
  afterEach(clearCookie);

  it("round-trips display text and rejects junk", () => {
    expect(readDatesCookie(`a=1; ms_dates=${datesCookieValue("December 8 – 10, 2026")}; b=2`)).toBe("December 8 – 10, 2026");
    expect(readDatesCookie("ms_role=guest")).toBeNull();
    expect(readDatesCookie("ms_dates=")).toBeNull();
    expect(readDatesCookie("ms_dates=%E0%A4%A")).toBeNull(); // malformed escape
    expect(readDatesCookie(`ms_dates=${"x".repeat(81)}`)).toBeNull();
    expect(readDatesCookie("xms_dates=nope")).toBeNull();
  });

  it("the inline pre-paint script writes the cookie's text into the header element", () => {
    document.body.innerHTML = '<span id="site-dates">December 9 – 10, 2026</span>';
    document.cookie = `ms_dates=${datesCookieValue("December 8 – 10, 2026")}; path=/`;
    new Function(inlineDatesScript("site-dates"))();
    expect(document.getElementById("site-dates")!.textContent).toBe("December 8 – 10, 2026");

    document.cookie = `ms_dates=${encodeURIComponent("<b>x</b>")}; path=/`;
    new Function(inlineDatesScript("site-dates"))();
    expect(document.getElementById("site-dates")!.innerHTML).toBe("&lt;b&gt;x&lt;/b&gt;"); // text only, never HTML
    document.body.innerHTML = "";
  });
});

describe("<SiteDates> / <SyncSiteDates>", () => {
  afterEach(clearCookie);

  it("server HTML has the site.json fallback plus the pre-paint script", () => {
    const html = renderToString(<SiteDates fallback={DATES.display} className="eyebrow" />);
    expect(html).toContain(">December 9 – 10, 2026</span>");
    expect(html).toContain("<script>");
    expect(html).toContain('id="site-dates"');
  });

  it("shows the guest's range from the cookie, and the fallback without one", () => {
    const { unmount } = render(<SiteDates fallback={DATES.display} />);
    expect(screen.getByTestId("site-dates")).toHaveTextContent("December 9 – 10, 2026");
    // Client-rendered (not hydrating): no script element is created.
    expect(document.querySelector("script")).toBeNull();
    unmount();

    document.cookie = `ms_dates=${datesCookieValue("December 8 – 10, 2026")}; path=/`;
    render(<SiteDates fallback={DATES.display} />);
    expect(screen.getByTestId("site-dates")).toHaveTextContent("December 8 – 10, 2026");
  });

  it("hydration: stale pre-paint text is replaced even when the fresh value equals the fallback", async () => {
    // Server HTML (fallback), then the inline script applies an old cookie, then the page re-syncs to the fallback.
    const container = document.createElement("div");
    container.innerHTML = renderToString(<SiteDates fallback={DATES.display} />);
    document.body.appendChild(container);
    document.cookie = `ms_dates=${datesCookieValue("December 8 – 10, 2026")}; path=/`;
    new Function(inlineDatesScript("site-dates"))();
    expect(container.querySelector("#site-dates")!.textContent).toBe("December 8 – 10, 2026");
    document.cookie = `ms_dates=${datesCookieValue(DATES.display)}; path=/`;
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, <SiteDates fallback={DATES.display} />);
      });
      expect(container.querySelector("#site-dates")!.textContent).toBe(DATES.display);
      expect(container.querySelector("script")).toBeNull();
    } finally {
      act(() => root?.unmount());
      container.remove();
    }
  });

  it("the home page's sync updates the cookie and a mounted header", async () => {
    render(<SiteDates fallback={DATES.display} />);
    expect(screen.getByTestId("site-dates")).toHaveTextContent("December 9 – 10, 2026");
    await act(async () => {
      render(<SyncSiteDates display="December 8 – 10, 2026" />);
    });
    expect(readDatesCookie(document.cookie)).toBe("December 8 – 10, 2026");
    expect(screen.getByTestId("site-dates")).toHaveTextContent("December 8 – 10, 2026");
  });
});
