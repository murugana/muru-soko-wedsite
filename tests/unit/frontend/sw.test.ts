// @vitest-environment node
/**
 * public/sw.js — executed in a sandbox with a fake ServiceWorkerGlobalScope (self, caches, clients, fetch),
 * then driven by dispatching install / activate / fetch / push / notificationclick events.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const SOURCE = fs.readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");
const ORIGIN = "https://wedding.test";

class FakeCache {
  store = new Map<string, Response>();
  async match(req: Request | string) {
    const r = this.store.get(typeof req === "string" ? new URL(req, ORIGIN).href : req.url);
    return r ? r.clone() : undefined;
  }
  async put(req: Request | string, res: Response) {
    this.store.set(typeof req === "string" ? new URL(req, ORIGIN).href : req.url, res);
  }
  async add(req: Request | string) {
    const url = typeof req === "string" ? new URL(req, ORIGIN).href : req.url;
    this.store.set(url, new Response(`cached:${new URL(url).pathname}`));
  }
}

interface WindowClientLike {
  url: string;
  focus: ReturnType<typeof vi.fn>;
  navigate: ReturnType<typeof vi.fn>;
}

function loadWorker({ dev = false, windows = [] as WindowClientLike[] } = {}) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const caches = new Map<string, FakeCache>();
  const cacheStorage = {
    open: vi.fn(async (name: string) => {
      if (!caches.has(name)) caches.set(name, new FakeCache());
      return caches.get(name)!;
    }),
    keys: vi.fn(async () => [...caches.keys()]),
    delete: vi.fn(async (name: string) => caches.delete(name)),
  };
  const self = {
    location: { href: `${ORIGIN}/sw.js${dev ? "?dev=1" : ""}`, origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      listeners[type] = fn;
    },
    skipWaiting: vi.fn(async () => {}),
    registration: { showNotification: vi.fn(async () => {}) },
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async () => null),
    },
  };
  const fetchMock = vi.fn(async (_req: Request) => new Response("network", { status: 200 }));
  // Like in a real worker, relative Request URLs resolve against the worker's location.
  class WorkerRequest extends Request {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(typeof input === "string" ? new URL(input, ORIGIN).href : input, init);
    }
  }
  const sandbox = { self, caches: cacheStorage, fetch: fetchMock, URL, Request: WorkerRequest, Response, console };
  vm.runInNewContext(SOURCE, sandbox, { filename: "sw.js" });

  /** Dispatch an event; resolves with whatever was passed to waitUntil / respondWith. */
  async function dispatch(type: string, init: Record<string, unknown> = {}) {
    let waited: Promise<unknown> | undefined;
    let responded: Promise<Response> | undefined;
    const event = {
      ...init,
      waitUntil: (p: Promise<unknown>) => {
        waited = p;
      },
      respondWith: (p: Promise<Response> | Response) => {
        responded = Promise.resolve(p);
      },
    };
    listeners[type](event);
    return { waited: await waited, response: responded ? await responded : undefined, responded: Boolean(responded) };
  }
  return { self, caches, cacheStorage, fetchMock, dispatch, listeners };
}

const pushEvent = (data: unknown) => ({
  data:
    data === undefined
      ? null
      : {
          json: () => (typeof data === "string" ? JSON.parse(data) : data),
          text: () => (typeof data === "string" ? data : JSON.stringify(data)),
        },
});

describe("sw.js push", () => {
  it("shows the payload as a notification with icon, badge, tag and url", async () => {
    const w = loadWorker();
    await w.dispatch("push", pushEvent({ title: "Reminder: Muhurtham", body: "Starts in 30 min", url: "/#event-muhurtham", tag: "reminder-1" }));
    expect(w.self.registration.showNotification).toHaveBeenCalledWith("Reminder: Muhurtham", {
      body: "Starts in 30 min",
      tag: "reminder-1",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-72.png",
      data: { url: "/#event-muhurtham" },
    });
  });

  it("falls back to the site name and the text body for non-JSON payloads", async () => {
    const w = loadWorker();
    await w.dispatch("push", pushEvent("plain text hello"));
    expect(w.self.registration.showNotification).toHaveBeenCalledWith(
      "Muru & Soko",
      expect.objectContaining({ body: "plain text hello", data: { url: "/" } }),
    );
  });

  it("handles a push without data", async () => {
    const w = loadWorker();
    await w.dispatch("push", pushEvent(undefined));
    expect(w.self.registration.showNotification).toHaveBeenCalledWith("Muru & Soko", expect.objectContaining({ body: "", data: { url: "/" } }));
  });
});

