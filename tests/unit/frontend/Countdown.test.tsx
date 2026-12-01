import { act, render, screen } from "@testing-library/react";
import { Countdown } from "@/components/Countdown";

describe("<Countdown>", () => {
  afterEach(() => vi.useRealTimers());

  it("counts down every second", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T00:00:00Z"));
    render(<Countdown startsAt="2026-12-10T02:00:00Z" endsAt="2026-12-10T05:00:00Z" />);
    const el = screen.getByTestId("countdown");
    expect(el).toHaveAttribute("data-state", "counting");
    const unit = (u: string) => el.querySelector(`[data-unit="${u}"]`)?.textContent;
    expect(unit("days")).toBe("1");
    expect(unit("hours")).toBe("02");
    expect(unit("minutes")).toBe("00");
    expect(unit("seconds")).toBe("00");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(unit("hours")).toBe("01");
    expect(unit("minutes")).toBe("59");
    expect(unit("seconds")).toBe("59");
    expect(screen.getByText(/1 days, 1 hours, 59 minutes to go/)).toBeInTheDocument();
  });

  it("switches to 'Happening now' when the event starts", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T01:59:58Z"));
    render(<Countdown startsAt="2026-12-10T02:00:00Z" endsAt="2026-12-10T05:00:00Z" happeningNowLabel="Happening now" />);
    expect(screen.queryByText("Happening now")).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId("countdown")).toHaveAttribute("data-state", "live");
    expect(screen.getByText("Happening now")).toBeInTheDocument();
  });

  it("shows the over state after the end", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T06:00:00Z"));
    render(<Countdown startsAt="2026-12-10T02:00:00Z" endsAt="2026-12-10T05:00:00Z" />);
    expect(screen.getByTestId("countdown")).toHaveAttribute("data-state", "over");
  });

  it("clears its interval on unmount", () => {
    vi.useFakeTimers();
    const clear = vi.spyOn(window, "clearInterval");
    const { unmount } = render(<Countdown startsAt="2026-12-10T02:00:00Z" endsAt="2026-12-10T05:00:00Z" />);
    unmount();
    expect(clear).toHaveBeenCalled();
  });
});
