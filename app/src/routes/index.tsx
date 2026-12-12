import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Route as PathIcon,
} from "lucide-react";
import { useState } from "react";

import type { ObjectiveListItem } from "@bluelearn/schemas";
import type { SearchFilters } from "@/lib/api/search";
import { SearchBar } from "@/components/SearchBar";
import { SearchFilterMenu } from "@/components/SearchFilterMenu";
import { listObjectives } from "@/lib/api/objectives";
import { listSubjects } from "@/lib/api/subjects";
import { formatDuration } from "@/lib/guideUtils";

export const Route = createFileRoute("/")({
  loader: async ({ abortController: { signal } }) => {
    const [subjects, paths] = await Promise.allSettled([
      listSubjects({ signal }),
      listObjectives({ limit: 4 }, { signal }),
    ]);

    // A cancelled load must not cache a partially loaded home page.
    signal.throwIfAborted();

    return {
      subjects:
        subjects.status === "fulfilled"
          ? subjects.value
              .sort((a, b) => a.name.localeCompare(b.name))
              .slice(0, 6)
          : null,
      path:
        paths.status === "fulfilled"
          ? previewPath(paths.value.objectives)
          : null,
    };
  },
  component: Home,
});

function previewPath(objectives: Array<ObjectiveListItem>) {
  for (const objective of objectives) {
    if (!objective.slug || !objective.title) continue;

    const steps = [];

    for (const { slug, title, position } of objective.featured_sub_objective) {
      if (!slug || !title) break;

      steps.push({ slug, title, position });

      if (steps.length === 4) break;
    }

    if (steps.length > 0) {
      return {
        slug: objective.slug,
        title: objective.title,
        count: objective.guides_total,
        minutes: objective.duration_minutes,
        steps,
      };
    }
  }

  return null;
}

function Home() {
  return (
    <div data-demo-page="home" className="mx-auto max-w-[1280px] bg-background">
      <HomeSearch />
      <div className="grid gap-group border-y py-item lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:py-group">
        <LearningPath />
        <SubjectIndex />
      </div>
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

function LearningPath() {
  const { path } = Route.useLoaderData();

  return (
    <section className="min-w-0">
      <div data-home-heading>
        <h2>
          <PathIcon aria-hidden />
          Learning path
        </h2>
        <Link to="/objectives" search={{ page: 1 }}>
          All objectives <ArrowRight aria-hidden />
        </Link>
      </div>
      {path ? (
        <div data-home-path>
          <h3 className="type-title text-xl font-semibold">{path.title}</h3>
          <p className="mt-lead text-sm text-muted-foreground">
            {path.count} {path.count === 1 ? "guide" : "guides"}
            {path.minutes > 0 && ` · ${formatDuration(path.minutes)}`}
          </p>
          <ol className="my-flow">
            {path.steps.map((step) => (
              <li key={step.position}>
                <Link to="/guides/$slug" params={{ slug: step.slug }}>
                  <span>{step.position}</span>
                  {step.title}
                </Link>
              </li>
            ))}
          </ol>
          <Link
            to="/objectives/$slug"
            params={{ slug: path.slug }}
            className="inline-flex items-center gap-2 font-medium text-primary hover:underline"
          >
            View full path <ArrowRight size={18} aria-hidden />
          </Link>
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
            <Link to="/subjects/$slug" params={{ slug: subject.slug }}>
              {subject.name}
              <span className="ml-auto shrink-0 text-sm text-muted-foreground">
                {subject.guides_total}{" "}
                {subject.guides_total === 1 ? "guide" : "guides"}
              </span>
              <ArrowUpRight
                size={17}
                className="shrink-0 text-primary"
                aria-hidden
              />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
