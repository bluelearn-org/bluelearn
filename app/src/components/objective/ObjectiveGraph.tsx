import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Clock, Layers, PanelLeftOpen } from "lucide-react";
import type {
  GuideListItem,
  Objective,
  ObjectiveSnapshot,
} from "@bluelearn/schemas";
import { PathStepNumber } from "@/components/PathStepNumber";
import { ReadingSidebar } from "@/components/sidebar/ReadingSidebar";
import { formatDuration } from "@/lib/guideUtils";
import { guideAnchor, stepLabel } from "@/lib/objectiveSnapshot";
import { GuideGraph } from "@/components/graph/GuideGraph";
import { WalkthroughNode } from "@/components/graph/WalkthroughNode";
import { WalkthroughPanel } from "@/components/graph/WalkthroughPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buildObjectiveGraph, defaultTargetId } from "@/lib/objectiveGraph";

const nodeTypes = { walkthroughNode: WalkthroughNode };

type ObjectiveGraphProps = {
  header?: React.ReactNode;
  objective: Pick<Objective, "slug" | "title">;
  snapshot: ObjectiveSnapshot;
  guides: Array<GuideListItem>;
  // Owned by the page so a switch to the linear view and back keeps it.
  // A null selection highlights the default target.
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  // The contribution preview renders an unsaved draft, so nothing may
  // navigate away from it.
  preview?: boolean;
};

// Inspecting a prerequisite must not change the reader's active target.
// The initial ids restore a place the learner left; an id that is not a
// target falls back to the default like any other.
export function useObjectiveSelection(
  snapshot: Pick<ObjectiveSnapshot, "nodes">,
  initial: { selectedId?: string | null; targetId?: string | null } = {}
) {
  const [selectedId, setSelectedId] = useState<string | null>(
    initial.selectedId ?? null
  );
  const [chosenTargetId, setChosenTargetId] = useState<string | null>(
    initial.targetId ?? null
  );

  const isTarget = (id: string) =>
    snapshot.nodes.some(
      (node) => node.id === id && node.is_included && node.is_target
    );

  const targetId =
    chosenTargetId !== null && isTarget(chosenTargetId)
      ? chosenTargetId
      : defaultTargetId(snapshot);

  const select = (id: string | null) => {
    setSelectedId(id);
    if (id !== null && isTarget(id)) setChosenTargetId(id);
  };

  return { selectedId, targetId, select };
}

export function ObjectiveGraph({
  header,
  objective,
  snapshot,
  guides,
  selectedId,
  onSelect,
  preview = false,
}: ObjectiveGraphProps) {
  const { walkthrough, nodes, defaultId, steps } = useMemo(
    () => buildObjectiveGraph(snapshot, guides),
    [snapshot, guides]
  );

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const selectedNode =
    walkthrough.nodes.find((node) => node.id === selectedId) ??
    walkthrough.nodes.find((node) => node.id === defaultId);
  const selectedNodeId = selectedNode?.id;

  const getNodeState = useCallback(
    (id: string) => ({
      isSelected: id === selectedNodeId,
      isTarget: nodes.get(id)!.isTarget,
      isRequest: nodes.get(id)!.isRequest,
    }),
    [selectedNodeId, nodes]
  );

  useEffect(() => {
    if (!isFullscreen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsFullscreen(false);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen]);

  if (!selectedNode) {
    return (
      <p className="text-sm text-muted-foreground">
        This objective has no included guides yet.
      </p>
    );
  }

  const selected = nodes.get(selectedNode.id)!;
  const count = walkthrough.nodes.length;
  const mapSize = count <= 3 ? "small" : count <= 12 ? "medium" : "large";
  const graph = (
    <div
      data-map-size={isFullscreen ? undefined : preview ? "small" : mapSize}
      className={
        isFullscreen
          ? "fixed inset-0 z-50 bg-background"
          : "min-w-0 overflow-hidden bg-background"
      }
    >
      <GuideGraph
        walkthroughData={walkthrough}
        targetSlug={objective.slug}
        hoveredGuide={hoveredId}
        onHoverGuide={setHoveredId}
        nodeType="walkthroughNode"
        nodeTypes={nodeTypes}
        getNodeState={getNodeState}
        onNodeClick={onSelect}
        focusNodeId={preview ? undefined : selectedId}
        initialNodeId={selectedNode.id}
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => setIsFullscreen((value) => !value)}
        showFitView={walkthrough.nodes.length > 1}
      />
    </div>
  );

  if (preview) {
    // Closed, the panel folds into a rail; the rail opens on the default node.
    const isOpen = selectedId !== null;

    return (
      <div
        className={
          isOpen
            ? "flex flex-col-reverse gap-4 md:grid md:grid-cols-[320px_minmax(0,1fr)] md:gap-6"
            : "flex flex-col-reverse gap-3 md:grid md:grid-cols-[var(--demo-control)_minmax(0,1fr)]"
        }
      >
        {isOpen ? (
          <WalkthroughPanel
            node={selectedNode}
            objective={objective}
            guideSlug={selected.guideSlug}
            isRequest={selected.isRequest}
            preview={preview}
            onClose={() => onSelect(null)}
          />
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onSelect(selectedNode.id)}
            aria-label="Open panel"
            title="Open panel"
            className="self-center text-muted-foreground md:mt-2 md:self-start"
          >
            <PanelLeftOpen className="size-5" />
          </Button>
        )}
        {graph}
      </div>
    );
  }

  return (
    <div className="min-w-0 pt-flow pb-group">
      {header}
      <div data-demo="reader-page" className="flex flex-col md:grid">
        <PathSidebar
          objective={objective}
          steps={steps}
          onSelect={onSelect}
          detail={selectedNode}
          guideSlug={selected.guideSlug}
          isRequest={selected.isRequest}
        />
        {graph}
      </div>
    </div>
  );
}

