import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Menu } from "@/components/Menu";
import { nav, resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

const links = [
  { href: "/travel", label: "Getting There" },
  { href: "/accommodation", label: "Accommodation" },
];

beforeEach(() => resetNav());
afterEach(() => vi.unstubAllGlobals());

describe("<Menu>", () => {
  it("opens and closes with the button, toggling aria-expanded", async () => {
    const user = userEvent.setup();
    render(<Menu links={links} isAdmin={false} coupleNames="Muru & Soko" />);
    const button = screen.getByTestId("menu-button");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("menu-panel")).not.toBeInTheDocument();
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByTestId("menu-panel");
    expect(panel).toHaveAttribute("role", "dialog");
    expect(screen.getByRole("link", { name: /Getting There/ })).toHaveAttribute("href", "/travel");
    expect(screen.getByRole("link", { name: /Notifications/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close menu" }));
    expect(screen.queryByTestId("menu-panel")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("closes on Escape and returns focus", async () => {
    const user = userEvent.setup();
    render(<Menu links={links} isAdmin={false} coupleNames="Muru & Soko" />);
    await user.click(screen.getByTestId("menu-button"));
    expect(screen.getByTestId("menu-panel")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("menu-panel")).not.toBeInTheDocument();
    expect(screen.getByTestId("menu-button")).toHaveFocus();
  });

  it("traps focus inside the panel", async () => {
    const user = userEvent.setup();
    render(<Menu links={links} isAdmin={false} coupleNames="Muru & Soko" />);
    await user.click(screen.getByTestId("menu-button"));
    const close = screen.getByRole("button", { name: "Close menu" });
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Log out" })).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
  });

  it("shows Admin only for admins", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Menu links={links} isAdmin={false} coupleNames="M" />);
    await user.click(screen.getByTestId("menu-button"));
    expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
    unmount();
    render(<Menu links={links} isAdmin coupleNames="M" />);
    await user.click(screen.getByTestId("menu-button"));
    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute("href", "/admin");
  });

  it("marks the current page", async () => {
    nav.pathname = "/travel";
    const user = userEvent.setup();
    render(<Menu links={links} isAdmin={false} coupleNames="M" />);
    await user.click(screen.getByTestId("menu-button"));
    expect(screen.getByRole("link", { name: /Getting There/ })).toHaveAttribute("aria-current", "page");
  });

  it("logs out via the API and goes to /login", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<Menu links={links} isAdmin={false} coupleNames="M" />);
    await user.click(screen.getByTestId("menu-button"));
    await user.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login"));
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", { method: "POST" });
  });

  it("clears cached personalised pages (but not static assets) on logout", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    const deleted: string[] = [];
    vi.stubGlobal("caches", {
      keys: vi.fn().mockResolvedValue(["ms-pages-v3", "ms-static-v3", "other-cache"]),
      delete: vi.fn(async (k: string) => {
        deleted.push(k);
        return true;
      }),
    });
    const user = userEvent.setup();
    render(<Menu links={links} isAdmin={false} coupleNames="M" />);
    await user.click(screen.getByTestId("menu-button"));
    await user.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login"));
    expect(deleted).toEqual(["ms-pages-v3"]);
  });

  it("without an isAdmin prop, shows Admin only when the UI role cookie says admin (static pages)", async () => {
    const user = userEvent.setup();
    document.cookie = "ms_role=admin; path=/";
    const { unmount } = render(<Menu links={links} coupleNames="M" />);
    await user.click(screen.getByTestId("menu-button"));
    expect(await screen.findByRole("link", { name: /Admin/ })).toHaveAttribute("href", "/admin");
    unmount();

    document.cookie = "ms_role=guest; path=/";
    render(<Menu links={links} coupleNames="M" />);
    await user.click(screen.getByTestId("menu-button"));
    expect(screen.queryByRole("link", { name: /Admin/ })).not.toBeInTheDocument();
    document.cookie = "ms_role=; path=/; max-age=0";
  });
});
