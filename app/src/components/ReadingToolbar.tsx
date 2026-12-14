import { Link } from "@tanstack/react-router";
import { ChevronRight, House } from "lucide-react";

import type { ReactNode } from "react";
import type { Breadcrumb } from "@/lib/breadcrumbs";
import { UserIdentity } from "@/components/UserIdentity";

export function ReadingBreadcrumbs({ crumbs }: { crumbs: Array<Breadcrumb> }) {
  return (
    <nav
      aria-label="Breadcrumb"
      data-reading-breadcrumbs
      className="mb-flow max-w-full min-w-0 text-muted-foreground"
    >
      <ol className="flex items-center gap-lead">
        {crumbs.map((crumb, index) => (
          <li
            key={crumb.path ?? crumb.label}
            className="flex min-w-0 items-center gap-lead first:shrink-0"
          >
            {index > 0 && (
              <ChevronRight aria-hidden className="size-[1em] shrink-0" />
            )}
            {crumb.path ? (
              <Link
                to={crumb.path}
                search={crumb.search}
                hash={crumb.hash}
                aria-label={crumb.label}
                className="flex min-h-8 min-w-0 items-center hover:text-primary"
              >
                {index === 0 ? (
                  <House aria-hidden className="size-[1.125em]" />
                ) : (
                  <span className="truncate" title={crumb.label}>
                    {crumb.label}
                  </span>
                )}
              </Link>
            ) : (
              <span
                aria-current="page"
                className="truncate font-medium text-foreground"
                title={crumb.label}
              >
                {crumb.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

type ReadingToolbarProps = {
  username: string | null;
  userId?: string | null;
  children?: ReactNode;
};

export function ReadingToolbar({
  username,
  userId,
  children,
}: ReadingToolbarProps) {
  if (!username && !children) return null;

  const identity = username && <UserIdentity id={userId} username={username} />;

  return (
    <div
      data-reading-toolbar
      className="flex flex-wrap items-center justify-between gap-x-item gap-y-lead"
    >
      {username && userId ? (
        <Link
          to="/profile/$username"
          params={{ username }}
          className="flex min-h-11 min-w-0 items-center rounded-md text-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
        >
          {identity}
        </Link>
      ) : (
        identity
      )}
      {children && (
        <div className="flex max-w-full flex-wrap items-center gap-2 max-md:w-full">
          {children}
        </div>
      )}
    </div>
  );
}
