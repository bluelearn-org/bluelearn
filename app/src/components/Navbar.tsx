import {
  Bell,
  BookOpen,
  ClipboardCheck,
  Compass,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquarePlus,
  Route as PathIcon,
  PencilLine,
  Search,
  Settings,
  ShieldCogCorner,
  User,
  X,
} from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";

import { useAuth } from "@/lib/authContext";
import { signOut } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Logo } from "@/components/Logo";
import { NotificationBell } from "@/components/notifications/NotificationBell";

const navItems = [
  { label: "Browse", to: "/browse", icon: Compass },
  { label: "Subjects", to: "/subjects", icon: BookOpen },
  { label: "Objectives", to: "/objectives", icon: PathIcon },
  { label: "Requests", to: "/todos", icon: MessageSquarePlus },
];

// Profile isn't here because its link needs the signed-in username.
const profileItems = [{ label: "Settings", to: "/settings", icon: Settings }];

const specialRoleItems: Array<{
  label: string;
  to: string;
  roles: Array<string>;
  icon: LucideIcon;
}> = [
  {
    label: "Review Queue",
    to: "/review",
    icon: ClipboardCheck,
    roles: ["verifier", "lead-verifier", "admin"],
  },
  {
    label: "Dashboard",
    icon: LayoutDashboard,
    to: "/dashboard",
    roles: ["lead-verifier", "admin"],
  },
];

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuToggle = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const { session, roles, currentProfile } = useAuth();
  const navigate = useNavigate();

  const visibleRoleItems = specialRoleItems.filter((item) =>
    item.roles.some((r) => roles.includes(r))
  );

  useEffect(() => {
    const toggle = menuToggle.current;

    if (!mobileOpen || !toggle) return;

    // The two styles switch to desktop navigation at different widths.
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width) setMobileOpen(false);
    });
    observer.observe(toggle);

    return () => observer.disconnect();
  }, [mobileOpen]);

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();

    if (!q) return;

    setMobileOpen(false);
    setQuery("");
    navigate({ to: "/browse", search: { q } });
  }

  async function handleSignOut() {
    await signOut();
    setMobileOpen(false);
    navigate({ to: "/" });
  }

  return (
    <header data-demo-navbar className="sticky top-0 z-50">
      <div
        data-demo-navbar-surface
        className="relative border-b border-border/60 bg-background/20 backdrop-blur-xl"
      >
        <div
          data-demo-navbar-inner
          className="mx-auto flex h-16 max-w-[1280px] items-center justify-between px-6"
        >
          {/* LEFT */}
          <div data-demo-navbar-brand className="flex items-center gap-10">
            <Logo />
            <nav
              data-demo-navbar-nav
              className="hidden items-center gap-6 md:flex"
            >
              {navItems.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className="font-mono text-xs tracking-[0.08em] text-muted-foreground uppercase transition-colors hover:text-foreground"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>

          {/* RIGHT */}
          <div data-demo-navbar-actions className="flex items-center gap-3">
            {/* Desktop search */}
            <form
              onSubmit={handleSearch}
              data-demo-navbar-search
              className="relative hidden w-[280px] lg:block"
            >
              <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search guides, objectives..."
                placeholder="Search guides, objectives..."
                className="h-9 rounded-md border pl-9 text-xs"
              />
            </form>

            {/* Contribute Button */}
            <div className="hidden md:flex">
              <Link to="/contribute" className="btn-cta tracking-[0.08em]">
                Contribute
              </Link>
            </div>

            {visibleRoleItems.length > 0 && (
              <div className="hidden md:block">
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 rounded-md"
                    >
                      <ShieldCogCorner className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>

                  <DropdownMenuContent
                    data-demo-shell-menu
                    align="end"
                    className="w-48 font-mono"
                  >
                    {visibleRoleItems.map((item) => (
                      <DropdownMenuItem key={item.to} asChild>
                        <Link to={item.to} className="text-xs">
                          {item.label}
                        </Link>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}

            {session && <NotificationBell />}

            {session ? (
              /* Desktop Profile Dropdown */
              <div className="hidden md:block">
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 rounded-md"
                    >
                      <User className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>

                  <DropdownMenuContent
                    data-demo-shell-menu
                    align="end"
                    className="w-48 font-mono"
                  >
                    {currentProfile && (
                      <DropdownMenuItem asChild>
                        <Link
                          to="/profile/$username"
                          params={{ username: currentProfile.username }}
                          className="text-xs"
                        >
                          Profile
                        </Link>
                      </DropdownMenuItem>
                    )}

                    {profileItems.map((item) => (
                      <DropdownMenuItem key={item.to} asChild>
                        <Link to={item.to} className="text-xs">
                          {item.label}
                        </Link>
                      </DropdownMenuItem>
                    ))}

                    <DropdownMenuSeparator />

                    <DropdownMenuItem
                      onSelect={handleSignOut}
                      className="text-xs text-destructive"
                    >
                      Sign Out
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : (
              <div className="hidden md:flex">
                <Link to="/login" className="btn-outline">
                  Sign In
                </Link>
              </div>
            )}
          </div>

          <div
            data-demo-navbar-menu-toggle
            className="md:hidden"
            ref={menuToggle}
          >
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Open navigation"
                  className="size-11"
                >
                  <Menu aria-hidden />
                </Button>
              </SheetTrigger>
              <SheetContent
                data-demo-navbar-mobile
                side="right"
                showCloseButton={false}
                aria-describedby={undefined}
                onClick={(event) => {
                  if (
                    event.target instanceof Element &&
                    event.target.closest("a")
                  )
                    setMobileOpen(false);
                }}
              >
                <SheetTitle className="sr-only">Navigation</SheetTitle>
                <div className="flex min-h-16 shrink-0 items-center justify-between">
                  <SheetClose asChild>
                    <Button
                      aria-label="Close navigation"
                      variant="ghost"
                      size="icon"
                      className="order-last size-11"
                    >
                      <X aria-hidden />
                    </Button>
                  </SheetClose>
                  <Link
                    to="/"
                    aria-label="Bluelearn home"
                    className="flex items-center gap-2 text-lg font-semibold"
                  >
                    <img
                      src="/assets/adam/adam-cheeky.webp"
                      className="-ml-1 size-14"
                      alt=""
                    />
                    Bluelearn
                  </Link>
                </div>
                <div data-menu-scroll>
                  <form
                    role="search"
                    onSubmit={handleSearch}
                    className="relative"
                  >
                    <Input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      aria-label="Search guides and objectives"
                      placeholder="Search guides and objectives"
                      enterKeyHint="search"
                      className="h-12 pr-12 pl-3"
                    />
                    <button
                      type="submit"
                      aria-label="Search"
                      className="absolute inset-y-0 right-0 grid w-12 cursor-pointer place-items-center text-muted-foreground hover:text-primary"
                    >
                      <Search size={19} aria-hidden />
                    </button>
                  </form>
                  <nav aria-label="Explore" data-menu-library>
                    {navItems.map(({ label, to, icon: Icon }) => (
                      <Link
                        key={to}
                        to={to}
                        activeOptions={{ includeSearch: false }}
                      >
                        <Icon aria-hidden />
                        {label}
                      </Link>
                    ))}
                    <Link to="/contribute" className="col-span-2">
                      <PencilLine aria-hidden /> Contribute
                    </Link>
                  </nav>
                  {visibleRoleItems.length > 0 && (
                    <nav aria-label="Staff" data-menu-rows>
                      {visibleRoleItems.map(({ label, to, icon: Icon }) => (
                        <Link key={to} to={to}>
                          <Icon aria-hidden /> {label}
                        </Link>
                      ))}
                    </nav>
                  )}
                  {session ? (
                    <nav aria-label="Account" data-menu-rows>
                      {currentProfile && (
                        <Link
                          to="/profile/$username"
                          params={{ username: currentProfile.username }}
                        >
                          <User aria-hidden /> Profile
                          <span className="ml-auto min-w-0 truncate text-muted-foreground">
                            @{currentProfile.username}
                          </span>
                        </Link>
                      )}
                      <Link to="/notifications">
                        <Bell aria-hidden /> Notifications
                      </Link>
                      {profileItems.map(({ label, to, icon: Icon }) => (
                        <Link key={to} to={to}>
                          <Icon aria-hidden /> {label}
                        </Link>
                      ))}
                      <button
                        type="button"
                        onClick={handleSignOut}
                        className="text-destructive"
                      >
                        <LogOut aria-hidden /> Sign out
                      </button>
                    </nav>
                  ) : (
                    <nav
                      aria-label="Account"
                      className="grid grid-cols-2 gap-2 border-t pt-flow"
                    >
                      <Link to="/login" className="btn-outline">
                        Sign in
                      </Link>
                      <Link to="/register" className="btn-cta">
                        Sign up
                      </Link>
                    </nav>
                  )}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </div>
    </header>
  );
}