type PathSidebarProps = Pick<ObjectiveGraphProps, "objective" | "onSelect"> & {
  steps: ObjectiveSnapshot["nodes"];
  detail: ReturnType<
    typeof buildObjectiveGraph
  >["walkthrough"]["nodes"][number];
  guideSlug: string | null;
  isRequest: boolean;
};

function PathSidebar({
  objective,
  steps,
  onSelect,
  detail,
  guideSlug,
  isRequest,
}: PathSidebarProps) {
  const current = steps.findIndex((step) => step.id === detail.id);
  const title = objective.title ?? "Untitled objective";

  return (
    <ReadingSidebar
      title={title}
      currentTitle={stepLabel(steps[current])}
      items={steps}
      current={current}
      onSelect={onSelect}
    >
      <nav
        data-path-sidebar
        aria-label="Learning path"
        className="px-(--outline-inset)"
      >
        <div
          data-path-heading
          className="sticky top-0 z-10 mb-3 flex items-center justify-between gap-lead border-b pb-3"
        >
          <h2 className="type-subheading">Learning path</h2>
          <span className="shrink-0 text-sm tabular-nums">
            {current + 1} / {steps.length}
          </span>
        </div>
        <ol data-path-steps>
          {steps.map((step, index) => (
            <li key={step.id}>
              <Button
                variant="ghost"
                type="button"
                aria-current={current === index ? "location" : undefined}
                onClick={() => onSelect(step.id)}
                className="w-full justify-start text-left whitespace-normal"
              >
                <PathStepNumber hiddenLabel>{index + 1}</PathStepNumber>
                <span className="min-w-0 wrap-anywhere">{stepLabel(step)}</span>
              </Button>
              {current === index && (
                <div data-step-details>
                  <div className="flex flex-wrap items-center gap-x-flow gap-y-lead text-xs tabular-nums">
                    <span className="flex items-center gap-lead">
                      <Layers aria-hidden size="1em" />
                      {isRequest ? "Guide request" : "Level " + detail.level}
                    </span>
                    {detail.duration_minutes > 0 && (
                      <span className="flex items-center gap-lead">
                        <Clock aria-hidden size="1em" />
                        {formatDuration(detail.duration_minutes)}
                      </span>
                    )}
                  </div>
                  {detail.summary && (
                    <p className="wrap-anywhere">{detail.summary}</p>
                  )}
                  {detail.tags.length > 0 && (
                    <div className="flex flex-wrap gap-lead text-xs">
                      {detail.tags.map((tag) => (
                        <Badge
                          key={tag.slug}
                          variant="outline"
                          className="h-auto max-w-full bg-background wrap-anywhere whitespace-normal text-inherit"
                        >
                          {tag.name}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {guideSlug && (
                    <Button asChild variant="outline">
                      <Link
                        to="/guides/$slug"
                        params={{ slug: guideSlug }}
                        search={{ objective: objective.slug }}
                        state={{
                          breadcrumbOrigin: {
                            type: "objective",
                            title,
                            path: `/objectives/${objective.slug}`,
                            hash: guideAnchor(guideSlug),
                          },
                        }}
                      >
                        Open Guide <ArrowRight aria-hidden />
                      </Link>
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      </nav>
    </ReadingSidebar>
  );
}