describe("sw.js notificationclick", () => {
  const click = (url?: string) => {
    const close = vi.fn();
    return { close, event: { notification: { close, data: url === undefined ? undefined : { url } } } };
  };
  const win = (url: string): WindowClientLike => ({ url, focus: vi.fn(async () => undefined), navigate: vi.fn(async () => undefined) });

  it("focuses a window already showing the target", async () => {
    const exact = win(`${ORIGIN}/notifications`);
    const w = loadWorker({ windows: [win(`${ORIGIN}/`), exact] });
    const { close, event } = click("/notifications");
    await w.dispatch("notificationclick", event);
    expect(close).toHaveBeenCalled();
    expect(exact.focus).toHaveBeenCalled();
    expect(w.self.clients.openWindow).not.toHaveBeenCalled();
  });

  it("otherwise focuses a same-origin window and navigates it", async () => {
    const other = win(`${ORIGIN}/travel`);
    const w = loadWorker({ windows: [win("https://elsewhere.test/"), other] });
    await w.dispatch("notificationclick", click("/#event-reception").event);
    expect(other.focus).toHaveBeenCalled();
    expect(other.navigate).toHaveBeenCalledWith(`${ORIGIN}/#event-reception`);
  });

  it("opens a new window when the app isn't open (default url /)", async () => {
    const w = loadWorker();
    await w.dispatch("notificationclick", click(undefined).event);
    expect(w.self.clients.openWindow).toHaveBeenCalledWith(`${ORIGIN}/`);
  });
});

describe("sw.js lifecycle + offline", () => {
  it("install precaches /offline and skips waiting; activate drops old ms-* caches and claims", async () => {
    const w = loadWorker();
    await w.dispatch("install");
    expect(w.self.skipWaiting).toHaveBeenCalled();
    expect(await (await w.cacheStorage.open("ms-pages-v1")).match(`${ORIGIN}/offline`)).toBeTruthy();
    await w.cacheStorage.open("ms-static-v0");
    await w.cacheStorage.open("other-lib-cache");
    await w.dispatch("activate");
    const keys = await w.cacheStorage.keys();
    expect(keys).toContain("ms-pages-v1");
    expect(keys).toContain("other-lib-cache");
    expect(keys).not.toContain("ms-static-v0");
    expect(w.self.clients.claim).toHaveBeenCalled();
  });

  it("static assets are cache-first", async () => {
    const w = loadWorker();
    const req = new Request(`${ORIGIN}/_next/static/chunks/app.js`);
    const first = await w.dispatch("fetch", { request: req });
    expect(await first.response!.text()).toBe("network");
    await new Promise((r) => setTimeout(r, 0)); // cache.put is fire-and-forget
    w.fetchMock.mockClear();
    const second = await w.dispatch("fetch", { request: new Request(req.url) });
    expect(await second.response!.text()).toBe("network");
    expect(w.fetchMock).not.toHaveBeenCalled();
  });

  it("navigations are network-first, then the cached page, then /offline", async () => {
    const w = loadWorker();
    await w.dispatch("install");
    const nav = (p: string) => ({ request: Object.defineProperty(new Request(`${ORIGIN}${p}`), "mode", { value: "navigate" }) });
    w.fetchMock.mockImplementationOnce(async () => Object.defineProperty(new Response("home v1"), "type", { value: "basic" }));
    expect(await (await w.dispatch("fetch", nav("/"))).response!.text()).toBe("home v1");
    await new Promise((r) => setTimeout(r, 0));

    w.fetchMock.mockRejectedValue(new TypeError("offline"));
    expect(await (await w.dispatch("fetch", nav("/"))).response!.text()).toBe("home v1");
    expect(await (await w.dispatch("fetch", nav("/never-seen"))).response!.text()).toBe("cached:/offline");
  });

  it("does not intercept API, calendar, cross-origin or non-GET requests", async () => {
    const w = loadWorker();
    for (const request of [
      new Request(`${ORIGIN}/api/events`),
      new Request(`${ORIGIN}/calendar/all`),
      new Request("https://cdn.example/x.js"),
      new Request(`${ORIGIN}/_next/static/a.js`, { method: "POST", body: "x" }),
    ]) {
      expect((await w.dispatch("fetch", { request })).responded).toBe(false);
    }
  });

  it("dev mode (?dev=1) caches nothing", async () => {
    const w = loadWorker({ dev: true });
    await w.dispatch("install");
    expect(w.cacheStorage.open).not.toHaveBeenCalled();
    expect((await w.dispatch("fetch", { request: new Request(`${ORIGIN}/_next/static/a.js`) })).responded).toBe(false);
  });
});
