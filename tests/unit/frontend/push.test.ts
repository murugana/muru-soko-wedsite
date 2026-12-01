import { detectPushSupport, isIos, isStandalone, urlBase64ToUint8Array } from "@/lib/push";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";

describe("urlBase64ToUint8Array", () => {
  it("decodes base64url without padding", () => {
    expect(Array.from(urlBase64ToUint8Array("AQID_-8"))).toEqual([1, 2, 3, 255, 239]);
  });
});

describe("platform detection", () => {
  it("detects iOS incl. iPadOS", () => {
    expect(isIos({ userAgent: IPHONE })).toBe(true);
    expect(isIos({ userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel", maxTouchPoints: 5 })).toBe(true);
    expect(isIos({ userAgent: ANDROID })).toBe(false);
  });
  it("detects standalone mode", () => {
    expect(isStandalone({ userAgent: IPHONE, standalone: true })).toBe(true);
    expect(isStandalone({ userAgent: ANDROID }, () => ({ matches: true }))).toBe(true);
    expect(isStandalone({ userAgent: ANDROID }, () => ({ matches: false }))).toBe(false);
  });
});

describe("detectPushSupport", () => {
  const apis = { PushManager: function () {}, Notification: function () {} };
  it("asks iOS Safari users to add to Home Screen", () => {
    expect(detectPushSupport({ navigator: { userAgent: IPHONE }, matchMedia: () => ({ matches: false }) })).toBe("ios-needs-install");
  });
  it("supports installed iOS PWAs with the APIs", () => {
    expect(
      detectPushSupport({ navigator: { userAgent: IPHONE, standalone: true, serviceWorker: {} }, ...apis }),
    ).toBe("supported");
  });
  it("supports Android Chrome", () => {
    expect(detectPushSupport({ navigator: { userAgent: ANDROID, serviceWorker: {} }, ...apis })).toBe("supported");
  });
  it("is unsupported without the APIs", () => {
    expect(detectPushSupport({ navigator: { userAgent: ANDROID } })).toBe("unsupported");
  });
});
