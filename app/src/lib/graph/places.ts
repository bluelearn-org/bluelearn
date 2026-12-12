import type { GraphDirection } from "@/lib/graphDirection";
import { CARD_GAP, LANE_GAP } from "@/lib/graphArrowLanes";
import { LEVEL_AXIS, gridPoint } from "@/lib/graphDirection";

// Cards keep the grid's spacing unless their sizes or arrows need more:
// cards of one level are stacked by size, and the gap between two levels
// holds one lane for every arrow crossing it.
export function sizedCentres(
  levels: ReadonlyArray<ReadonlyArray<string>>,
  arrows: ReadonlyArray<{ source: string; target: string }>,
  sizes: ReadonlyMap<string, { width: number; height: number }>,
  direction: GraphDirection,
  { nodeSpacing, levelSpacing }: { nodeSpacing: number; levelSpacing: number }
) {
  const alongLevels = LEVEL_AXIS[direction] === "x" ? "width" : "height";
  const across = alongLevels === "width" ? "height" : "width";
  const extent = (slug: string, side: "width" | "height") =>
    sizes.get(slug)?.[side] ?? 0;

  const levelOf = new Map<string, number>();
  levels.forEach((slugs, at) => {
    for (const slug of slugs) levelOf.set(slug, at);
  });

  // An arrow may turn in any gap it crosses, so each gap counts all of them.
  const crossing = levels.map(() => 0);
  for (const { source, target } of arrows) {
    const from = levelOf.get(source);
    const to = levelOf.get(target);

    if (from === undefined || to === undefined) continue;

    for (let gap = Math.min(from, to); gap < Math.max(from, to); gap++)
      crossing[gap]++;
  }

  const centres = new Map<string, { x: number; y: number }>();
  let level = 0;
  let previousDepth = 0;
  levels.forEach((slugs, at) => {
    let depth = 0;
    for (const slug of slugs)
      depth = Math.max(depth, extent(slug, alongLevels));

    if (at > 0) {
      const reach = (previousDepth + depth) / 2;
      const lanes = crossing[at - 1] * LANE_GAP + 2 * CARD_GAP;
      level += Math.max(levelSpacing, reach + lanes);
    }

    previousDepth = depth;
    const offsets = [0];
    for (let i = 1; i < slugs.length; i++) {
      const reach =
        (extent(slugs[i - 1], across) + extent(slugs[i], across)) / 2;

      offsets.push(
        offsets[i - 1] + Math.max(nodeSpacing, reach + 2 * CARD_GAP)
      );
    }

    const middle = offsets[offsets.length - 1] / 2;
    slugs.forEach((slug, i) => {
      centres.set(
        slug,
        gridPoint(direction, { level, across: offsets[i] - middle })
      );
    });
  });

  return centres;
}
