import { NextRequest } from "next/server";
import { proxy, config } from "@/proxy";
import { signSession } from "@/server/session-token";

const BASE = "https://wedding.example";
async function request(path: string, cookies: Record<string, string> = {}) {
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  return proxy(new NextRequest(new URL(path, BASE), { headers: cookie ? { cookie } : {} }));
}
const token = (role: "guest" | "admin") => signSession({ sub: "00000000-0000-0000-0000-000000000001", role, tv: 1 });

describe("proxy (login gate)", () => {
  it("redirects logged-out visitors on any page — static content pages included — to /login", async () => {
    for (const p of ["/", "/travel", "/packing", "/admin", "/calendar/muhurtham"]) {
      const res = await request(p);
      expect(res.status, p).toBe(307);
      expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    }
  });

  it("rejects tampered or garbage tokens", async () => {
    const good = await token("admin");
    const [h, , s] = good.split(".");
    const forged = `${h}.${Buffer.from(JSON.stringify({ sub: "x", role: "admin", tv: 1 })).toString("base64url")}.${s}`;
    for (const t of [forged, "not-a-jwt", good + "x"]) expect((await request("/travel", { ms_session: t })).status).toBe(307);
  });

  it("sends a signed-out treasure hunt scan to /login with the code to come back to", async () => {
    const res = await request("/hunt/abcDEF12_-xyz0123");
    expect(res.status).toBe(307);
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname).toBe("/login");
    expect(to.searchParams.get("next")).toBe("/hunt/abcDEF12_-xyz0123");
    // Anything else under /hunt (or a malformed code) gets the plain sign-in page.
    for (const p of ["/hunt", "/hunt/x"]) expect(new URL((await request(p)).headers.get("location")!).search).toBe("");
  });

  it("lets /login and /offline through without a session", async () => {
    expect((await request("/login")).headers.get("x-middleware-next")).toBe("1");
    expect((await request("/offline")).headers.get("x-middleware-next")).toBe("1");
  });

  it("lets a valid session through and syncs the UI-only role cookie when missing or wrong", async () => {
    const res = await request("/travel", { ms_session: await token("admin") });
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.cookies.get("ms_role")?.value).toBe("admin");
    expect(res.cookies.get("ms_role")?.httpOnly).toBe(false);

    const wrong = await request("/travel", { ms_session: await token("guest"), ms_role: "admin" });
    expect(wrong.cookies.get("ms_role")?.value).toBe("guest");
  });

  it("does not set any cookie when the role cookie is already right (keeps static pages cacheable)", async () => {
    const res = await request("/travel", { ms_session: await token("guest"), ms_role: "guest" });
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("clears the UI-only role and dates cookies without a valid session", async () => {
    const redirected = await request("/travel", { ms_role: "admin", ms_dates: "December%208%20%E2%80%93%2010%2C%202026" });
    expect(redirected.status).toBe(307);
    expect(redirected.cookies.get("ms_dates")?.value).toBe("");
    expect(redirected.cookies.get("ms_role")?.value).toBe("");
    expect((await request("/transport", { ms_stay: "resort" })).cookies.get("ms_stay")?.value).toBe("");

    const login = await request("/login", { ms_dates: "x" });
    expect(login.headers.get("x-middleware-next")).toBe("1");
    expect(login.cookies.get("ms_dates")?.value).toBe("");
    expect((await request("/login")).headers.get("set-cookie")).toBeNull();
  });

  it("leaves the dates cookie alone for a valid session (the server keeps it current)", async () => {
    const res = await request("/travel", { ms_session: await token("guest"), ms_role: "guest", ms_dates: "x", ms_stay: "resort" });
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("matcher skips API routes, Next internals and files", () => {
    const re = new RegExp(`^${config.matcher[0]}$`);
    for (const p of ["/", "/travel", "/admin", "/calendar/x", "/login"]) expect(re.test(p), p).toBe(true);
    for (const p of ["/api/me", "/_next/static/a.js", "/sw.js", "/manifest.webmanifest", "/icons/icon-192.png", "/images/a.jpg"])
      expect(re.test(p), p).toBe(false);
  });
});
