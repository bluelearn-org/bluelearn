import { Link, useRouterState } from "@tanstack/react-router";
import { Bell, Palette, Settings, User } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";

const items = [
  {
    label: "Account",
    to: "/settings/account",
    icon: Settings,
  },
  {
    label: "Public Profile",
    to: "/settings/profile",
    icon: User,
  },
  {
    label: "Appearance",
    to: "/settings/appearance",
    icon: Palette,
  },
  {
    label: "Notifications",
    to: "/settings/notifications",
    icon: Bell,
  },
] as const;

export const SettingsTabs = () => {
  const navRef = useRef<HTMLElement>(null);
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  useLayoutEffect(() => {
    const nav = navRef.current;
    const activeTab = nav?.querySelector('a[aria-current="page"]');

    if (!nav || !activeTab) return;

    const { paddingLeft, paddingRight } = getComputedStyle(nav);
    const row = nav.getBoundingClientRect();
    const tab = activeTab.getBoundingClientRect();
    const leftEdge = row.left + Number.parseFloat(paddingLeft);
    const rightEdge = row.right - Number.parseFloat(paddingRight);

    if (tab.left < leftEdge) {
      nav.scrollBy({ left: tab.left - leftEdge, behavior: "instant" });
    } else if (tab.right > rightEdge) {
      nav.scrollBy({ left: tab.right - rightEdge, behavior: "instant" });
    }
  }, [pathname]);

  return (
    <nav
      ref={navRef}
      data-demo-workspace-tabs
      aria-label="Settings"
      className="-mx-4 mb-6 overflow-x-auto border-b px-4 sm:-mx-8 sm:px-8 lg:-mx-16 lg:px-16"
    >
      <ul className="flex w-max items-center gap-6">
        {items.map((item) => (
          <li key={item.to}>
            <Link
              to={item.to}
              activeOptions={{ exact: true, includeSearch: false }}
              className={cn(
                "data-label flex min-h-11 items-center gap-2 border-b-2 border-transparent py-3 whitespace-nowrap transition-colors hover:text-foreground",
                "aria-[current=page]:border-primary aria-[current=page]:font-bold aria-[current=page]:text-primary"
              )}
            >
              <item.icon aria-hidden="true" className="h-4 w-4" />
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
};
