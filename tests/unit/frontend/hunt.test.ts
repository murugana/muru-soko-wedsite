import { formatDuration, huntProgress, huntStatus, leaderboardName, safeHuntPath, scanOutcome } from "@/lib/hunt";

describe("treasure hunt state machine (src/lib/hunt.ts)", () => {
  it("only the next code in order moves a player on", () => {
    // 5 codes, nothing found yet: only code 1 starts.
    expect(scanOutcome(0, 1, 5)).toBe("started");
    expect(scanOutcome(0, 2, 5)).toBe("out-of-order");
    expect(scanOutcome(0, 5, 5)).toBe("out-of-order");
    // Found 2: code 3 is next; 1 and 2 are already found; 4+ is out of order.
    expect(scanOutcome(2, 3, 5)).toBe("advanced");
    expect(scanOutcome(2, 1, 5)).toBe("already-found");
    expect(scanOutcome(2, 2, 5)).toBe("already-found");
    expect(scanOutcome(2, 4, 5)).toBe("out-of-order");
    // The last code finishes; after that everything is already found.
    expect(scanOutcome(4, 5, 5)).toBe("finished");
    expect(scanOutcome(5, 3, 5)).toBe("already-found");
    // A one-code hunt finishes on its starting code.
    expect(scanOutcome(0, 1, 1)).toBe("finished");
  });

  it("status and progress", () => {
    expect(huntStatus(0, 5)).toBe("not-started");
    expect(huntStatus(3, 5)).toBe("playing");
    expect(huntStatus(5, 5)).toBe("finished");
    // Codes added after someone finished: they're playing again.
    expect(huntStatus(5, 7)).toBe("playing");
    expect(huntStatus(0, 0)).toBe("not-started");
    expect(huntProgress(3, 8)).toEqual({ found: 3, total: 8, left: 5, percent: 38 });
    expect(huntProgress(0, 0)).toEqual({ found: 0, total: 0, left: 0, percent: 0 });
  });

  it("formats play time", () => {
    expect(formatDuration(45_000)).toBe("45 sec");
    expect(formatDuration(12 * 60_000)).toBe("12 min");
    expect(formatDuration(65 * 60_000)).toBe("1 hr 5 min");
  });

  it("only accepts /hunt/<token> as a place to return to after signing in", () => {
    expect(safeHuntPath("/hunt/abcDEF12_-xy")).toBe("/hunt/abcDEF12_-xy");
    for (const bad of [null, undefined, "", "/", "/admin", "https://evil.example/hunt/abcdefgh", "//evil.example", "/hunt/short", "/hunt/abcdefgh/../admin", "/hunt/abcdefgh?x=1"])
      expect(safeHuntPath(bad), String(bad)).toBeNull();
  });
});

describe("leaderboardName: first name, then the initial of every other name", () => {
  it("shortens names for the guests' leaderboard", () => {
    expect(leaderboardName("Vaisagh", "Vasudevan Thampi")).toBe("Vaisagh V T");
    expect(leaderboardName("Vaisagh Vasudevan", "thampi")).toBe("Vaisagh V T");
    expect(leaderboardName("Priya", "Sharma")).toBe("Priya S");
    expect(leaderboardName("  Priya ", "")).toBe("Priya");
    expect(leaderboardName("", "Sharma")).toBe("Sharma");
  });
});
