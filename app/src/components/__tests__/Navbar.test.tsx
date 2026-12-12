// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { Navbar } from "@/components/Navbar";

const { useAuth, signOut, navigate } = vi.hoisted(() => ({
  useAuth: vi.fn(),
  signOut: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("@/lib/authContext", () => ({ useAuth }));
vi.mock("@/lib/auth", () => ({ signOut }));
vi.mock("@/components/notifications/NotificationBell", () => ({
  NotificationBell: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  Link: ({
    children,
    to,
    params,
  }: {
    children: ReactNode;
    to: string;
    params?: { username: string };
  }) => (
    <a
      href={params ? to.replace("$username", params.username) : to}
      onClick={(event) => event.preventDefault()}
    >
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function openMenu(roles: Array<string>, username: string | null) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  useAuth.mockReturnValue({
    session: {},
    roles,
    currentProfile: username ? { username } : null,
  });
  render(<Navbar />);
  fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));

  return within(screen.getByRole("dialog", { name: "Navigation" }));
}

describe("mobile navigation", () => {
  it("opens the signed-in reader's own profile and dismisses the drawer", () => {
    const menu = openMenu([], "mira");
    const profile = menu.getByRole("link", { name: /Profile/ });

    expect(profile.getAttribute("href")).toBe("/profile/mira");
    expect(
      menu.getByRole("link", { name: "Notifications" }).getAttribute("href")
    ).toBe("/notifications");
    expect(menu.queryByRole("navigation", { name: "Staff" })).toBeNull();
    fireEvent.click(profile);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["verifier", false],
    ["lead-verifier", true],
    ["admin", true],
  ] as const)("gives %s the correct tools", (role, dashboard) => {
    const menu = openMenu([role], "mira");

    expect(
      menu.getByRole("link", { name: "Review Queue" }).getAttribute("href")
    ).toBe("/review");
    expect(Boolean(menu.queryByRole("link", { name: "Dashboard" }))).toBe(
      dashboard
    );
  });

  it("keeps settings and sign out available while the profile is unavailable", async () => {
    const menu = openMenu([], null);

    expect(menu.queryByRole("link", { name: /Profile/ })).toBeNull();
    expect(
      menu.getByRole("link", { name: "Settings" }).getAttribute("href")
    ).toBe("/settings");
    fireEvent.click(menu.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(signOut).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith({ to: "/" });
  });
});
