import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EnableNotifications } from "@/components/EnableNotifications";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";

interface Env {
  permission?: NotificationPermission;
  request?: NotificationPermission;
  existing?: boolean;
  ua?: string;
}

function setup(env: Env = {}) {
  const sub = { toJSON: () => ({ endpoint: "https://push.example/abc", keys: { p256dh: "k", auth: "a" } }) };
  const pushManager = {
    getSubscription: vi.fn().mockResolvedValue(env.existing ? sub : null),
    subscribe: vi.fn().mockResolvedValue(sub),
  };
  const registration = { pushManager };
  const serviceWorker = {
    getRegistration: vi.fn().mockResolvedValue(registration),
    register: vi.fn().mockResolvedValue(registration),
    ready: Promise.resolve(registration),
  };
  const Notification = Object.assign(function () {}, {
    permission: env.permission ?? "default",
    requestPermission: vi.fn().mockResolvedValue(env.request ?? "granted"),
  });
  vi.stubGlobal("Notification", Notification);
  vi.stubGlobal("PushManager", function () {});
  Object.defineProperty(window.navigator, "serviceWorker", { value: serviceWorker, configurable: true });
  Object.defineProperty(window.navigator, "userAgent", { value: env.ua ?? ANDROID, configurable: true });
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === "/api/push/vapid-public-key") return new Response(JSON.stringify({ key: "AQID" }), { status: 200 });
    return new Response(null, { status: 201 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { pushManager, serviceWorker, Notification, fetchMock };
}

afterEach(() => {
  vi.unstubAllGlobals();
  // jsdom navigator props we defined
  delete (window.navigator as unknown as Record<string, unknown>).serviceWorker;
  delete (window.navigator as unknown as Record<string, unknown>).userAgent;
});

describe("<EnableNotifications>", () => {
  it("is unsupported without push APIs", async () => {
    render(<EnableNotifications />);
    await waitFor(() => expect(screen.getByTestId("enable-notifications")).toHaveAttribute("data-state", "unsupported"));
  });

  it("shows the Add to Home Screen hint on iOS Safari", async () => {
    setup({ ua: IPHONE });
    render(<EnableNotifications />);
    await waitFor(() => expect(screen.getByTestId("enable-notifications")).toHaveAttribute("data-state", "ios-needs-install"));
    expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /enable notifications/i })).not.toBeInTheDocument();
  });

  it("shows blocked state", async () => {
    setup({ permission: "denied" });
    render(<EnableNotifications />);
    await waitFor(() => expect(screen.getByTestId("enable-notifications")).toHaveAttribute("data-state", "blocked"));
  });

  it("shows enabled when already subscribed and re-syncs the subscription", async () => {
    const { fetchMock } = setup({ permission: "granted", existing: true });
    render(<EnableNotifications />);
    await waitFor(() => expect(screen.getByTestId("enable-notifications")).toHaveAttribute("data-state", "enabled"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/push/subscribe", expect.objectContaining({ method: "POST" })));
  });

  it("only asks for permission on tap, then subscribes and registers with the server", async () => {
    const { Notification, pushManager, fetchMock } = setup();
    render(<EnableNotifications />);
    const button = await screen.findByRole("button", { name: /enable notifications/i });
    expect(Notification.requestPermission).not.toHaveBeenCalled();
    await userEvent.setup().click(button);
    await waitFor(() => expect(screen.getByTestId("enable-notifications")).toHaveAttribute("data-state", "enabled"));
    expect(Notification.requestPermission).toHaveBeenCalledTimes(1);
    const opts = pushManager.subscribe.mock.calls[0][0];
    expect(opts.userVisibleOnly).toBe(true);
    expect(Array.from(opts.applicationServerKey as Uint8Array)).toEqual([1, 2, 3]);
    const call = fetchMock.mock.calls.find(([u]) => u === "/api/push/subscribe")!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({
      subscription: { endpoint: "https://push.example/abc", keys: { p256dh: "k", auth: "a" } },
    });
  });

  it("goes to blocked if the user denies", async () => {
    const { pushManager } = setup({ request: "denied" });
    render(<EnableNotifications />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /enable notifications/i }));
    await waitFor(() => expect(screen.getByTestId("enable-notifications")).toHaveAttribute("data-state", "blocked"));
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  it("shows an error when the server has no VAPID key", async () => {
    const env = setup();
    env.fetchMock.mockImplementation(async () => new Response(JSON.stringify({ key: null }), { status: 200 }));
    render(<EnableNotifications />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /enable notifications/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/aren't set up/i);
  });

  it("offers an install button after beforeinstallprompt", async () => {
    setup();
    render(<EnableNotifications />);
    await screen.findByRole("button", { name: /enable notifications/i });
    const prompt = vi.fn().mockResolvedValue(undefined);
    const evt = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: "accepted" }),
    });
    window.dispatchEvent(evt);
    const install = await screen.findByRole("button", { name: /install the app/i });
    await userEvent.setup().click(install);
    expect(prompt).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("button", { name: /install the app/i })).not.toBeInTheDocument());
  });
});
