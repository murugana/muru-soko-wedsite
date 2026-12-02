import { describe, expect, it } from "vitest";
import { greetingName } from "@/lib/names";

describe("greetingName", () => {
  it("uses only the first word of the first name", () => {
    expect(greetingName("Aparna J")).toBe("Aparna");
    expect(greetingName("Vaisagh Viswanathan")).toBe("Vaisagh");
    expect(greetingName("  Swaminathan  ")).toBe("Swaminathan");
    expect(greetingName("Murugan")).toBe("Murugan");
  });
});
