import { render } from "@testing-library/react";
import { CityPair } from "@/components/ornaments";

describe("<CityPair>", () => {
  it("renders Space Needle — wave — heart — wave — gopuram, in that order", () => {
    const { getByTestId } = render(<CityPair />);
    const pair = getByTestId("city-pair");
    expect(pair).toHaveAttribute("aria-hidden", "true");
    const parts = Array.from(pair.querySelectorAll("[data-part]")).map((el) => el.getAttribute("data-part"));
    expect(parts).toEqual(["needle", "wave", "wave-left", "heart", "wave-right", "gopuram"]);
  });

  it("draws the waves in ocean blue and the heart in solid gold (currentColor)", () => {
    const { getByTestId } = render(<CityPair />);
    const pair = getByTestId("city-pair");
    for (const side of ["wave-left", "wave-right"]) {
      expect(pair.querySelector(`[data-part="${side}"]`)).toHaveAttribute("stroke", "var(--color-ocean)");
    }
    const heart = pair.querySelector('[data-part="heart"]');
    expect(heart).toHaveAttribute("fill", "currentColor");
    expect(heart?.getAttribute("stroke")).toBeNull();
    expect(pair).toHaveClass("text-gold");
  });

  it("keeps extra classes", () => {
    const { getByTestId } = render(<CityPair className="mt-7 opacity-80" />);
    expect(getByTestId("city-pair")).toHaveClass("mt-7", "opacity-80");
  });
});
