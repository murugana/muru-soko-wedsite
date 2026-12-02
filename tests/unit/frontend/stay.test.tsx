import { act, render, screen, within } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { StayScope, SyncStay } from "@/components/StayScope";
import { AirportCard, ResortStayNotes } from "@/components/TransportInfo";
import { inlineStayScript, readStayCookie, stayHintFor } from "@/lib/stay";
import uiJson from "../../../content/ui.json";
import seedEvents from "../../../content/seed/events.json";

const clearCookie = () => {
  document.cookie = "ms_stay=; path=/; max-age=0";
};
const onSite = { accommodation: { stayingOnProperty: true } };
const offSite = { accommodation: { stayingOnProperty: false } };

describe("stayHintFor", () => {
  it("no hint for guests who don't stay at the resort", () => {
    expect(stayHintFor(offSite, [{ onProperty: true }])).toBeNull();
    expect(stayHintFor(offSite, [])).toBeNull();
  });

  it("resort when every event the guest sees is at the resort, resort-away when one isn't", () => {
    expect(stayHintFor(onSite, [{ onProperty: true }, { onProperty: true }])).toBe("resort");
    expect(stayHintFor(onSite, [])).toBe("resort");
    expect(stayHintFor(onSite, [{ onProperty: true }, { onProperty: false }])).toBe("resort-away");
  });

  it("matches the seeded schedule: the off-property Reception is open to everyone → resort-away", () => {
    expect(stayHintFor(onSite, seedEvents)).toBe("resort-away");
  });
});

describe("ms_stay cookie (UI only)", () => {
  afterEach(clearCookie);

  it("reads only known values", () => {
    expect(readStayCookie("a=1; ms_stay=resort; b=2")).toBe("resort");
    expect(readStayCookie("ms_stay=resort-away")).toBe("resort-away");
    expect(readStayCookie("ms_stay=")).toBeNull();
    expect(readStayCookie("ms_stay=<b>")).toBeNull();
    expect(readStayCookie("xms_stay=resort")).toBeNull();
    expect(readStayCookie("ms_role=guest")).toBeNull();
  });

  it("the inline pre-paint script sets data-stay on its parent from the cookie", () => {
    const run = () => {
      document.body.innerHTML = '<div id="scope"></div>';
      const scope = document.getElementById("scope")!;
      const s = document.createElement("script");
      scope.appendChild(s);
      // document.currentScript is only set while a real script runs; emulate it.
      Object.defineProperty(document, "currentScript", { configurable: true, get: () => s });
      try {
        new Function(inlineStayScript())();
      } finally {
        Object.defineProperty(document, "currentScript", { configurable: true, get: () => null });
      }
      return scope.getAttribute("data-stay");
    };
    expect(run()).toBeNull();
    document.cookie = "ms_stay=resort; path=/";
    expect(run()).toBe("resort");
    document.cookie = "ms_stay=resort-away; path=/";
    expect(run()).toBe("resort-away");
    document.cookie = "ms_stay=bogus; path=/";
    expect(run()).toBeNull();
    document.body.innerHTML = "";
  });
});

describe("<StayScope> / <SyncStay> / <ResortStayNotes>", () => {
  afterEach(clearCookie);

  it("server HTML: no data-stay (the default page), both notes, plus the pre-paint script", () => {
    const html = renderToString(
      <StayScope>
        <ResortStayNotes copy={uiJson.transportStay} />
      </StayScope>,
    );
    expect(html).not.toContain("data-stay=");
    expect(html).toContain("<script>");
    expect(html).toContain('data-variant="all"');
    expect(html).toContain('data-variant="away"');
    expect(html).toContain(uiJson.transportStay.all.replace(/'/g, "&#x27;"));
  });

  it("client render follows the cookie and a home-page sync", async () => {
    render(
      <StayScope>
        <p>content</p>
      </StayScope>,
    );
    const scope = screen.getByTestId("stay-scope");
    expect(scope).not.toHaveAttribute("data-stay");
    expect(document.querySelector("script")).toBeNull();

    await act(async () => {
      render(<SyncStay hint="resort" />);
    });
    expect(readStayCookie(document.cookie)).toBe("resort");
    expect(scope).toHaveAttribute("data-stay", "resort");
  });

  it("SyncStay clears the cookie for a guest who no longer stays at the resort", async () => {
    document.cookie = "ms_stay=resort-away; path=/";
    await act(async () => {
      render(<SyncStay hint={null} />);
    });
    expect(readStayCookie(document.cookie)).toBeNull();
  });

  it("hydration keeps the pre-paint attribute and then follows the cookie", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(
      <StayScope>
        <p>content</p>
      </StayScope>,
    );
    document.body.appendChild(container);
    const scope = container.querySelector<HTMLElement>('[data-testid="stay-scope"]')!;
    scope.setAttribute("data-stay", "resort"); // what the inline script did
    document.cookie = "ms_stay=resort; path=/";
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => void errors.push(a));
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(
          container,
          <StayScope>
            <p>content</p>
          </StayScope>,
        );
      });
      expect(container.querySelector('[data-testid="stay-scope"]')).toHaveAttribute("data-stay", "resort");
      expect(container.querySelector("script")).toBeNull();
      expect(errors).toEqual([]);
    } finally {
      spy.mockRestore();
      act(() => root?.unmount());
      container.remove();
    }
  });

  it("notes carry the content/ui.json copy (the 'all' one adds the coordinator fallback line)", () => {
    render(<ResortStayNotes copy={uiJson.transportStay} />);
    const notes = screen.getAllByTestId("stay-note");
    expect(notes.map((n) => n.getAttribute("data-variant"))).toEqual(["all", "away"]);
    expect(notes[0]).toHaveTextContent(uiJson.transportStay.all);
    expect(notes[0]).toHaveTextContent(uiJson.transportStay.allMore);
    expect(notes[1]).toHaveTextContent(uiJson.transportStay.away);
    expect(notes[1]).not.toHaveTextContent(uiJson.transportStay.allMore);
    expect(uiJson.transportStay.all).toMatch(/all the events are right here/);
    // `resort-away` also gets a short "events away from the resort" section (shown by the same CSS rule).
    const away = screen.getByTestId("stay-away-events");
    expect(away).toHaveClass("stay-note");
    expect(away).toHaveAttribute("data-variant", "away");
    expect(within(away).getByRole("heading", { level: 2 })).toHaveTextContent(uiJson.transportStay.awayTitle);
    expect(away).toHaveTextContent(uiJson.transportStay.awayBody);
  });

  it("resort copy never mentions partner hotels; airport card carries content/ui.json copy", () => {
    const resortCopy = JSON.stringify(uiJson.transportStay) + JSON.stringify(uiJson.transportAirport);
    expect(resortCopy).not.toMatch(/partner/i);
    render(<AirportCard copy={uiJson.transportAirport} />);
    const card = screen.getByTestId("transport-airport");
    expect(within(card).getByRole("heading", { level: 2, name: uiJson.transportAirport.title })).toBeInTheDocument();
    expect(card).toHaveTextContent(uiJson.transportAirport.body);
    expect(uiJson.transportAirport.body).toMatch(/airport \(MAA\)/);
    expect(uiJson.transportAirport.body).toMatch(/coordinator/);
  });
});
