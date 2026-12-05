/**
 * UI: /travel arrival card once details are entered — a read-only summary with Edit (form pre-filled, Cancel goes
 * back without saving, Save returns to the updated summary), focus moves between them, confirmations in a live region.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArrivalForm } from "@/components/ArrivalForm";
import type { ArrivalResponse } from "@/lib/types";
import ui from "../../../content/ui.json";
import { resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

const COPY = ui.arrival;
const TZ = "Asia/Kolkata";
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

const flight = (flightNumber: string, arrivalAt: string, updatedAt: string | null): ArrivalResponse => ({
  arrival: { flightNumber, arrivalAt, updatedAt },
  selfArranged: false,
  party: {
    partyName: "The Sharma family",
    filled: true,
    filledBy: { guestId: "me", firstName: "Priya", lastName: "Sharma", arrival: { flightNumber, arrivalAt, updatedAt }, selfArranged: false, updatedAt },
  },
  members: [{ guestId: "me", firstName: "Priya", lastName: "Sharma", you: true, kid: false, arrival: { flightNumber, arrivalAt, updatedAt }, selfArranged: false, by: null }],
});
// EK 544 lands Tue 8 Dec 3:35 AM IST; saved Wed 2 Dec 10:15 AM IST.
const SAVED = flight("EK 544", "2026-12-07T22:05:00.000Z", "2026-12-02T04:45:00.000Z");
const CHANGED = flight("EK 546", "2026-12-08T10:00:00.000Z", "2026-12-02T05:00:00.000Z");

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetNav();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const summary = () => screen.getByTestId("arrival-summary");
const form = () => screen.queryByRole("form", { name: "Arrival details" });

describe("ArrivalForm summary", () => {
  it("shows saved details as a read-only summary with who added them and when", async () => {
    fetchMock.mockResolvedValueOnce(json(SAVED));
    render(<ArrivalForm copy={COPY} timeZone={TZ} />);
    const s = await screen.findByTestId("arrival-summary");
    expect(s).toHaveAttribute("data-kind", "flight");
    expect(s).toHaveAttribute("data-by", "you");
    expect(within(s).getByTestId("arrival-summary-flight")).toHaveTextContent("EK 544 · Tue, Dec 8, 3:35 AM IST");
    expect(within(s).getByTestId("arrival-summary-by")).toHaveTextContent("Added by Priya Sharma · Wed, Dec 2, 10:15 AM IST");
    expect(form()).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(within(s).getByRole("button", { name: "Edit" })).toBeEnabled();
  });

  it("Edit → pre-filled form; Cancel → back to the summary without saving (focus back on Edit)", async () => {
    fetchMock.mockResolvedValueOnce(json(SAVED));
    const user = userEvent.setup();
    render(<ArrivalForm copy={COPY} timeZone={TZ} />);
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.queryByTestId("arrival-summary")).toBeNull();
    const flightInput = screen.getByLabelText(/^Flight number/);
    expect(flightInput).toHaveValue("EK 544");
    expect(flightInput).toHaveFocus();
    expect(screen.getByLabelText(/^Arrival date/)).toHaveValue("2026-12-08");
    expect(screen.getByLabelText(/^Landing time/)).toHaveValue("03:35");

    await user.clear(flightInput);
    await user.type(flightInput, "XX 1");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetchMock).toHaveBeenCalledTimes(1); // nothing saved
    expect(summary()).toBeInTheDocument();
    expect(within(summary()).getByTestId("arrival-summary-flight")).toHaveTextContent("EK 544");
    expect(screen.getByRole("button", { name: "Edit" })).toHaveFocus();

    // Editing again starts from the saved details, not the discarded edit.
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText(/^Flight number/)).toHaveValue("EK 544");
  });

  it("Edit → change → Save returns to the updated summary, announces it and focuses the summary", async () => {
    fetchMock.mockResolvedValueOnce(json(SAVED)).mockResolvedValueOnce(json(CHANGED));
    const user = userEvent.setup();
    render(<ArrivalForm copy={COPY} timeZone={TZ} />);
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const flightInput = screen.getByLabelText(/^Flight number/);
    await user.clear(flightInput);
    await user.type(flightInput, "ek 546");
    await user.clear(screen.getByLabelText(/^Landing time/));
    await user.type(screen.getByLabelText(/^Landing time/), "15:30");
    await user.click(screen.getByRole("button", { name: "Save arrival details" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(COPY.saved));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ flightNumber: "EK 546", arrivalAt: "2026-12-08T10:00:00.000Z" });
    expect(within(summary()).getByTestId("arrival-summary-flight")).toHaveTextContent("EK 546 · Tue, Dec 8, 3:30 PM IST");
    expect(summary()).toHaveFocus();
    expect(form()).toBeNull();
  });

  it("a failed save keeps the form open with the error", async () => {
    fetchMock.mockResolvedValueOnce(json(SAVED)).mockResolvedValueOnce(json({ error: "Invalid input", issues: { flightNumber: "Bad flight" } }, 400));
    const user = userEvent.setup();
    render(<ArrivalForm copy={COPY} timeZone={TZ} />);
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Save arrival details" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Please check your details");
    expect(screen.getByText("Bad flight")).toBeInTheDocument();
    expect(screen.queryByTestId("arrival-summary")).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("'own way' is a summary with Edit (blank form, Cancel returns) and Undo", async () => {
    const own: ArrivalResponse = {
      arrival: null,
      selfArranged: true,
      party: { partyName: null, filled: true, filledBy: { guestId: "me", firstName: "Priya", lastName: "Sharma", arrival: null, selfArranged: true, updatedAt: "2026-12-02T04:45:00.000Z" } },
      members: [{ guestId: "me", firstName: "Priya", lastName: "Sharma", you: true, kid: false, arrival: null, selfArranged: true, by: null }],
    };
    fetchMock.mockResolvedValueOnce(json(own));
    const user = userEvent.setup();
    render(<ArrivalForm copy={COPY} timeZone={TZ} />);
    const s = await screen.findByTestId("arrival-summary");
    expect(s).toHaveAttribute("data-kind", "self");
    expect(within(s).getByTestId("arrival-self-arranged")).toHaveTextContent("make your own way");
    expect(within(s).getByTestId("arrival-summary-by")).toHaveTextContent("Added by Priya Sharma · Wed, Dec 2, 10:15 AM IST");
    expect(within(s).getByRole("button", { name: "Undo" })).toBeInTheDocument();
    await user.click(within(s).getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText(/^Flight number/)).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByTestId("arrival-self-arranged")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("with nothing entered shows the empty form (no summary, no Cancel)", async () => {
    fetchMock.mockResolvedValueOnce(json({ arrival: null, selfArranged: false, party: { partyName: null, filled: false, filledBy: null } }));
    render(<ArrivalForm copy={COPY} timeZone={TZ} />);
    await waitFor(() => expect(form()).toHaveAttribute("data-hydrated", "true"));
    expect(screen.queryByTestId("arrival-summary")).toBeNull();
    expect(screen.getByLabelText(/^Flight number/)).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});
