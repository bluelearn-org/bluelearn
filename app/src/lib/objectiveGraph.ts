import type {
  GuideListItem,
  ObjectiveSnapshot,
  Walkthrough,
} from "@bluelearn/schemas";
import { buildSubObjectives, nodeLabel } from "@/lib/objectiveSnapshot";

type GraphEdge = Walkthrough["edges"][number];

// What the reader needs beyond what the shared walkthrough renderer draws.
// guideSlug stays null for a request, and for a guide whose base has no slug,
// so neither ever gets an Open Guide link.
type ReaderNode = {
  guideSlug: string | null;
  isRequest: boolean;
  isTarget: boolean;
};

// Only drawn edges define prerequisite levels. Reading order can move a card
// to another row without making it a prerequisite. Nodes use revision IDs as
// slugs because requests have no guide slug. The frozen projection lives beside
// the curator's own edges (publish_objective_revision), so projected_edges is
// never read here.
export function buildObjectiveGraph(
  snapshot: Pick<ObjectiveSnapshot, "nodes" | "drawn_edges" | "orders">,
  guides: Array<GuideListItem>
) {
  const edges = dedupe(
    snapshot.drawn_edges.map((edge) => ({
      from_id: edge.from_node_id,
      to_id: edge.to_node_id,
    }))
  );
  const ids = snapshot.nodes.map((node) => node.id);
  const levels = graphDepths(ids, edges);
  const { steps, readingEdges } = readingPath(snapshot, edges);
  const readingOrder = readingEdges.length
    ? {
        edges: readingEdges,
        rows: graphDepths(ids, edges.concat(readingEdges), levels),
      }
    : undefined;

  const guideBySlug = new Map(guides.map((guide) => [guide.slug, guide]));
  const nodes = new Map<string, ReaderNode>();

  const walkthroughNodes = snapshot.nodes.map((node) => {
    const isRequest = node.guide_base_id === null;
    const guide = node.slug ? guideBySlug.get(node.slug) : undefined;

    nodes.set(node.id, {
      guideSlug: isRequest ? null : node.slug,
      isRequest,
      isTarget: node.is_target,
    });

    return {
      id: node.id,
      slug: node.id,
      title: nodeLabel(node),
      summary: isRequest ? node.summary : (guide?.summary ?? null),
      level: levels.get(node.id)!,
      duration_minutes: guide?.duration_minutes ?? 0,
      tags: guide?.tags ?? [],
    };
  });

  return {
    walkthrough: { nodes: walkthroughNodes, edges, readingOrder },
    steps,
    nodes,
    defaultId: defaultTargetId(snapshot) ?? snapshot.nodes.at(0)?.id ?? null,
  };
}

function readingPath(
  snapshot: Pick<ObjectiveSnapshot, "nodes" | "orders">,
  drawn: Array<GraphEdge>
) {
  const seen = new Set(drawn.map(edgeKey));
  const readingEdges: Array<GraphEdge> = [];
  const ordered = new Map<string, ObjectiveSnapshot["nodes"][number]>();

  // The rail lists shared guides once. Only consecutive steps within the
  // same milestone form a recommendation, never the flattened rail order.
  for (const { steps } of buildSubObjectives(snapshot)) {
    let previous: string | undefined;

    for (const step of steps) {
      ordered.set(step.id, step);

      if (!step.is_included) continue;
      if (previous && previous !== step.id) {
        const edge = { from_id: previous, to_id: step.id };
        const key = edgeKey(edge);

        if (!seen.has(key)) {
          seen.add(key);
          readingEdges.push(edge);
        }
      }

      previous = step.id;
    }
  }

  for (const step of snapshot.nodes) ordered.set(step.id, step);

  return { steps: Array.from(ordered.values()), readingEdges };
}

// The reader opens where the curator pointed: the featured target, otherwise
// the first target in the curator's order, the same order the linear view uses.
export function defaultTargetId(snapshot: Pick<ObjectiveSnapshot, "nodes">) {
  const position = (node: ObjectiveSnapshot["nodes"][number]) =>
    node.target_position ?? Number.POSITIVE_INFINITY;

  return (
    snapshot.nodes
      .filter((node) => node.is_included && node.is_target)
      .sort(
        (a, b) =>
          Number(b.is_featured) - Number(a.is_featured) ||
          position(a) - position(b)
      )
      .at(0)?.id ?? null
  );
}

function edgeKey(edge: GraphEdge) {
  return JSON.stringify([edge.from_id, edge.to_id]);
}

function dedupe(edges: Array<GraphEdge>): Array<GraphEdge> {
  const seen = new Set<string>();
  return edges.filter((edge) => {
    const key = edgeKey(edge);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Longest prerequisite path keeps every parent below its dependents, even when
// several targets share prerequisites or a node has several parents.
function graphDepths(
  ids: Array<string>,
  edges: Array<GraphEdge>,
  fallback?: Map<string, number>
) {
  const levels = new Map(ids.map((id) => [id, 0]));
  const remaining = new Map(ids.map((id) => [id, 0]));
  const dependents = new Map<string, Array<string>>();

  for (const edge of edges) {
    remaining.set(edge.to_id, remaining.get(edge.to_id)! + 1);

    const list = dependents.get(edge.from_id) ?? [];
    list.push(edge.to_id);
    dependents.set(edge.from_id, list);
  }

  const ready = ids.filter((id) => remaining.get(id) === 0);

  for (const id of ready) {
    for (const dependent of dependents.get(id) ?? []) {
      levels.set(
        dependent,
        Math.max(levels.get(dependent)!, levels.get(id)! + 1)
      );

      const count = remaining.get(dependent)! - 1;
      remaining.set(dependent, count);
      if (count === 0) ready.push(dependent);
    }
  }

  // Two milestones can recommend opposite orders. Keep both arrows and
  // fall back to the prerequisite layout if the combined graph cycles.
  return fallback && ready.length !== ids.length ? fallback : levels;
}
