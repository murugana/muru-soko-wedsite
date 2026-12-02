/**
 * Whether this build may apply database migrations. Vercel preview builds share the production database, so
 * migrating there would change live data ahead of the live code (this once hid every event from guests until the
 * new code shipped). Only production builds (and local/CI runs) migrate; set ALLOW_PREVIEW_MIGRATIONS=1 to opt a
 * preview in (e.g. when it has its own database).
 */
export function shouldMigrate(env: Record<string, string | undefined>): { migrate: boolean; reason?: string } {
  if (env.VERCEL && env.VERCEL_ENV && env.VERCEL_ENV !== "production" && env.ALLOW_PREVIEW_MIGRATIONS !== "1") {
    return { migrate: false, reason: `VERCEL_ENV=${env.VERCEL_ENV}: previews share the production database` };
  }
  return { migrate: true };
}
