/** Test-only secrets for the e2e server (throwaway values, never used outside e2e). */
export const E2E_ENV = {
  AUTH_SECRET: "e2e-auth-secret-0123456789abcdefghijklmnop",
  CRON_SECRET: "e2e-cron-secret-0123456789",
  NEXT_PUBLIC_VAPID_PUBLIC_KEY:
    "BD6RHEyCfgXYhpImEsmEf1vuf8RwT2Rqx4Hzyuu7MSw44GSLDtKja2TVgSI9RPWweASUx7OHcC0TzTSQ3H_1pP8",
  VAPID_PRIVATE_KEY: "r0YriGSHh9DFf9ARefgDpG7caFXUfSUVDKV5ct_dDlU",
  VAPID_SUBJECT: "mailto:e2e@example.com",
};
