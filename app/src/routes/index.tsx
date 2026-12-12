import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Route as PathIcon,
  Sparkles,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Touch, TouchEvent } from "react";

import type { SubjectListItem } from "@bluelearn/schemas";
import type { SearchFilters } from "@/lib/api/search";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { SearchBar } from "@/components/SearchBar";
import { SearchFilterMenu } from "@/components/SearchFilterMenu";
import { listGuidesPage } from "@/lib/api/guides";
import { listObjectives } from "@/lib/api/objectives";
import { getSubjectGuideCounts, listSubjects } from "@/lib/api/subjects";
import { featuredPaths, recommendations } from "@/lib/homeDiscovery";
import { formatDuration } from "@/lib/guideUtils";

export const Route = createFileRoute("/")({
  loader: async ({ abortController: { signal } }) => {
    const [subjects, paths, guides] = await Promise.allSettled([
      listSubjects({ signal }),
      listObjectives({ limit: 12 }, { signal }),
      listGuidesPage({ limit: 36, sort: "newest" }, { signal }),
    ]);

    // A cancelled load must not cache a partially loaded home page.
    signal.throwIfAborted();

    // Choose once in the loader so hydration and an open page keep the same picks.
    const day = Math.floor(Date.now() / 86_400_000);

    return {
      subjects:
        subjects.status === "fulfilled" ? subjects.value.slice(0, 6) : null,
      paths:
        paths.status === "fulfilled"
          ? featuredPaths(paths.value.objectives, day)
          : [],
      picks:
        guides.status === "fulfilled"
          ? recommendations(guides.value.guides, day)
          : [],
    };
  },
  component: Home,
});

function Home() {
  return (
    <div data-demo-page="home" className="mx-auto max-w-[1280px] bg-background">
      <HomeSearch />
      <div className="grid gap-group border-y py-item lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:py-group">
        <LearningPaths />
        <SubjectIndex />
      </div>
      <GuideShelf />
      <p className="flex flex-wrap items-baseline gap-x-2 py-item text-sm text-muted-foreground">
        Missing a topic?
        <Link
          to="/contribute"
          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
        >
          Write a guide <ArrowUpRight size={16} aria-hidden />
        </Link>
      </p>
    </div>
  );
}

function HomeSearch() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<SearchFilters>({});

  return (
    <section data-home-search>
      <h1 className="type-display text-4xl font-semibold tracking-tight lg:text-6xl">
        What do you want to <span className="text-primary">learn?</span>
      </h1>
      <Orbit />
      <p className="max-w-[50ch] text-muted-foreground">
        Free guides written by the community. Read one on its own or follow a
        path from the basics.
      </p>
      <SearchBar
        value={query}
        onChange={setQuery}
        placeholder="Search topics"
        onSubmit={() =>
          navigate({
            to: "/browse",
            search: {
              q: query.trim(),
              scope: filters.scope,
              kind: filters.knowledgeType,
            },
          })
        }
        filter={<SearchFilterMenu value={filters} onChange={setFilters} />}
      />
    </section>
  );
}

function Orbit() {
  return (
    <div data-home-orbit aria-hidden="true">
      <svg
        viewBox="0 0 480 300"
        fill="none"
        className="absolute inset-0 size-full text-primary"
      >
        <g stroke="currentColor" strokeWidth="1.25">
          <ellipse
            cx="240"
            cy="150"
            rx="230"
            ry="92"
            transform="rotate(-21 240 150)"
            strokeDasharray="3 6"
            opacity=".55"
          />
          <path d="M62 112 95 58l58 9m190 173 54 4 27-42" opacity=".35" />
        </g>
        <g fill="currentColor">
          <circle cx="62" cy="112" r="3" />
          <circle cx="153" cy="67" r="4" />
          <circle cx="343" cy="240" r="3" />
          <circle cx="397" cy="244" r="5" />
          <circle cx="424" cy="202" r="3" />
          <path d="M95 41q2 15 17 17-15 2-17 17-2-15-17-17 15-2 17-17ZM45 164q1 9 10 10-9 1-10 10-1-9-10-10 9-1 10-10Z" />
        </g>
        <path
          fill="var(--brand-orange)"
          d="M371 15q2 19 21 21-19 2-21 21-2-19-21-21 19-2 21-21Zm-238 213q1 12 13 13-12 1-13 13-1-12-13-13 12-1 13-13Z"
        />
      </svg>
      <img
        src="/assets/adam/adam-sphere-smile.png"
        alt=""
        className="relative w-2/3"
      />
    </div>
  );
}

