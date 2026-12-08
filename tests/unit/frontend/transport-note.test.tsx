import { render, screen, within } from "@testing-library/react";
import { CoordinatorCard, TransportInline } from "@/components/TransportInfo";
import { transportNoteFor } from "@/lib/transport-note";
import uiJson from "../../../content/ui.json";
import siteJson from "../../../content/site.json";

/** The live content has no coordinator details yet (pending); these render tests use a filled-in one. */
const pending = siteJson.transportCoordinator;
const coordinator = { ...pending, phone: "+91 90000 00001", whatsapp: "+919000000001", hours: "7 AM – 11 PM IST" };

describe("transportNoteFor (per-event transport note)", () => {
  it("the Mehendi has its own note (content/ui.json) with a plain contact line; other events keep the default", () => {
    expect(transportNoteFor(uiJson, "mehendi")).toEqual({
      text: uiJson.transportNoteByEvent.mehendi,
      contactLabel: uiJson.transportQuestions,
    });
    expect(transportNoteFor(uiJson, "reception")).toEqual({ text: uiJson.transportNote, contactLabel: null });
    // An event AT the resort, shown to a guest staying elsewhere: "it's at the resort, ask the coordinator".
    expect(transportNoteFor(uiJson, "reception", { eventOnProperty: true })).toEqual({ text: uiJson.transportAtResort, contactLabel: null });
    expect(uiJson.transportAtResort).toMatch(/Fortune Beach Resort/);
  });

  it("no or blank overrides fall back to the default note", () => {
    const base = { transportNote: "Default", transportQuestions: "Q?" };
    expect(transportNoteFor(base, "mehendi")).toEqual({ text: "Default", contactLabel: null });
    expect(transportNoteFor({ ...base, transportNoteByEvent: { mehendi: "  " } }, "mehendi").text).toBe("Default");
  });

  it("the Mehendi copy doesn't promise coordinator help", () => {
    expect(uiJson.transportNoteByEvent.mehendi).toMatch(/away from the resort/);
    expect(uiJson.transportNoteByEvent.mehendi).not.toMatch(/coordinator|shuttle|help you get there/i);
  });
});

describe("coordinator details pending (content/site.json)", () => {
  it("the live content has no phone or WhatsApp number: transport is arranged, assistance via support", () => {
    expect(pending.phone).toBe("");
    expect(pending.whatsapp).toBe("");
    expect(pending.pendingNote).toMatch(/arranged/i);
    expect(pending.pendingNote).toMatch(/reach out through support/);
    expect(pending.returnNote).toMatch(/Cabs and Uber/);
  });

  it("event cards show the note instead of a number and call / WhatsApp buttons", () => {
    render(<TransportInline coordinator={pending} note={uiJson.transportNote} />);
    const box = screen.getByTestId("transport-info");
    expect(within(box).getByTestId("coordinator-pending")).toHaveTextContent(pending.pendingNote);
    expect(within(box).queryByRole("link", { name: /^Call / })).toBeNull();
    expect(within(box).queryByRole("link", { name: /^WhatsApp / })).toBeNull();
    expect(box.querySelector('a[href^="tel:"], a[href*="wa.me"]')).toBeNull();
  });

  it("the Mehendi card shows only its note — no 'details come later' line, no coordinator", () => {
    const n = transportNoteFor(uiJson, "mehendi");
    render(<TransportInline coordinator={pending} note={n.text} contactLabel={n.contactLabel} />);
    const box = screen.getByTestId("transport-info");
    expect(box).toHaveTextContent(n.text);
    expect(within(box).queryByTestId("coordinator-pending")).toBeNull();
    expect(box).not.toHaveTextContent(/coordinator/i);
    expect(box.querySelector('a[href^="tel:"], a[href*="wa.me"]')).toBeNull();
  });

  it("the /transport coordinator card shows the note and no links", () => {
    render(<CoordinatorCard coordinator={pending} />);
    const card = screen.getByTestId("transport-info");
    expect(within(card).getByTestId("coordinator-pending")).toHaveTextContent(pending.pendingNote);
    expect(within(card).getByTestId("coordinator-return")).toHaveTextContent(pending.returnNote!);
    expect(card.querySelector('a[href^="tel:"], a[href*="wa.me"]')).toBeNull();
  });
});

describe("<TransportInline>", () => {
  it("default: note + 'Shuttle details' + coordinator line + call / WhatsApp", () => {
    render(<TransportInline coordinator={coordinator} note={uiJson.transportNote} />);
    const box = screen.getByTestId("transport-info");
    expect(box).toHaveAttribute("data-variant", "coordinator");
    expect(box).toHaveTextContent(uiJson.transportNote);
    expect(within(box).getByRole("link", { name: "Shuttle details" })).toHaveAttribute("href", "/travel#transport");
    expect(box).toHaveTextContent("Coordinator");
    expect(within(box).getByRole("link", { name: /^Call / })).toBeInTheDocument();
  });

  it("overridden event: its note + 'Questions? Contact us' + call / WhatsApp; no shuttle link or coordinator wording", () => {
    const n = transportNoteFor(uiJson, "mehendi");
    render(<TransportInline coordinator={coordinator} note={n.text} contactLabel={n.contactLabel} />);
    const box = screen.getByTestId("transport-info");
    expect(box).toHaveAttribute("data-variant", "contact");
    expect(box).toHaveTextContent(uiJson.transportNoteByEvent.mehendi);
    expect(box).toHaveTextContent(uiJson.transportQuestions);
    expect(within(box).queryByRole("link", { name: "Shuttle details" })).toBeNull();
    expect(box).not.toHaveTextContent(/coordinator/i);
    expect(within(box).getByRole("link", { name: /^Call / }).getAttribute("href")).toMatch(/^tel:/);
    expect(within(box).getByRole("link", { name: /^WhatsApp / }).getAttribute("href")).toMatch(/^https:\/\/wa\.me\//);
  });
});
