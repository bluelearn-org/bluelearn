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
import { PathStepNumber } from "@/components/PathStepNumber";
import { SearchBar } from "@/components/SearchBar";
import { SearchFilterMenu } from "@/components/SearchFilterMenu";
import { listGuidesPage } from "@/lib/api/guides";
import { listObjectives } from "@/lib/api/objectives";
import { getSubjectGuideCounts, listSubjectsPage } from "@/lib/api/subjects";
import { useAuth } from "@/lib/authContext";
import { catalogCache } from "@/lib/catalogCache";
import { featuredPaths, recommendations } from "@/lib/homeDiscovery";
import { formatDuration } from "@/lib/guideUtils";

export const Route = createFileRoute("/")({
  ...catalogCache,
  loader: async ({ abortController: { signal } }) => {
    const [subjects, paths, guides] = await Promise.allSettled([
      listSubjectsPage({ page: "1", limit: "6" }, { signal }),
      listObjectives({ limit: 12 }, { signal }),
      listGuidesPage({ limit: 36, sort: "newest" }, { signal }),
    ]);

    // A cancelled load must not cache a partially loaded home page.
    signal.throwIfAborted();

    // Choose once in the loader so hydration and an open page keep the same picks.
    const day = Math.floor(Date.now() / 86_400_000);

    return {
      subjects: subjects.status === "fulfilled" ? subjects.value.items : null,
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
    <div data-demo-page="home" className="bg-background">
      <HomeSearch />
      <div className="grid gap-group py-item lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:py-group">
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
      <h1 className="sr-only">What do you want to learn?</h1>
      <div data-home-orbit aria-hidden="true">
        <img
          src="/assets/adam/adam-cheeky.webp"
          width="1000"
          height="1000"
          alt=""
        />
      </div>
      <SearchBar
        value={query}
        onChange={setQuery}
        placeholder="Search any topic…"
        iconSubmit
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

function LearningPaths() {
  const { paths } = Route.useLoaderData();
  const [{ index, direction }, setPath] = useState({ index: 0, direction: 0 });
  const start = useRef<Touch | null>(null);
  const current = index < paths.length ? index : 0;
  const path = paths.at(current);

  function move(delta: number) {
    setPath({
      index: (current + delta + paths.length) % paths.length,
      direction: delta,
    });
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
        {path && paths.length > 1 && (
          <div data-path-controls>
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
      {path ? (
        <div
          key={path.slug}
          data-home-path
          data-direction={direction}
          onTouchStart={(event) => {
            start.current =
              event.touches.length === 1 ? event.touches[0] : null;
          }}
          onTouchEnd={swipe}
        >
          <h3 className="type-title text-xl font-semibold">{path.title}</h3>
          <p className="mt-lead text-sm text-muted-foreground">
            {path.count} {path.count === 1 ? "guide" : "guides"}
            {path.minutes > 0 && ` · ${formatDuration(path.minutes)}`}
          </p>
          {path.summary && (
            <p className="mt-flow line-clamp-3 text-sm">{path.summary}</p>
          )}
          {path.steps.length > 0 && (
            <ol data-path-steps className="mt-flow">
              {path.steps.map((step) => (
                <li key={step.position}>
                  <Link to="/guides/$slug" params={{ slug: step.slug }}>
                    <PathStepNumber>{step.position}</PathStepNumber>
                    {step.title}
                  </Link>
                </li>
              ))}
            </ol>
          )}
          <div className="mt-flow flex flex-wrap items-center justify-between gap-x-2">
            <Link
              to="/objectives/$slug"
              params={{ slug: path.slug }}
              className="inline-flex min-h-[44px] items-center gap-2 font-medium text-primary hover:underline"
            >
              View full path <ArrowRight size={18} aria-hidden />
            </Link>
            <Link
              to="/objectives"
              search={{ page: 1 }}
              className="inline-flex min-h-[44px] items-center text-sm text-muted-foreground hover:underline"
            >
              All objectives
            </Link>
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground">
          <Link
            to="/objectives"
            search={{ page: 1 }}
            className="text-primary underline"
          >
            Explore objectives
          </Link>{" "}
          to follow guides in reading order, or{" "}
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
  const { user } = useAuth();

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
          <li
            key={`${user?.id}:${subject.id}:${subject.slug}:${subject.guides_total}`}
          >
            <SubjectRow subject={subject} />
          </li>
        ))}
      </ul>
    </section>
  );
}

type GuideCounts = Awaited<ReturnType<typeof getSubjectGuideCounts>>;

function SubjectRow({ subject }: { subject: SubjectListItem }) {
  const [counts, setCounts] = useState<GuideCounts | "loading" | "error">();

  useEffect(() => {
    if (counts !== "loading") return;

    const controller = new AbortController();
    const { signal } = controller;

    getSubjectGuideCounts(subject.slug, { signal }).then(setCounts, () => {
      if (!signal.aborted) setCounts("error");
    });

    return () => controller.abort();
  }, [counts, subject.slug]);

  return (
    <CollapsibleSection
      title={subject.name}
      containerStyles=""
      detail={`${subject.guides_total} ${subject.guides_total === 1 ? "guide" : "guides"}`}
      onOpenChange={(open) => {
        if (open && subject.guides_total && (!counts || counts === "error")) {
          setCounts("loading");
        }
      }}
    >
      <div className="pb-flow text-sm">
        <div className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-lead tabular-nums">
          {subject.guides_total > 0 &&
            (typeof counts === "object" ? (
              <>
                <span>Practical</span>
                <span className="text-right">{counts.practical}</span>
                <span>Theoretical</span>
                <span className="text-right">{counts.theoretical}</span>
              </>
            ) : (
              <div
                role="status"
                className="col-span-2 min-h-[calc(2lh+var(--spacing-lead))] text-muted-foreground"
              >
                {counts === "error"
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
    </CollapsibleSection>
  );
}

function GuideShelf() {
  const { picks } = Route.useLoaderData();

  if (!picks.length) return null;

  return (
    <section className="pb-item lg:pb-group">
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