function LearningPaths() {
  const { paths } = Route.useLoaderData();
  const [index, setIndex] = useState(0);
  const start = useRef<Touch | null>(null);
  const current = index < paths.length ? index : 0;
  const path = paths.at(current);

  function move(delta: number) {
    setIndex((current + delta + paths.length) % paths.length);
  }

  function swipe(event: TouchEvent<HTMLDivElement>) {
    const origin = start.current;
    start.current = null;

    if (!origin || paths.length < 2) return;

    const end = event.changedTouches[0];
    const dx = end.clientX - origin.clientX;
    const dy = end.clientY - origin.clientY;

    if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy)) return;

    move(dx < 0 ? 1 : -1);
  }

  return (
    <section className="min-w-0" aria-label="Learning paths">
      <div data-home-heading>
        <h2>
          <PathIcon aria-hidden />
          Learning paths
        </h2>
        <Link to="/objectives" search={{ page: 1 }}>
          All objectives <ArrowRight aria-hidden />
        </Link>
      </div>
      {path ? (
        <div
          data-home-path
          onTouchStart={(event) => {
            start.current =
              event.touches.length === 1 ? event.touches[0] : null;
          }}
          onTouchEnd={swipe}
        >
          <div className="grid">
            {paths.map((item) => (
              <div
                key={item.slug}
                className="col-start-1 row-start-1 min-w-0"
                style={{ visibility: item === path ? "visible" : "hidden" }}
                inert={item !== path}
              >
                <h3 className="type-title text-xl font-semibold">
                  {item.title}
                </h3>
                <p className="mt-lead text-sm text-muted-foreground">
                  {item.count} {item.count === 1 ? "guide" : "guides"}
                  {item.minutes > 0 && ` · ${formatDuration(item.minutes)}`}
                </p>
                {item.summary && (
                  <p className="mt-flow line-clamp-3 text-sm">{item.summary}</p>
                )}
                {item.steps.length > 0 && (
                  <ol className="mt-flow">
                    {item.steps.map((step) => (
                      <li key={step.position}>
                        <Link to="/guides/$slug" params={{ slug: step.slug }}>
                          <span>{step.position}</span>
                          {step.title}
                        </Link>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
          </div>
          <div className="mt-flow flex flex-wrap items-center justify-between gap-x-2">
            <Link
              to="/objectives/$slug"
              params={{ slug: path.slug }}
              className="inline-flex min-h-[44px] items-center gap-2 font-medium text-primary hover:underline"
            >
              View full path <ArrowRight size={18} aria-hidden />
            </Link>
            {paths.length > 1 && (
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Previous path"
                  onClick={() => move(-1)}
                >
                  <ChevronLeft aria-hidden />
                </button>
                <span
                  role="status"
                  aria-atomic="true"
                  className="text-sm tabular-nums"
                >
                  {current + 1} / {paths.length}
                  <span className="sr-only">: {path.title}</span>
                </span>
                <button
                  type="button"
                  aria-label="Next path"
                  onClick={() => move(1)}
                >
                  <ChevronRight aria-hidden />
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground">
          An objective connects guides in reading order. You can also{" "}
          <Link
            to="/browse"
            search={{ scope: "guides" }}
            className="text-primary underline"
          >
            browse individual guides
          </Link>
          .
        </p>
      )}
    </section>
  );
}

function SubjectIndex() {
  const { subjects } = Route.useLoaderData();

  return (
    <section className="min-w-0">
      <div data-home-heading>
        <h2>
          <BookOpen aria-hidden />
          Subjects
        </h2>
        <Link to="/subjects">
          All subjects <ArrowRight aria-hidden />
        </Link>
      </div>
      {subjects === null && (
        <p className="text-muted-foreground">
          Subjects could not be loaded. Try again shortly.
        </p>
      )}
      {subjects?.length === 0 && (
        <p className="text-muted-foreground">No subjects yet.</p>
      )}
      <ul data-home-subjects>
        {subjects?.map((subject) => (
          <li key={subject.slug}>
            <CollapsibleSection
              title={subject.name}
              containerStyles="border-b"
              detail={`${subject.guides_total} ${subject.guides_total === 1 ? "guide" : "guides"}`}
            >
              <SubjectDetails subject={subject} />
            </CollapsibleSection>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SubjectDetails({ subject }: { subject: SubjectListItem }) {
  const [counts, setCounts] = useState<Awaited<
    ReturnType<typeof getSubjectGuideCounts>
  > | null>();

  useEffect(() => {
    if (!subject.guides_total) return;

    const controller = new AbortController();
    const { signal } = controller;

    getSubjectGuideCounts(subject.slug, { signal }).then(setCounts, () => {
      if (!signal.aborted) setCounts(null);
    });

    return () => controller.abort();
  }, [subject.slug, subject.guides_total]);

  return (
    <div className="pb-flow text-sm">
      <div className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-lead tabular-nums">
        {subject.guides_total > 0 &&
          (counts ? (
            <>
              <span>Practical</span>
              <span className="text-right">{counts.practical}</span>
              <span>Theoretical</span>
              <span className="text-right">{counts.theoretical}</span>
            </>
          ) : (
            <div role="status" className="col-span-2 text-muted-foreground">
              {counts === null
                ? "Guide counts unavailable."
                : "Loading guide counts…"}
            </div>
          ))}
        <span>Learning paths</span>
        <span className="text-right">{subject.objectives_total}</span>
      </div>
      <Link
        to="/subjects/$slug"
        params={{ slug: subject.slug }}
        className="mt-lead inline-flex min-h-[44px] items-center gap-2 font-medium text-primary hover:underline"
      >
        Explore {subject.name}{" "}
        <ArrowUpRight size={16} className="shrink-0" aria-hidden />
      </Link>
    </div>
  );
}

function GuideShelf() {
  const { picks } = Route.useLoaderData();

  if (!picks.length) return null;

  return (
    <section className="border-b py-item lg:py-group">
      <div data-home-heading>
        <h2>
          <Sparkles aria-hidden />
          Today’s picks
        </h2>
        <Link to="/browse" search={{ scope: "guides" }}>
          All guides <ArrowRight aria-hidden />
        </Link>
      </div>
      <div data-home-picks>
        {picks.map((guide) => (
          <Link
            to="/guides/$slug"
            params={{ slug: guide.slug }}
            key={guide.slug}
          >
            <span className="text-sm font-medium text-primary">
              {guide.label}
            </span>
            <h3 className="mt-lead font-semibold">
              {guide.title}{" "}
              <ArrowUpRight className="inline size-4" aria-hidden />
            </h3>
            {guide.summary && (
              <p className="mt-lead line-clamp-3 text-sm text-muted-foreground">
                {guide.summary}
              </p>
            )}
            <p className="mt-auto pt-flow text-sm text-muted-foreground">
              {guide.subject && guide.subject + " · "}
              {formatDuration(guide.minutes)}
            </p>
          </Link>
        ))}
      </div>
    </section>
  );
}
