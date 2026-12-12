import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";

import { Search } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Input } from "@/components/ui/input";

import { SubjectsGrid } from "@/components/subjects/SubjectGrid";
import {
  NoSubjectsError,
  SubjectsLoadError,
} from "@/components/subjects/SubjectsError";
import { SubjectSidebar } from "@/components/sidebar/SubjectSidebar";

import { listGroupedSubjects } from "@/lib/api/subjects";
import { catalogCache } from "@/lib/catalogCache";
import { buildPageMeta } from "@/lib/seo";

export const Route = createFileRoute("/subjects/")({
  ...catalogCache,
  head: () => ({
    meta: buildPageMeta(
      "Subjects",
      "Browse subjects to find free guides and learning objectives on the topics you want to learn."
    ),
  }),
  loader: ({ abortController }) =>
    listGroupedSubjects({ signal: abortController.signal }),
  errorComponent: () => (
    <div data-demo-page="subjects" data-demo-state className="contents">
      <SubjectsLoadError />
    </div>
  ),
  component: RouteComponent,
});

type SubjectsPageProps = {
  children: React.ReactNode;
};

export const SubjectsPage = ({ children }: SubjectsPageProps) => {
  return (
    <div data-demo-page="subjects" className="bg-background">
      <div data-demo-listing-section className="border-b">
        <div
          data-demo-heading-row
          className="mb-4 flex items-center justify-between"
        >
          <h1
            data-demo-page-title
            className="font-mono text-[14px] tracking-[0.08em] text-muted-foreground uppercase"
          >
            Subjects
          </h1>
        </div>

        <Separator className="mb-4 bg-border" />

        {children}
      </div>
    </div>
  );
};

function RouteComponent() {
  const groups = Route.useLoaderData();

  const [query, setQuery] = useState("");
  const [letter, setLetter] = useState("");
  const term = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!term) return groups;

    return groups
      .map((group) => ({
        ...group,
        subjects: group.subjects.filter((subject) =>
          subject.name.toLowerCase().includes(term)
        ),
      }))
      .filter((group) => group.subjects.length > 0);
  }, [groups, term]);
  const subjects = useMemo(
    () => matches.flatMap((group) => group.subjects),
    [matches]
  );
  const selected = matches.find((group) => group.char === letter);

  if (!groups.some((group) => group.subjects.length)) {
    return (
      <SubjectsPage>
        <NoSubjectsError />
      </SubjectsPage>
    );
  }

  return (
    <SubjectsPage>
      <div data-subject-search className="relative">
        <Search
          aria-hidden="true"
          className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Find a subject"
          placeholder="Find a subject"
          className="pl-10"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLetter("");
          }}
        />
      </div>
      {subjects.length === 0 ? (
        <p role="status">No subjects match “{query.trim()}”.</p>
      ) : (
        <section data-demo-subjects>
          <div
            data-demo-subjects-desktop
            className="hidden md:grid md:grid-cols-[320px_minmax(0,1fr)] md:items-start"
          >
            <SubjectSidebar groups={matches} />
            <SubjectsGrid subjects={subjects} />
          </div>
          <div data-demo-subjects-mobile className="md:hidden">
            <div
              data-catalog-switch
              role="group"
              aria-label="Filter by first letter"
              className="flex gap-2 overflow-x-auto"
            >
              <button
                type="button"
                aria-pressed={!selected}
                onClick={() => setLetter("")}
              >
                All ({subjects.length})
              </button>
              {matches.map(({ char }) => (
                <button
                  key={char}
                  type="button"
                  aria-pressed={selected?.char === char}
                  onClick={() => setLetter(char)}
                >
                  {char}
                </button>
              ))}
            </div>
            <SubjectsGrid subjects={selected?.subjects ?? subjects} />
          </div>
        </section>
      )}
    </SubjectsPage>
  );
}
