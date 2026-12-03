import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HotelManager } from "@/components/admin/HotelAdmin";
import type { HotelRecord } from "@/lib/types";
import { resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

const hotel: HotelRecord = {
  id: "h-1",
  name: "Sea Breeze Resort",
  address: "ECR, Chennai",
  mapUrl: null,
  latitude: null,
  longitude: null,
  venueTravel: null,
  venueDirectionsUrl: null,
  phone: null,
  guests: 2,
};

beforeEach(() => resetNav());
afterEach(() => vi.unstubAllGlobals());

describe("admin HotelManager", () => {
  it("loads a hotel into the form and scrolls up without forcing smooth scrolling", async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    const user = userEvent.setup();
    render(<HotelManager hotels={[hotel]} />);
    await user.click(screen.getByRole("button", { name: "Edit Sea Breeze Resort" }));
    expect(screen.getByRole("heading", { name: "Edit “Sea Breeze Resort”" })).toBeInTheDocument();
    // The CSS scroll-behavior decides (smooth, but instant for prefers-reduced-motion).
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
  });
});
