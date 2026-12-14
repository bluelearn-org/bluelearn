import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, ListTree } from "lucide-react";
import type { ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

type ReadingSidebarProps = {
  title: string;
  currentTitle: string;
  items: Array<{ id: string }>;
  current: number;
  actions?: ReactNode;
  children: ReactNode;
  onSelect?: (id: string) => void;
};

export function ReadingSidebar({
  title,
  currentTitle,
  items,
  current,
  actions,
  children,
  onSelect,
}: ReadingSidebarProps) {
  const isPath = !!onSelect;
  const label = isPath ? "Learning path" : "Contents";
  const position =
    current < 0 ? items.length : `${current + 1} / ${items.length}`;
  const [open, setOpen] = useState(false);
  const rail = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const desktop = window.matchMedia("(min-width: 48rem)");
    const close = () => setOpen(false);
    desktop.addEventListener("change", close);

    return () => desktop.removeEventListener("change", close);
  }, [open]);

  useEffect(() => {
    const sidebar = open ? sheet.current : rail.current;

    if (
      !sidebar?.clientHeight ||
      (!isPath && sidebar.matches(":focus-within, :hover"))
    )
      return;

    const link = sidebar.querySelector('[aria-current="location"]');

    if (!link) return;

    const bounds = sidebar.getBoundingClientRect();
    const heading = sidebar.querySelector<HTMLElement>("[data-path-heading]");
    const top = bounds.top + (heading?.offsetHeight ?? 0);
    const row = (link.closest("li") ?? link).getBoundingClientRect();

    if (row.top < top || row.bottom > bounds.bottom) {
      sidebar.scrollBy({
        top:
          row.top - top - Math.max(0, (bounds.bottom - top - row.height) / 2),
      });
    }
  }, [current, open, isPath]);

  return (
    <>
      <aside
        ref={rail}
        data-demo-sidebar="guide"
        className="hidden md:sticky md:block md:self-start md:overflow-y-auto"
      >
        {actions}
        {children}
      </aside>

      {items.length > 0 && (
        <Sheet open={open} onOpenChange={setOpen}>
          <nav
            aria-label={isPath ? "Objective steps" : "Guide sections"}
            data-guide-dock
            className="sticky bottom-0 z-40 order-last flex items-center bg-background px-3 pb-[env(safe-area-inset-bottom)] md:hidden"
          >
            <SheetTrigger className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left">
              <ListTree className="size-5 shrink-0 text-primary" />
              <span className="min-w-0">
                <span
                  data-guide-position
                  className="block text-xs text-muted-foreground tabular-nums"
                >
                  {label} · {position}
                </span>
                <span className="block truncate text-sm font-semibold">
                  {currentTitle}
                </span>
              </span>
            </SheetTrigger>
            {([-1, 1] as const).map((step) => {
              const next = current + step;
              const target = next >= 0 ? items.at(next) : undefined;
              const Icon = step < 0 ? ChevronUp : ChevronDown;

              const direction = step < 0 ? "Previous" : "Next";
              const icon = <Icon aria-hidden className="size-5" />;

              if (onSelect) {
                return (
                  <button
                    key={step}
                    type="button"
                    aria-label={direction + " step"}
                    disabled={!target}
                    onClick={() => target && onSelect(target.id)}
                    className="grid size-11 shrink-0 place-items-center disabled:opacity-30"
                  >
                    {icon}
                  </button>
                );
              }

              return (
                <a
                  key={step}
                  href={target ? `#${target.id}` : undefined}
                  aria-disabled={!target}
                  aria-label={direction + " section"}
                  className="grid size-11 shrink-0 place-items-center aria-disabled:opacity-30"
                >
                  {icon}
                </a>
              );
            })}
          </nav>
          <SheetContent
            side="bottom"
            aria-describedby={undefined}
            className="max-h-[85dvh] gap-0 pb-[env(safe-area-inset-bottom)]"
            onOpenAutoFocus={(event) => {
              const active = sheet.current?.querySelector<HTMLElement>(
                '[aria-current="location"]'
              );

              if (active) {
                event.preventDefault();
                active.focus();
              }
            }}
          >
            <SheetTitle className="shrink-0 truncate py-5 pr-16 pl-5">
              {title}
            </SheetTitle>
            <div
              ref={sheet}
              data-guide-sheet
              className="overflow-y-auto overscroll-contain px-5 pb-4"
              onClick={(event) => {
                if (
                  event.target instanceof Element &&
                  event.target.closest("a")
                )
                  setOpen(false);
              }}
            >
              {children}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}
