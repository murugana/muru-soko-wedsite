import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LoginForm } from "@/components/LoginForm";
import { nav, resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

/** A tiny fake of POST /api/auth/login following the contract in docs/ARCHITECTURE.md. */
function fakeApi() {
  let failures = 0;
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== "/api/auth/login" || init?.method !== "POST") return new Response(null, { status: 404 });
    const { lastName, phoneLast4 } = JSON.parse(String(init.body));
    if (failures >= 3) return new Response(JSON.stringify({ error: "Too many attempts" }), { status: 429 });
    if (String(lastName).toLowerCase() === "guest" && phoneLast4 === "0000") {
      return new Response(JSON.stringify({ guest: { firstName: "Test" } }), { status: 200 });
    }
    failures += 1;
    return new Response(JSON.stringify({ error: "No match" }), { status: 401 });
  });
}

beforeEach(() => resetNav());
afterEach(() => vi.unstubAllGlobals());

describe("login flow", () => {
  it("recovers from a typo and then navigates home", async () => {
    vi.stubGlobal("fetch", fakeApi());
    const user = userEvent.setup();
    render(<LoginForm />);
    await user.type(screen.getByLabelText("Last name"), "Guset");
    await user.type(screen.getByLabelText(/last 4 digits/i), "0000");
    await user.click(screen.getByRole("button", { name: "Enter" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't find/i);
    expect(nav.replace).not.toHaveBeenCalled();

    const last = screen.getByLabelText("Last name");
    await user.clear(last);
    await user.type(last, "guest");
    await user.click(screen.getByRole("button", { name: "Enter" }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/"));
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("shows the rate-limit message after repeated failures", async () => {
    vi.stubGlobal("fetch", fakeApi());
    const user = userEvent.setup();
    render(<LoginForm />);
    await user.type(screen.getByLabelText("Last name"), "Nobody");
    await user.type(screen.getByLabelText(/last 4 digits/i), "1111");
    for (let i = 0; i < 4; i++) {
      await user.click(screen.getByRole("button", { name: "Enter" }));
      await screen.findByRole("alert");
    }
    expect(screen.getByRole("alert")).toHaveTextContent(/too many attempts/i);
  });

  it("disables the button while submitting", async () => {
    let resolve!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (resolve = r))));
    const user = userEvent.setup();
    render(<LoginForm />);
    await user.type(screen.getByLabelText("Last name"), "Guest");
    await user.type(screen.getByLabelText(/last 4 digits/i), "0000");
    await user.click(screen.getByRole("button", { name: "Enter" }));
    expect(screen.getByRole("button", { name: /opening/i })).toBeDisabled();
    resolve(new Response("{}", { status: 200 }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/"));
  });
});
