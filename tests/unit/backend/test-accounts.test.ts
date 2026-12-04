import { describe, expect, it } from "vitest";
import { enabledTestAccounts, TEST_ACCOUNTS } from "@/server/db/seed-data";

describe("test accounts switch (DISABLE_TEST_ACCOUNTS)", () => {
  it("unset / anything else: both the Admin and the Guest test accounts", () => {
    expect(enabledTestAccounts(undefined)).toEqual(TEST_ACCOUNTS);
    expect(enabledTestAccounts("false")).toEqual(TEST_ACCOUNTS);
  });

  it("admin: only the Guest (the Admin test account is turned off)", () => {
    for (const v of ["admin", " Admin "]) expect(enabledTestAccounts(v).map((a) => a.lastName)).toEqual(["Guest"]);
  });

  it("true: none", () => {
    expect(enabledTestAccounts("true")).toEqual([]);
  });
});
