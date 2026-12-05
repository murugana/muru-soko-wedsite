/** Test-only secrets for the e2e server (throwaway values, never used outside e2e). */
export const E2E_ENV = {
  AUTH_SECRET: "e2e-auth-secret-0123456789abcdefghijklmnop",
  CRON_SECRET: "e2e-cron-secret-0123456789",
  NEXT_PUBLIC_VAPID_PUBLIC_KEY:
    "BD6RHEyCfgXYhpImEsmEf1vuf8RwT2Rqx4Hzyuu7MSw44GSLDtKja2TVgSI9RPWweASUx7OHcC0TzTSQ3H_1pP8",
  VAPID_PRIVATE_KEY: "r0YriGSHh9DFf9ARefgDpG7caFXUfSUVDKV5ct_dDlU",
  VAPID_SUBJECT: "mailto:e2e@example.com",
};

/**
 * Invitation isolation (one database shared by every e2e test):
 * - the shared seeded `Guest` account holds exactly these invitations (seeded via SEED_GUEST_INVITATIONS), so it
 *   always sees the same five seeded events: the mixer and games (resort-events), the wedding, lunch and reception;
 * - every event an e2e test creates is for E2E_EVENT_INVITATION only, which the shared Guest never holds — so test
 *   events never show up on its schedule. Guests that must see a test event are created with that invitation (and
 *   never assert an exact event list, because parallel tests' events are there too).
 */
export const E2E_GUEST_INVITATIONS = ["marriage", "reception", "resort-events"];
export const E2E_EVENT_INVITATION = "social-mixer";
