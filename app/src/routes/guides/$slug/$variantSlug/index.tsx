import { useState } from "react";
import {
  Link,
  createFileRoute,
  notFound,
  useLocation,
} from "@tanstack/react-router";
import { ArrowBigDown, ArrowBigUp, Ellipsis, Pencil, Plus } from "lucide-react";

import { ReadingBreadcrumbs } from "@/components/ReadingToolbar";
import { Button } from "@/components/ui/button";

import { buildBreadcrumbs } from "@/lib/breadcrumbs";
import { getVariantBySlug } from "@/lib/api/variants";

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
import { GuideSidebarActions } from "@/components/sidebar/GuideSidebarActions";
import { GuideMobileMenu } from "@/components/GuideMobileMenu";
import { DownvoteModal } from "@/components/modals/DownvoteModal";
import { useVote } from "@/lib/useVote";
import { useSuspensionStatus } from "@/lib/authContext";

export const Route = createFileRoute("/guides/$slug/$variantSlug/")({
  loader: async ({ params, abortController }) => {
    try {
      const variant = await getVariantBySlug(params.slug, params.variantSlug, {
        signal: abortController.signal,
      });
      if (!variant.current) throw notFound();

      return { variant, current: variant.current };
    } catch {
      throw notFound();
    }
  },
  component: RouteComponent,
});

function RouteComponent() {
  const canAuthor = useSuspensionStatus() === "active";
  const { slug, variantSlug } = Route.useParams();
  const { variant, current } = Route.useLoaderData();

  const { vote, tally, submitting, upvote, downvote, removeVote } = useVote(
    variant.id,
    variant.votes
  );
  const [downvoteOpen, setDownvoteOpen] = useState(false);

  const breadcrumbOrigin = useLocation({
    select: (location) => location.state.breadcrumbOrigin,
  });

  const guide = {
    slug,
    variant_slug: variant.slug,
    title: current.title ?? "",
    author: variant.author,
    author_id: variant.author_id,
    knowledge_type: variant.knowledge_type,
    summary: current.summary,
    body: current.body,
    duration_minutes: variant.duration_minutes,
    created_at: current.created_at,
    tags: variant.tags,
    prerequisites: [],
    disclaimers: variant.disclaimers,
    requests: [],
  };

  const guideMenuItems = [];

  const reader = useMatureContent({ guide, variantSlug });

  if (canAuthor) {
    guideMenuItems.push({
      label: "Edit Variant",
      to: `/guides/${slug}/${variantSlug}/edit`,
      icon: <Pencil className="h-4 w-4" />,
    });
  }

  if (canAuthor && !variant.is_official) {
    guideMenuItems.push({
      label: "Create Variant",
      to: `/contribute?contributionType=variant&step=variant-details&slug=${slug}`,
      icon: <Plus className="h-4 w-4" />,
    });
  }

  const breadcrumbs = buildBreadcrumbs(guide.title, breadcrumbOrigin);

  return (
    <div data-demo="reader" className="min-w-0 bg-background">
      <ReadingBreadcrumbs crumbs={breadcrumbs} />
      <GuideReader
        sidebar={
          <GuideSidebar
            key={variant.id}
            sidebarActions={
              <GuideSidebarActions
                slug={slug}
                currentVariantSlug={variant.slug}
                variantId={variant.id}
                isOfficial={variant.is_official}
              />
            }
            guide={{ ...guide, body: reader.body }}
            slug={slug}
            showPrerequisites={false}
            showFollowUps={false}
          />
        }
        guide={{ ...guide, body: reader.body }}
        contentNotice={reader.contentNotice}
        guideType={guide.knowledge_type}
        isOfficial={variant.is_official}
      >
        <Button
          variant="outline"
          size="lg"
          aria-label="Upvote variant"
          aria-pressed={vote?.direction === "up"}
          disabled={submitting}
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
          aria-label="Downvote variant"
          aria-pressed={vote?.direction === "down"}
          disabled={submitting}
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
          currentVariantSlug={variant.slug}
          variantId={variant.id}
          guideTitle={guide.title}
          menuItems={guideMenuItems}
          isOfficial={variant.is_official}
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
      </GuideReader>

      <DownvoteInspection target={{ guideId: variant.id }} />
    </div>
  );
}
