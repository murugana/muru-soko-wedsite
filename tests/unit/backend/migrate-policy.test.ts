import { describe, expect, it } from "vitest";
import { shouldMigrate } from "../../../scripts/migrate-policy";

describe("shouldMigrate (vercel-build)", () => {
  it("migrates on production deploys, locally and in CI", () => {
    expect(shouldMigrate({ VERCEL: "1", VERCEL_ENV: "production" }).migrate).toBe(true);
    expect(shouldMigrate({}).migrate).toBe(true);
    expect(shouldMigrate({ CI: "true" }).migrate).toBe(true);
  });
  it("skips preview and development builds on Vercel (they share the production database)", () => {
    expect(shouldMigrate({ VERCEL: "1", VERCEL_ENV: "preview" })).toMatchObject({ migrate: false });
    expect(shouldMigrate({ VERCEL: "1", VERCEL_ENV: "development" }).migrate).toBe(false);
  });
  it("lets a preview opt in explicitly", () => {
    expect(shouldMigrate({ VERCEL: "1", VERCEL_ENV: "preview", ALLOW_PREVIEW_MIGRATIONS: "1" }).migrate).toBe(true);
  });
});
