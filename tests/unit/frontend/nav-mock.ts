import { vi } from "vitest";

/** Shared next/navigation mock state for component tests. */
export const nav = {
  replace: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  pathname: "/",
};

export function resetNav() {
  nav.replace.mockReset();
  nav.push.mockReset();
  nav.refresh.mockReset();
  nav.pathname = "/";
}

export const navigationMock = () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push, refresh: nav.refresh, back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => nav.pathname,
  redirect: vi.fn(),
  notFound: vi.fn(),
});
