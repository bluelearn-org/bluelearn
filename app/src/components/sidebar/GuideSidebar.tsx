import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, ListTree } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type {
  Guide,
  GuideReference,
  RequestReference,
} from "@bluelearn/schemas";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

type PropTypes = {
  guide: Omit<Guide, "variant_id" | "is_official" | "requests"> & {
    requests?: Array<RequestReference>;
  };
  slug: string;
  sidebarActions?: React.ReactNode;
  reviewSection?: React.ReactNode;
  showPrerequisites?: boolean;
  showFollowUps?: boolean;
};

export const GuideSidebar = ({
  guide,
  slug,
  sidebarActions,
  reviewSection,
  showPrerequisites = true,
  showFollowUps = true,
}: PropTypes) => {
  const { headings, current } = useReadingPosition(guide.body);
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
    const sidebar = rail.current;

    if (!sidebar?.clientHeight || sidebar.matches(":focus-within, :hover"))
      return;

    const link = sidebar.querySelector('[aria-current="location"]');

    if (!link) return;

    const bounds = sidebar.getBoundingClientRect();
    const row = link.getBoundingClientRect();

    if (row.top < bounds.top || row.bottom > bounds.bottom) {
      sidebar.scrollTop += row.top - bounds.top - sidebar.clientHeight / 2;
    }
  }, [current]);

  const requests = guide.requests ?? [];
  const prerequisiteCount = guide.prerequisites.length + requests.length;
  const followUpCount = guide.follow_ups?.length ?? 0;
  const rootLevel = headings.reduce((level, h) => Math.min(level, h.level), 6);
  const position =
    current < 0 ? headings.length : `${current + 1} / ${headings.length}`;

  const sections = (
    <>
      {headings.length > 0 && (
        <CollapsibleSection
          title="Table of Contents"
          detail={position}
          defaultOpen
        >
          <ul data-guide-outline>
            {headings.map((heading, index) => {
              const depth = heading.level - rootLevel;
              const startsGroup =
                depth === 0 || headings[index - 1]?.level > heading.level;

              return (
                <li
                  key={heading.id}
                  data-group-start={startsGroup || undefined}
                >
                  <a
                    href={`#${heading.id}`}
                    aria-current={index === current ? "location" : undefined}
                    className={`block py-1 text-xs text-muted-foreground hover:text-foreground ${indents[depth]}`}
                  >
                    {heading.text}
                  </a>
                </li>
              );
            })}
          </ul>
        </CollapsibleSection>
      )}

      {/* Prerequisites */}
      {showPrerequisites && (
        <CollapsibleSection
          defaultOpen={prerequisiteCount > 0}
          title="Prerequisites"
          detail={prerequisiteCount}
        >
          {prerequisiteCount === 0 ? (
            <p className="pl-3 text-xs text-muted-foreground">None declared</p>
          ) : (
            <ul className="space-y-2">
              {guide.prerequisites.map((prereq: GuideReference) => (
                <li
                  key={prereq.slug}
                  className="cursor-pointer pl-3 text-xs text-muted-foreground hover:text-foreground"
                >
                  <Link
                    to="/guides/$slug"
                    params={{ slug: prereq.slug }}
                    state={{
                      breadcrumbOrigin: {
                        type: "guide",
                        title: guide.title,
                        path: `/guides/${slug}`,
                      },
                    }}
                  >
                    {prereq.title}
                  </Link>
                </li>
              ))}

              {/* No guide exists yet, so open the contribution flow seeded with the todo. */}
              {requests.map((todo: RequestReference) => (
                <li
                  key={todo.id}
                  className="pl-3 text-xs text-muted-foreground hover:text-foreground"
                  title={todo.summary}
                >
                  <Link
                    to="/contribute"
                    search={{
                      todoTitle: todo.title,
                      todoSummary: todo.summary,
                      todos: todo.id,
                    }}
                    className="flex items-center gap-2"
                  >
                    <span className="min-w-0 break-words">{todo.title}</span>
                    <Badge
                      variant="outline"
                      className="border-transparent bg-brand-bright-blue/15 font-mono tracking-[0.06em] text-brand-dark-navy uppercase dark:text-brand-bright-blue"
                    >
                      Todo
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CollapsibleSection>
      )}

      {/* Follow Ups */}
      {showFollowUps && (
        <CollapsibleSection
          defaultOpen={followUpCount > 0}
          title="Follow Up Guides"
          detail={followUpCount}
        >
          {(guide.follow_ups ?? []).length === 0 ? (
            <p className="pl-3 text-xs text-muted-foreground">None declared</p>
          ) : (
            <ul className="space-y-2">
              {(guide.follow_ups ?? []).map((follow_up: GuideReference) => (
                <li
                  key={follow_up.slug}
                  className="cursor-pointer pl-3 text-xs text-muted-foreground hover:text-foreground"
                >
                  <Link
                    to="/guides/$slug"
                    params={{ slug: follow_up.slug }}
                    state={{
                      breadcrumbOrigin: {
                        type: "guide",
                        title: guide.title,
                        path: `/guides/${slug}`,
                      },
                    }}
                  >
                    {follow_up.title}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CollapsibleSection>
      )}

      {reviewSection}
    </>
  );

  return (
    <>
      <aside
        ref={rail}
        data-demo-sidebar="guide"
        className="hidden px-6 py-6 md:sticky md:top-[65px] md:block md:h-[calc(100vh-65px)] md:self-start md:overflow-y-auto md:border-r"
      >
        {sidebarActions}
        {sections}
      </aside>

      {headings.length > 0 && (
        <Sheet open={open} onOpenChange={setOpen}>
          <nav
            aria-label="Guide sections"
            data-guide-dock
            className="sticky bottom-0 z-40 order-last flex items-center border-t bg-background px-3 pb-[env(safe-area-inset-bottom)] md:hidden"
          >
            <SheetTrigger className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left">
              <ListTree className="size-5 shrink-0 text-primary" />
              <span className="min-w-0">
                <span
                  data-guide-position
                  className="block text-xs text-muted-foreground tabular-nums"
                >
                  Contents · {position}
                </span>
                <span className="block truncate text-sm font-semibold">
                  {headings[current]?.text ?? guide.title}
                </span>
              </span>
            </SheetTrigger>
            {([-1, 1] as const).map((step) => {
              const next = current + step;
              const target = next >= 0 ? headings.at(next) : undefined;
              const Icon = step < 0 ? ChevronUp : ChevronDown;

              return (
                <a
                  key={step}
                  href={target ? `#${target.id}` : undefined}
                  aria-disabled={!target}
                  aria-label={step < 0 ? "Previous section" : "Next section"}
                  className="grid size-11 shrink-0 place-items-center aria-disabled:opacity-30"
                >
                  <Icon className="size-5" />
                </a>
              );
            })}
          </nav>
          <SheetContent
            side="bottom"
            aria-describedby={undefined}
            className="max-h-[85dvh] gap-0 pb-[env(safe-area-inset-bottom)]"
            onOpenAutoFocus={(event) => {
              const active = sheet.current?.querySelector<HTMLAnchorElement>(
                '[aria-current="location"]'
              );

              if (active) {
                event.preventDefault();
                active.focus();
              }
            }}
          >
            <SheetTitle className="shrink-0 truncate border-b py-5 pr-16 pl-5">
              {guide.title}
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
              {sections}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </>
  );
};

const indents = ["pl-3", "pl-6", "pl-9", "pl-12", "pl-15", "pl-18"];

type Section = { id: string; text: string; level: number };

function useReadingPosition(body: Guide["body"]) {
  const [headings, setHeadings] = useState<Array<Section>>([]);
  const [current, setCurrent] = useState(-1);

  useEffect(() => {
    const article = document.querySelector(
      '[data-demo="reader"] article.markdown'
    );

    if (!body || !article) {
      setHeadings([]);
      setCurrent(-1);
      return;
    }

    // The renderer resolves math, embedded HTML and duplicate IDs before we build links.
    const targets = article.querySelectorAll<HTMLElement>(
      ':is(h1, h2, h3, h4, h5, h6)[id]:not([id=""])'
    );
    setHeadings(
      Array.from(targets, (heading) => ({
        id: heading.id,
        text: heading.textContent.trim(),
        level: Number(heading.tagName[1]),
      }))
    );

    if (!targets.length) return;

    let previous: number | undefined;
    let line: number;

    const update = () => {
      let low = 0;
      let high = targets.length;

      while (low < high) {
        const mid = Math.floor((low + high) / 2);

        if (targets[mid].getBoundingClientRect().top <= line) {
          low = mid + 1;
        } else {
          high = mid;
        }
      }

      // Short final sections can reach the end of the page before the anchor line.
      const atEnd =
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >=
          document.documentElement.scrollHeight - 1;
      const index = atEnd ? targets.length - 1 : low - 1;

      if (index !== previous) {
        previous = index;
        setCurrent(index);
      }
    };

    const resize = () => {
      line = parseFloat(getComputedStyle(targets[0]).scrollMarginTop) + 1;
      update();
    };

    const observer = new ResizeObserver(resize);
    observer.observe(article);
    window.addEventListener("scroll", update);
    window.addEventListener("resize", resize);
    resize();

    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", resize);
    };
  }, [body]);

  return { headings, current };
}
