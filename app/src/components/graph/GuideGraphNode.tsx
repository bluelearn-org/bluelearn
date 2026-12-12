import { Handle, Position } from "@xyflow/react";
import type { ReactNode } from "react";
import type { GraphDirection } from "@/lib/graphDirection";
import { Card, CardHeader } from "@/components/ui/card";
import { GRAPH_HANDLES } from "@/lib/graphDirection";
import { cn } from "@/lib/utils";

// The walkthrough's GraphNodeData satisfies this as is; the design canvas has
// no level or duration, so the footer waits for both.
export type GuideGraphNodeData = {
  title: string;
  summary?: string | null;
  level?: number;
  duration_minutes?: number;
  isTarget: boolean;
  isHovered: boolean;
  isDimmed: boolean;
  direction?: GraphDirection;
  // Long enough along the port side for each arrow to keep its own port.
  faceLength?: number;
};

const DOT_ON_SIDE = {
  [Position.Top]: "-top-1 h-2 w-8",
  [Position.Bottom]: "-bottom-1 h-2 w-8",
  [Position.Left]: "-left-1 h-8 w-2",
  [Position.Right]: "-right-1 h-8 w-2",
};

type GuideGraphNodeProps = {
  data: GuideGraphNodeData;
  isSelected: boolean;
  // Sits left of the title, for per-graph controls like the curation checkbox.
  leading?: ReactNode;
  // Floats over the card's top-right corner.
  badge?: ReactNode;

  isRequest?: boolean;

  handles?: { target: Position; source: Position; className: string };
  fixedWidth?: boolean; // Match the canvas column.
  focusOnHover?: boolean; // Canvas glow; other graphs keep the hover tint.
};

export function GuideGraphNode({
  data,
  isSelected,
  leading,
  badge,
  isRequest = false,
  handles,
  fixedWidth = false,
  focusOnHover = false,
}: GuideGraphNodeProps) {
  const {
    isTarget,
    title,
    summary,
    duration_minutes,
    level,
    isHovered,
    isDimmed,
    direction = "horizontal",
    faceLength,
  } = data;
  const { target, source } = handles ?? GRAPH_HANDLES[direction];
  const faceSize =
    direction === "horizontal"
      ? { minHeight: faceLength }
      : { minWidth: faceLength };

  let kind = isRequest ? "Guide request" : "Guide";
  if (isTarget) kind = isRequest ? "Target request" : "Target guide";

  return (
    <div
      className={cn(
        "relative cursor-pointer transition-opacity duration-150 select-none",
        fixedWidth ? "w-[260px]" : "w-max min-w-[260px]",
        isDimmed && "opacity-30"
      )}
    >
      <Card
        style={faceSize}
        className={cn(
          "group relative justify-between gap-0! py-0 ring-0 transition-colors",
          !fixedWidth && "max-w-sm",
          isTarget && "border-primary/60! bg-primary/10",
          isRequest && "border-dashed!",
          isHovered && (isTarget ? "bg-primary/15" : "bg-muted"),
          isSelected &&
            "border-primary! outline-2 outline-offset-2 outline-primary",
          focusOnHover &&
            isHovered &&
            "shadow-[0_0_16px_0]! ring-2! shadow-primary/40 ring-primary"
        )}
      >
        <CardHeader className="[container-type:normal] gap-1 py-3.5">
          <div className="flex items-start gap-3">
            {leading}
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">{kind}</p>
              <h3 className="wrap-anywhere">{title}</h3>
              {isRequest && summary && (
                <p className="text-sm wrap-anywhere text-muted-foreground">
                  {summary}
                </p>
              )}
            </div>
          </div>
        </CardHeader>

        {level !== undefined && duration_minutes !== undefined && (
          <dl className="grid grid-cols-2 border-t text-sm tabular-nums">
            <div className="border-r px-(--card-spacing) py-2.5">
              <dt className="text-xs text-muted-foreground">Level</dt>
              <dd className="font-semibold">{level}</dd>
            </div>
            <div className="px-(--card-spacing) py-2.5">
              <dt className="text-xs text-muted-foreground">Duration</dt>
              <dd className="font-semibold">
                {duration_minutes > 0 ? `${duration_minutes} min` : "--"}
              </dd>
            </div>
          </dl>
        )}
      </Card>

      {badge}

      {/* After the Card, so the handles paint over it and stay clickable. */}
      <Handle
        type="target"
        position={target}
        className={
          handles?.className ??
          cn(DOT_ON_SIDE[target], "rounded-full !border-none !bg-primary/40")
        }
      />

      <Handle
        type="source"
        position={source}
        className={
          handles?.className ??
          cn(DOT_ON_SIDE[source], "rounded-full !border-none !bg-primary/40")
        }
      />
    </div>
  );
}
