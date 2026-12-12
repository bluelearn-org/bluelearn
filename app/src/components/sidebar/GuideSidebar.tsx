import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type {
  Guide,
  GuideReference,
  RequestReference,
} from "@bluelearn/schemas";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { Badge } from "@/components/ui/badge";
import { ReadingSidebar } from "@/components/sidebar/ReadingSidebar";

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
    <ReadingSidebar
      title={guide.title}
      currentTitle={headings[current]?.text ?? guide.title}
      items={headings}
      current={current}
      actions={sidebarActions}
    >
      {sections}
    </ReadingSidebar>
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
