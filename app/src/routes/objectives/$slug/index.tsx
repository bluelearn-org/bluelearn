import { Link, createFileRoute, useLocation } from "@tanstack/react-router";
import { Ellipsis, Pencil } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { buildBreadcrumbs } from "@/lib/breadcrumbs";
import { ReadingBreadcrumbs } from "@/components/ReadingToolbar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import {
  buildObjectiveFlow,
  guideSlugFromAnchor,
  parseObjectivePageSearch,
} from "@/lib/objectiveSnapshot";
import { defaultTargetId } from "@/lib/objectiveGraph";
import { getObjective } from "@/lib/api/objectives";
import { getMyIdentity } from "@/lib/api/identity";
import { listGuides } from "@/lib/api/guides";
import { buildPageMeta } from "@/lib/seo";

import ObjectiveFlow from "@/components/objective/ObjectiveFlow";
import { ObjectiveActions } from "@/components/objective/ObjectiveActions";
import { ObjectiveHeader } from "@/components/objective/ObjectiveHeader";
import {
  ObjectiveGraph,
  useObjectiveSelection,
} from "@/components/objective/ObjectiveGraph";

export const Route = createFileRoute("/objectives/$slug/")({
  validateSearch: parseObjectivePageSearch,
  // The page mirrors its view and sub-objective into the URL as the learner
  // moves around it; that alone must not refetch the objective.
  shouldReload: ({ cause }) => cause !== "stay",
  loader: async ({ params: { slug }, abortController }) => {
    const [objective, guides, identity] = await Promise.all([
      getObjective(slug, { signal: abortController.signal }),
      listGuides({ signal: abortController.signal }),
      getMyIdentity({ signal: abortController.signal }).catch(() => null),
    ]);
    return { ...objective, guides, identity };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [] };

    const title = loaderData.objective.title?.trim() || "Untitled objective";
    return {
      meta: buildPageMeta(
        title,
        loaderData.objective.summary?.trim() ||
          `Follow the ${title} learning objective on Bluelearn with step-by-step guides and prerequisites.`
      ),
    };
  },
  pendingComponent: ObjectivePending,
  errorComponent: ObjectiveError,
  component: PathPage,
});

function Shell({
  header,
  children,
}: {
  header: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-background pt-flow pb-group">
      {header}

      {children}
    </section>
  );
}

function FallbackHeading() {
  return <h1 className="mb-flow">Objective</h1>;
}

function ObjectivePending() {
  return (
    <Shell header={<FallbackHeading />}>
      <div className="h-64 animate-pulse rounded-lg border border-border bg-card" />
    </Shell>
  );
}

function ObjectiveError({ error }: { error: Error }) {
  return (
    <Shell header={<FallbackHeading />}>
      <p className="text-sm text-muted-foreground">
        {error.message || "Objective could not be loaded. Try again shortly."}
      </p>
    </Shell>
  );
}

function ObjectiveMenu({
  slug,
  sourceRevisionId,
}: {
  slug: string;
  sourceRevisionId: string;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="More objective actions">
          <Ellipsis className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-48 font-mono">
        <DropdownMenuItem asChild>
          <Link
            to="/contribute"
            search={{ source: sourceRevisionId, edit: slug }}
            className="cursor-pointer text-xs"
          >
            <Pencil className="h-4 w-4" />
            Edit Objective
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Keyed by slug so moving to another objective starts back on the graph.
function PathPage() {
  const { slug } = Route.useParams();

  return <ObjectivePage key={slug} />;
}

function ObjectivePage() {
  const { slug } = Route.useParams();
  const { objective, snapshot, guides, identity } = Route.useLoaderData();
  const isCurator = identity?.roles.includes("curator") ?? false;

  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const returnedFrom = useLocation({
    select: (location) => guideSlugFromAnchor(location.hash),
  });

  // The URL only seeds the page; from then on the page owns its state and
  // mirrors it back below.
  const [view, setView] = useState<"graph" | "linear">(search.view ?? "graph");
  const selection = useObjectiveSelection(snapshot, {
    targetId: search.target,
  });

  // Back from a guide opened on the graph, its node opens again. The hash
  // never reaches the server, so this waits for the browser to hydrate.
  const { select } = selection;
  useEffect(() => {
    const returnedId = returnedFrom
      ? snapshot.nodes.find((node) => node.slug === returnedFrom)?.id
      : undefined;
    if (returnedId) select(returnedId);
    // Only the hash the page arrived with counts; later picks are the
    // learner's own.
  }, []);

  // Replacing the entry keeps browser back in step with the page. A target
  // the URL already names stays as written, and the default is left out.
  const urlTargetId = search.target ?? defaultTargetId(snapshot);
  useEffect(() => {
    const next = {
      view: view === "linear" ? ("linear" as const) : undefined,
      target:
        selection.targetId === urlTargetId
          ? search.target
          : (selection.targetId ?? undefined),
    };
    if (next.view === search.view && next.target === search.target) return;

    navigate({
      search: (prev) => ({ ...prev, ...next }),
      replace: true,
      resetScroll: false,
    });
  }, [
    navigate,
    search.target,
    search.view,
    selection.targetId,
    urlTargetId,
    view,
  ]);

  const breadcrumbOrigin = useLocation({
    select: (location) => location.state.breadcrumbOrigin,
  });
  const breadcrumbs = buildBreadcrumbs(
    objective.title ?? "Untitled objective",
    breadcrumbOrigin
  );

  // Memoized so a target change does not rebuild, and remount, the stepper.
  const { targets } = useMemo(
    () => buildObjectiveFlow(snapshot, guides),
    [snapshot, guides]
  );

  const header = (
    <>
      <ReadingBreadcrumbs crumbs={breadcrumbs} />
      <ObjectiveHeader
        objective={objective}
        stats={{
          guides: objective.guides_total,
          durationMinutes: objective.duration_minutes,
        }}
      >
        <Button
          variant="outline"
          className="btn-outline"
          onClick={() =>
            setView((current) => (current === "graph" ? "linear" : "graph"))
          }
        >
          {view === "graph" ? "View Linear" : "View Graph"}
        </Button>
        <ObjectiveActions slug={slug} />

        {isCurator && objective.current_revision_id ? (
          <ObjectiveMenu
            slug={slug}
            sourceRevisionId={objective.current_revision_id}
          />
        ) : null}
      </ObjectiveHeader>
    </>
  );

  if (targets.length && view === "graph") {
    return (
      <ObjectiveGraph
        header={header}
        objective={{ slug, title: objective.title }}
        snapshot={snapshot}
        guides={guides}
        selectedId={selection.selectedId}
        onSelect={selection.select}
      />
    );
  }

  return (
    <Shell header={header}>
      {targets.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          This objective has no sub-objectives yet.
        </p>
      ) : (
        <ObjectiveFlow
          objective={objective}
          targets={targets}
          targetId={selection.targetId}
          onSelectTarget={selection.select}
        />
      )}
    </Shell>
  );
}
