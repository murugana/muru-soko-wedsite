import { render } from "@testing-library/react";
import { RefreshOnFocus } from "@/components/RefreshOnFocus";
import { nav, resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

describe("<RefreshOnFocus>", () => {
  beforeEach(() => resetNav());
  afterEach(() => vi.useRealTimers());

  it("refreshes server data when the tab regains focus, throttled", () => {
    vi.useFakeTimers();
    render(<RefreshOnFocus minIntervalMs={5000} />);
    window.dispatchEvent(new Event("focus"));
    expect(nav.refresh).not.toHaveBeenCalled(); // just mounted
    vi.advanceTimersByTime(6000);
    window.dispatchEvent(new Event("focus"));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(nav.refresh).toHaveBeenCalledTimes(1); // throttled
    vi.advanceTimersByTime(6000);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(nav.refresh).toHaveBeenCalledTimes(2);
  });
});
