/**
 * The real Getting There page (/travel, server component, content/ files): the arrival card first, then travel info,
 * then the transport section (#transport; /transport redirects there), rendered with the `ms_stay` CSS rules from
 * globals.css: resort guests never see the partner-hotel shuttles, everyone gets "Back to the airport" + coordinator.
 */
import fs from "node:fs";
import path from "node:path";
import { act, render, screen } from "@testing-library/react";
import TravelPage from "@/app/(app)/travel/page";
import { SyncStay } from "@/components/StayScope";
import type { StayHint } from "@/lib/stay";
import uiJson from "../../../content/ui.json";

// Only the /transport stay rules (the rest of globals.css is Tailwind input jsdom can't parse).
const css = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
const stayRules = css.slice(css.indexOf(".stay-note {"));

let style: HTMLStyleElement;
beforeAll(() => {
  style = document.createElement("style");
  style.textContent = stayRules;
  document.head.appendChild(style);
});
afterAll(() => style.remove());
// The arrival form loads /api/me/arrival on mount: keep it loading (not under test here).
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
});
afterEach(() => vi.unstubAllGlobals());
afterEach(() => {
  document.cookie = "ms_stay=; path=/; max-age=0";
});

async function renderAs(hint: StayHint | null) {
  if (hint) document.cookie = `ms_stay=${hint}; path=/`;
  const page = await TravelPage();
  render(page);
  await act(async () => {
    render(<SyncStay hint={hint} />);
  });
}
const visibleText = () =>
  Array.from(document.querySelectorAll<HTMLElement>("body *"))
    .filter((el) => el.children.length === 0)
    .filter((el) => {
      for (let n: HTMLElement | null = el; n; n = n.parentElement) if (getComputedStyle(n).display === "none") return false;
      return true;
    })
    .map((el) => el.textContent)
    .join(" ");

describe("Getting There page (/travel)", () => {
  it("arrival card first, then travel info, then the transport section (#transport)", async () => {
    await renderAs(null);
    const order = [screen.getByTestId("arrival-details"), screen.getByTestId("travel-info"), screen.getByTestId("transport-section")];
    for (let i = 1; i < order.length; i++) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("transport-section")).toHaveAttribute("id", "transport");
    expect(screen.getByTestId("transport-section")).toContainElement(screen.getByTestId("transport-shuttles"));
    expect(screen.getByTestId("travel-info")).toHaveTextContent(/flight details at the top of this page/);
  });
});

describe("transport section variants", () => {
  it("off-property guest: partner-hotel shuttles, airport section and coordinator; no resort line", async () => {
    await renderAs(null);
    expect(screen.getByTestId("stay-scope")).not.toHaveAttribute("data-stay");
    expect(screen.getByTestId("transport-shuttles")).toBeVisible();
    expect(screen.getByTestId("transport-shuttles")).toHaveTextContent(/Partner hotel/);
    expect(screen.getByTestId("transport-airport")).toBeVisible();
    expect(screen.getByTestId("transport-info")).toBeVisible();
    for (const n of screen.getAllByTestId("stay-note")) expect(n).not.toBeVisible();
    expect(screen.getByTestId("stay-away-events")).not.toBeVisible();
  });

  it.each(["resort", "resort-away"] as const)("%s guest: no partner-hotel text visible; airport + coordinator shown", async (hint) => {
    await renderAs(hint);
    expect(screen.getByTestId("stay-scope")).toHaveAttribute("data-stay", hint);
    expect(screen.getByTestId("transport-shuttles")).not.toBeVisible();
    expect(visibleText()).not.toMatch(/partner hotel/i);
    expect(screen.getByTestId("transport-airport")).toBeVisible();
    expect(screen.getByRole("heading", { name: uiJson.transportAirport.title })).toBeVisible();
    expect(screen.getByTestId("transport-info")).toBeVisible();

    const all = document.querySelector('[data-testid="stay-note"][data-variant="all"]')!;
    const away = document.querySelector('[data-testid="stay-note"][data-variant="away"]')!;
    if (hint === "resort") {
      expect(all).toBeVisible();
      expect(away).not.toBeVisible();
      expect(screen.getByTestId("stay-away-events")).not.toBeVisible();
    } else {
      expect(away).toBeVisible();
      expect(all).not.toBeVisible();
      expect(screen.getByTestId("stay-away-events")).toBeVisible();
      expect(screen.getByTestId("stay-away-events")).toHaveTextContent(uiJson.transportStay.awayBody);
    }
  });
});
