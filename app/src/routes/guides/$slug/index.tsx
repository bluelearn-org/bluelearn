import { useState } from "react";
import {
  Link,
  createFileRoute,
  notFound,
  useLocation,
} from "@tanstack/react-router";
import {
  ArrowBigDown,
  ArrowBigUp,
  ArrowLeft,
  ArrowRight,
  Ellipsis,
  House,
  Pencil,
  Plus,
} from "lucide-react";

import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";

import { buildBreadcrumbs } from "@/lib/breadcrumbs";
import { getGuide } from "@/lib/api/guides";
import { getObjective } from "@/lib/api/objectives";
import { buildGuideMeta } from "@/lib/guideUtils";
import {
  findGuideNeighbours,
  guideAnchor,
  parseObjectiveGuideSearch,
} from "@/lib/objectiveSnapshot";

import "katex/dist/katex.min.css";
import { GuideSidebar } from "@/components/sidebar/GuideSidebar";
import { useMatureContent } from "@/lib/useMatureContent";
import { GuideReader } from "@/components/GuideReader";
import { DownvoteInspection } from "@/components/DownvoteInspection";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Route as GuideWalkthroughRoute } from "@/routes/guides/$slug/walkthrough";

import { DownvoteModal } from "@/components/modals/DownvoteModal";

import { useVote } from "@/lib/useVote";
import { GuideSidebarActions } from "@/components/sidebar/GuideSidebarActions";
import { useSuspensionStatus } from "@/lib/authContext";
import { GuideMobileMenu } from "@/components/GuideMobileMenu";

export const Route = createFileRoute("/guides/$slug/")({
  validateSearch: parseObjectiveGuideSearch,

  loaderDeps: ({ search }) => ({
    objective: search.objective,
    target: search.target,
  }),

  loader: async ({ params, deps, abortController }) => {
    const [guide, sequence] = await Promise.all([
      getGuide(params.slug, { signal: abortController.signal }).catch(() => {
        throw notFound();
      }),
      deps.objective
        ? loadSequence(
            deps.objective,
            params.slug,
            deps.target,
            abortController.signal
          )
        : null,
    ]);
    return { guide, sequence };
  },
  head: ({ loaderData }) => ({
    meta: loaderData ? buildGuideMeta(loaderData.guide) : [], // Metadata
  }),
  component: RouteComponent,
});

// A missing objective, or one that does not hold this guide, just leaves the
// reader without Prev/Next.
async function loadSequence(
  objectiveSlug: string,
  guideSlug: string,
  targetId: string | undefined,
  signal: AbortSignal
) {
  try {
    const { objective, snapshot } = await getObjective(objectiveSlug, {
      signal,
    });
    const neighbours = findGuideNeighbours(snapshot, guideSlug, targetId);
    if (!neighbours) return null;

    return {
      objective: {
        slug: objectiveSlug,
        title: objective.title ?? "Untitled objective",
      },
      ...neighbours,
    };
  } catch {
    return null;
  }
}

