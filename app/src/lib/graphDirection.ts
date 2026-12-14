import { useSyncExternalStore } from "react";
import { Position } from "@xyflow/react";

// horizontal reads left to right, vertical top to bottom. Either way a
// prerequisite comes before the guide that needs it.
export type GraphDirection = "horizontal" | "vertical";

// Tailwind's md breakpoint.
const wideQuery = "(min-width: 768px)";

const subscribeToWidth = (onChange: () => void) => {
  const query = window.matchMedia(wideQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

const getDirection = (): GraphDirection =>
  window.matchMedia(wideQuery).matches ? "horizontal" : "vertical";
const getServerDirection = (): GraphDirection => "horizontal";

export function useGraphDirection() {
  return useSyncExternalStore(
    subscribeToWidth,
    getDirection,
    getServerDirection
  );
}

// An edge leaves its prerequisite from the source side and enters the next
// level through the target side.
export const GRAPH_HANDLES = {
  horizontal: { target: Position.Left, source: Position.Right },
  vertical: { target: Position.Top, source: Position.Bottom },
} satisfies Record<GraphDirection, { target: Position; source: Position }>;

// Levels advance along this axis; the cards of one level spread along the other.
export const LEVEL_AXIS = {
  horizontal: "x",
  vertical: "y",
} as const satisfies Record<GraphDirection, "x" | "y">;

export function gridPoint(
  direction: GraphDirection,
  { level, across }: { level: number; across: number }
) {
  return LEVEL_AXIS[direction] === "x"
    ? { x: level, y: across }
    : { x: across, y: level };
}
