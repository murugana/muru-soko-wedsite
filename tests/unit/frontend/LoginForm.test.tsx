import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LoginForm } from "@/components/LoginForm";
import { nav, resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

const fetchMock = vi.fn();

beforeEach(() => {
  resetNav();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

async function fill(lastName: string, digits: string) {
  const user = userEvent.setup();
  if (lastName) await user.type(screen.getByLabelText("Last name"), lastName);
  if (digits) await user.type(screen.getByLabelText(/last 4 digits/i), digits);
  await user.click(screen.getByRole("button", { name: "Enter" }));
}

describe("<LoginForm>", () => {
  it("has the right input attributes for the phone digits", () => {
    render(<LoginForm />);
    const digits = screen.getByLabelText(/last 4 digits/i);
    expect(digits).toHaveAttribute("inputmode", "numeric");
    expect(digits).toHaveAttribute("maxlength", "4");
    expect(digits).toHaveAttribute("autocomplete", "off");
  });

  it("validates before calling the API", async () => {
    render(<LoginForm />);
    await fill("", "12");
    expect(screen.getByText("Please enter your last name.")).toBeInTheDocument();
    expect(screen.getByText("Please enter exactly 4 digits.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("strips non-digits and caps at 4", async () => {
    render(<LoginForm />);
    const user = userEvent.setup();
    const input = screen.getByLabelText(/last 4 digits/i);
    await user.type(input, "1a2-3 45");
    expect(input).toHaveValue("1234");
  });

  it.each([
    [401, /couldn't find a guest/i],
    [429, /too many attempts/i],
    [500, /something went wrong/i],
  ])("shows a friendly error for %i", async (status, message) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "x" }), { status }));
    render(<LoginForm />);
    await fill("Guest", "0000");
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("shows a network error", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<LoginForm />);
    await fill("Guest", "0000");
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't reach the server/i);
  });

  it("posts trimmed credentials and goes home on success", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ guest: {} }), { status: 200 }));
    render(<LoginForm />);
    await fill("  Guest ", "0000");
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/"));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/auth/login");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ lastName: "Guest", phoneLast4: "0000" });
  });
});
