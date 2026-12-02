import { containRect, swipeDirection, wrapIndex } from "@/lib/lightbox";

describe("lightbox helpers", () => {
  it("wrapIndex wraps both ways", () => {
    expect(wrapIndex(3, 3)).toBe(0);
    expect(wrapIndex(-1, 3)).toBe(2);
    expect(wrapIndex(1, 3)).toBe(1);
    expect(wrapIndex(5, 0)).toBe(0);
  });

  it("swipeDirection: left = next, right = previous, short or vertical = none", () => {
    expect(swipeDirection(-80, 10)).toBe(1);
    expect(swipeDirection(80, -10)).toBe(-1);
    expect(swipeDirection(30, 0)).toBe(0);
    expect(swipeDirection(-60, 90)).toBe(0);
    expect(swipeDirection(-50, 0)).toBe(1);
  });

  it("containRect: a portrait photo in a landscape box is pillar-boxed, a landscape one in a portrait box letter-boxed", () => {
    // 1500×2000 photo in a 1000×500 box → 375×500, centred horizontally.
    expect(containRect(1000, 500, 1500, 2000)).toEqual({ x: 312.5, y: 0, width: 375, height: 500 });
    // 2000×1500 photo in a 390×700 box → 390×292.5, centred vertically.
    expect(containRect(390, 700, 2000, 1500)).toEqual({ x: 0, y: 203.75, width: 390, height: 292.5 });
    // Not loaded yet → the whole box.
    expect(containRect(390, 700, 0, 0)).toEqual({ x: 0, y: 0, width: 390, height: 700 });
  });
});
