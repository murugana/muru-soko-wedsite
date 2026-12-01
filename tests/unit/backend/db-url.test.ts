import { resolveDatabaseUrl, resolveMigrationUrl } from "@/server/db";

describe("database URL resolution", () => {
  test("no Postgres variables → undefined (embedded PGlite is used)", () => {
    expect(resolveDatabaseUrl({})).toBeUndefined();
    expect(resolveMigrationUrl({})).toBeUndefined();
  });

  test("DATABASE_URL takes precedence over integration variables", () => {
    const env = { DATABASE_URL: "postgres://a", DATABASE_POSTGRES_URL: "postgres://b" };
    expect(resolveDatabaseUrl(env)).toBe("postgres://a");
  });

  test("Vercel Supabase integration (DATABASE_ prefix): pooled for app, direct for migrations", () => {
    const env = {
      DATABASE_POSTGRES_URL: "postgres://pooled:6543",
      DATABASE_POSTGRES_URL_NON_POOLING: "postgres://direct:5432",
    };
    expect(resolveDatabaseUrl(env)).toBe("postgres://pooled:6543");
    expect(resolveMigrationUrl(env)).toBe("postgres://direct:5432");
  });

  test("un-prefixed Vercel Postgres names are supported", () => {
    expect(resolveDatabaseUrl({ POSTGRES_URL: "postgres://p" })).toBe("postgres://p");
    expect(resolveMigrationUrl({ POSTGRES_URL: "postgres://p" })).toBe("postgres://p");
  });

  test("migrations fall back to the pooled URL when no direct URL exists", () => {
    expect(resolveMigrationUrl({ DATABASE_POSTGRES_URL: "postgres://pooled" })).toBe("postgres://pooled");
  });
});