function RouteComponent() {
  const canAuthor = useSuspensionStatus() === "active";
  const { slug } = Route.useParams();
  const { guide, sequence } = Route.useLoaderData();
  const search = Route.useSearch();
  const reader = useMatureContent({ guide });

  const { vote, tally, submitting, upvote, downvote, removeVote } = useVote(
    guide.variant_id
  );
  const [downvoteOpen, setDownvoteOpen] = useState(false);

  const breadcrumbOrigin = useLocation({
    select: (location) => location.state.breadcrumbOrigin,
  });

  const guideMenuItems = [];
  if (canAuthor) {
    guideMenuItems.push({
      label: "Edit Guide",
      to: `/guides/${slug}/${guide.variant_slug}/edit`,
      icon: <Pencil className="h-4 w-4" />,
    });
  }

  if (canAuthor && !guide.is_official) {
    guideMenuItems.push({
      label: "Create Variant",
      to: `/contribute?contributionType=variant&step=variant-details&slug=${slug}`,
      icon: <Plus className="h-4 w-4" />,
    });
  }

  const breadcrumbs = buildBreadcrumbs(
    guide.title,
    sequence
      ? {
          type: "objective",
          title: sequence.objective.title,
          path: `/objectives/${sequence.objective.slug}`,
          // A target means the guide was opened from the linear view, so
          // return to its sub-objective; from the graph, back to the graph.
          search: search.target
            ? { view: "linear", target: sequence.targetId }
            : undefined,
          hash: guideAnchor(slug),
        }
      : breadcrumbOrigin
  );

  return (
    <div
      data-demo="reader-page"
      className="mx-auto flex max-w-7xl flex-col border-b bg-background md:grid md:grid-cols-[320px_1fr]"
    >
      <GuideSidebar
        key={guide.slug}
        sidebarActions={
          <GuideSidebarActions
            slug={slug}
            currentVariantSlug={guide.variant_slug}
            variantId={guide.variant_id}
            isOfficial={guide.is_official}
          />
        }
        guide={{ ...guide, body: reader.body }}
        slug={slug}
      />

      <div data-demo="reader" className="min-w-0">
        <main className="min-w-0 px-4 py-4 md:px-10 lg:px-16">
          {/* Breadcrumbs */}
          <div
            data-guide-toolbar
            className="mb-6 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <ul className="flex min-w-0 flex-nowrap items-center gap-2 text-xs tracking-[0.08em] text-muted-foreground uppercase">
              {breadcrumbs.map((crumb, idx) => (
                <li
                  key={`${crumb.label}-${idx}`}
                  className="mono-micro flex min-w-0 items-center gap-2"
                >
                  {crumb.path ? (
                    <Link
                      to={crumb.path}
                      search={crumb.search}
                      hash={crumb.hash}
                      className="flex min-w-0 items-center hover:text-foreground"
                      aria-label={crumb.label}
                    >
                      {idx === 0 ? (
                        <House className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <span className="max-w-[30ch] truncate">
                          {crumb.label}
                        </span>
                      )}
                    </Link>
                  ) : (
                    <span className="max-w-[30ch] truncate">{crumb.label}</span>
                  )}
                  {idx < breadcrumbs.length - 1 && (
                    <span className="shrink-0">/</span>
                  )}
                </li>
              ))}
            </ul>

            {/* Actions */}
            <div className="flex shrink-0 items-center gap-2">
              <Link
                to={GuideWalkthroughRoute.to}
                params={{ slug: slug }}
                search={search}
                state={{ breadcrumbOrigin }}
                className="btn-outline"
              >
                View Walkthrough
              </Link>

              <Button
                variant="outline"
                size="lg"
                aria-label="Upvote guide"
                aria-pressed={vote?.direction === "up"}
                disabled={!guide.variant_id || submitting}
                onClick={() => upvote()}
              >
                <ArrowBigUp
                  className="h-4 w-4"
                  color={vote?.direction === "up" ? "#3D80DD" : "#000000"}
                  fill={vote?.direction === "up" ? "#3D80DD" : "#FFFFFF"}
                />
                <span className="mono-micro">{tally.up}</span>
              </Button>

              <Button
                variant="outline"
                size="lg"
                aria-label="Downvote guide"
                aria-pressed={vote?.direction === "down"}
                disabled={!guide.variant_id || submitting}
                onClick={() => setDownvoteOpen(true)}
              >
                <ArrowBigDown
                  className="h-4 w-4"
                  color={vote?.direction === "down" ? "#3D80DD" : "#000000"}
                  fill={vote?.direction === "down" ? "#3D80DD" : "#FFFFFF"}
                />
                <span className="mono-micro">{tally.down}</span>
              </Button>

              <DownvoteModal
                open={downvoteOpen}
                onOpenChange={setDownvoteOpen}
                submitting={submitting}
                existing={
                  vote?.direction === "down"
                    ? { reason: vote.reason, note: vote.note }
                    : null
                }
                onSubmit={async (reason, note) => {
                  await downvote(reason, note, () => setDownvoteOpen(false));
                }}
                onRemove={async () => {
                  await removeVote(() => setDownvoteOpen(false));
                }}
              />

              <GuideMobileMenu
                slug={slug}
                currentVariantSlug={guide.variant_slug}
                variantId={guide.variant_id}
                guideTitle={guide.title}
                menuItems={guideMenuItems}
                prerequisites={guide.prerequisites}
                requests={guide.requests}
                followUps={guide.follow_ups}
                isOfficial={guide.is_official}
              />

              {guideMenuItems.length > 0 && (
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="More guide actions"
                      className="hidden h-9 w-9 cursor-pointer rounded-md md:inline-flex"
                    >
                      <Ellipsis className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>

                  <DropdownMenuContent align="end" className="w-48 font-mono">
                    {guideMenuItems.map((item) => (
                      <DropdownMenuItem key={item.to} asChild>
                        <Link to={item.to} className="cursor-pointer text-xs">
                          {item.icon}
                          {item.label}
                        </Link>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>

          <Separator className="mb-8" />

          {/* Header */}

          <GuideReader
            guide={{ ...guide, body: reader.body }}
            contentNotice={reader.contentNotice}
            guideType={guide.knowledge_type}
            isOfficial={guide.is_official}
          />

          {guide.variant_id && (
            <DownvoteInspection target={{ guideId: guide.variant_id }} />
          )}

          {sequence && (sequence.prev || sequence.next) && (
            <nav
              aria-label="Objective guides"
              className="mt-12 mb-8 flex items-center justify-between gap-4 border-t pt-6"
            >
              {sequence.prev ? (
                <Link
                  to={Route.to}
                  params={{ slug: sequence.prev.slug }}
                  search={{
                    objective: sequence.objective.slug,
                    target: sequence.targetId,
                  }}
                  className="btn-outline min-w-0"
                >
                  <ArrowLeft className="h-4 w-4 shrink-0" />
                  <span className="truncate">{sequence.prev.title}</span>
                </Link>
              ) : (
                <span />
              )}
              {sequence.next && (
                <Link
                  to={Route.to}
                  params={{ slug: sequence.next.slug }}
                  search={{
                    objective: sequence.objective.slug,
                    target: sequence.targetId,
                  }}
                  className="btn-outline min-w-0"
                >
                  <span className="truncate">{sequence.next.title}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </Link>
              )}
            </nav>
          )}
        </main>
      </div>
    </div>
  );
}
