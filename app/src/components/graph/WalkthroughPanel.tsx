import { Link } from "@tanstack/react-router";
import { ArrowLeft, PanelLeftClose, X } from "lucide-react";
import type { Objective, Walkthrough } from "@bluelearn/schemas";
import type { BreadcrumbOrigin } from "@/lib/breadcrumbs";
import type { ObjectiveGuideSearch } from "@/lib/objectiveSnapshot";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";

type GuideContext = {
  targetSlug: string;
  targetTitle: string;
  // The objective the reader was opened from, handed back on return so it
  // keeps its place in the sequence.
  objectiveSearch?: ObjectiveGuideSearch;
};

// The objective page already sits around this panel, so it offers no way back.
// A request has no guide to open, and a preview must not navigate away from
// its unsaved draft.
type ObjectiveContext = {
  objective: Pick<Objective, "slug" | "title">;
  guideSlug: string | null;
  isRequest: boolean;
  preview: boolean;
  // The objective page opens the panel from a node click and offers a way to
  // fold it back into the rail.
  onClose?: () => void;
};

type WalkthroughPanelProps = {
  node: Walkthrough["nodes"][number];
  breadcrumbOrigin?: BreadcrumbOrigin;
  // Set below md, where the panel is a bottom sheet over the graph instead of
  // an aside. Leave it unset for the in-flow panel.
  mobileSheet?: { open: boolean; onClose: () => void };
} & (GuideContext | ObjectiveContext);

export function WalkthroughPanel(props: WalkthroughPanelProps) {
  const { node, breadcrumbOrigin, mobileSheet } = props;
  const isRequest = "objective" in props && props.isRequest;
  const onClose = "objective" in props ? props.onClose : undefined;

  let back: { label: string; path: string } | null;
  let openSlug: string | null;
  let openOrigin: BreadcrumbOrigin | undefined;
  let backSearch: ObjectiveGuideSearch = {};
  let openSearch: ObjectiveGuideSearch = {};

  if ("objective" in props) {
    const title = props.objective.title ?? "Untitled objective";

    back = null;
    openSlug = props.preview ? null : props.guideSlug;
    openSearch = { objective: props.objective.slug };
    openOrigin = {
      type: "objective",
      title,
      path: `/objectives/${props.objective.slug}`,
    };
  } else {
    const { targetSlug, targetTitle, objectiveSearch = {} } = props;

    back = { label: targetTitle, path: `/guides/${targetSlug}` };
    backSearch = objectiveSearch;
    openSlug = node.slug;
    // Opening the target keeps the trail the user arrived by; opening a
    // prerequisite makes the target the origin, since that is what led here.
    openOrigin =
      node.slug === targetSlug
        ? breadcrumbOrigin
        : { type: "guide", title: targetTitle, path: back.path };
    openSearch = node.slug === targetSlug ? objectiveSearch : {};
  }

  const backLink = back ? (
    <Link
      to={back.path}
      search={backSearch}
      state={{ breadcrumbOrigin }}
      className="flex min-h-(--demo-control) items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">Back to {back.label}</span>
    </Link>
  ) : null;

  const tagList =
    node.tags.length > 0 ? (
      <div className="flex flex-wrap gap-1.5">
        {node.tags.map((tag) => (
          <Badge
            key={tag.slug}
            variant="outline"
            className="h-auto max-w-full border-badge-border bg-badge wrap-anywhere whitespace-normal text-badge-foreground"
          >
            {tag.name}
          </Badge>
        ))}
      </div>
    ) : null;

  const stats = (
    <dl className="grid grid-cols-2 gap-4 border-y py-3 text-sm tabular-nums">
      <div>
        <dt className="text-xs text-muted-foreground">Level</dt>
        <dd className="font-semibold">{node.level}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Duration</dt>
        <dd className="font-semibold">
          {node.duration_minutes > 0 ? `${node.duration_minutes} min` : "--"}
        </dd>
      </div>
    </dl>
  );

  const openLink = openSlug ? (
    <Link
      to="/guides/$slug"
      params={{ slug: openSlug }}
      search={openSearch}
      state={{ breadcrumbOrigin: openOrigin }}
      className="btn-pri w-full"
    >
      Open Guide
    </Link>
  ) : null;

  const summaryHeading = isRequest ? "About this request" : "About this guide";

  if (mobileSheet) {
    // Radix supplies the dialog role, focus trap, Escape, background inerting,
    // scroll lock and focus return. Title and summary name and describe it.
    return (
      <Sheet
        open={mobileSheet.open}
        onOpenChange={(open) => {
          if (!open) mobileSheet.onClose();
        }}
      >
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="max-h-[85dvh] gap-0 rounded-t-xl p-0"
          {...(node.summary ? {} : { "aria-describedby": undefined })}
        >
          <div className="flex shrink-0 items-start justify-between gap-3 px-6 pt-3">
            <div className="min-w-0 space-y-1 pt-2">
              {isRequest && (
                <p className="text-xs text-muted-foreground">Guide request</p>
              )}
              <SheetTitle className="type-heading wrap-anywhere">
                {node.title}
              </SheetTitle>
            </div>
            <SheetClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close guide panel"
                className="size-11 text-muted-foreground"
              >
                <X className="size-5" />
              </Button>
            </SheetClose>
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
            {backLink}
            {tagList}
            {stats}
            {node.summary && (
              <div className="space-y-2">
                <h3>{summaryHeading}</h3>
                <SheetDescription className="text-sm wrap-anywhere whitespace-pre-line">
                  {node.summary}
                </SheetDescription>
              </div>
            )}
          </div>

          {openLink && (
            <div className="shrink-0 border-t px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {openLink}
            </div>
          )}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <aside
      className={
        "objective" in props
          ? "flex min-w-0 flex-col gap-4 py-2"
          : "flex min-w-0 flex-col gap-4 overflow-y-auto p-6 md:h-full"
      }
    >
      {backLink}

      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 space-y-1 self-center">
          {isRequest && (
            <p className="text-xs text-muted-foreground">Guide request</p>
          )}
          <h2 className="wrap-anywhere">{node.title}</h2>
        </div>
        {onClose && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close panel"
            title="Close panel"
            className="text-muted-foreground"
          >
            <PanelLeftClose className="size-5" />
          </Button>
        )}
      </div>

      {tagList}

      {stats}

      {node.summary && (
        <div className="space-y-2">
          <h3>{summaryHeading}</h3>
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {node.summary}
          </p>
        </div>
      )}

      {openLink}
    </aside>
  );
}
