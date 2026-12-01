import { describePushResult } from "@/components/admin/TestTools";

const r = (o: Partial<Parameters<typeof describePushResult>[0]>) =>
  describePushResult({ devices: 1, delivered: 1, failed: 0, removed: 0, pushDisabled: false, ...o });

describe("describePushResult", () => {
  it("success", () => {
    expect(r({})).toMatchObject({ kind: "ok", text: expect.stringContaining("Sent to 1 of your 1 device.") });
  });
  it("no devices registered explains what to do", () => {
    expect(r({ devices: 0, delivered: 0 })).toMatchObject({ kind: "error", text: expect.stringMatching(/Enable notifications/) });
  });
  it("push disabled on the server", () => {
    expect(r({ pushDisabled: true, delivered: 0 })).toMatchObject({ kind: "error", text: expect.stringMatching(/VAPID/) });
  });
  it("expired registrations are explained", () => {
    expect(r({ devices: 2, delivered: 0, failed: 2, removed: 2 })?.text).toMatch(/2 expired registrations removed/);
  });
});
