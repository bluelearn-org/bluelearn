import { useEffect, useMemo } from "react";
import { MarkerType, useEdgesState, useNodesState } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import type { Walkthrough } from "@bluelearn/schemas";
import type { GraphDirection } from "@/lib/graphDirection";
import { orderedLevels } from "@/lib/graph/levelOrder";
import { sizedCentres } from "@/lib/graph/places";
import { EDGE_COLOR, EDGE_WIDTH, LIT_EDGE_WIDTH } from "@/lib/graphArrowInk";
import { LANE_GAP, routeGraphArrows } from "@/lib/graphArrowLanes";

type WalkthroughNode = Walkthrough["nodes"][number];

// What the hook writes into every xyflow node's data. id and slug are dropped
// because xyflow keys by slug already.
export type GraphNodeData = Omit<WalkthroughNode, "id" | "slug"> & {
  isTarget: boolean;
  isHovered: boolean;
  isDimmed: boolean;
  direction: GraphDirection;
  center: { x: number; y: number };
  faceLength?: number;
};

type NodeState = Record<string, unknown>;

export type LayoutGraph = Walkthrough & {
  readingOrder?: {
    rows: ReadonlyMap<string, number>;
    edges: Walkthrough["edges"];
  };
};

type UseGraphLayoutProps = {
  walkthroughData: LayoutGraph;
  targetSlug: string;
  hoveredGuide: string | null;
  nodeType: string;
  direction: GraphDirection;
  nodeWidth: number;
  nodeSpacing: number;
  levelSpacing: number;
  getNodeState?: (slug: string) => NodeState;
};

export function getTargetPrerequisiteWalkthrough(
  walkthroughData: Walkthrough,
  targetSlug: string
) {
  const target = walkthroughData.nodes.find((node) => node.slug === targetSlug);

  if (!target) return { nodes: [], edges: [] };

  const incoming = new Map<string, Array<string>>();
  for (const edge of walkthroughData.edges) {
    const prerequisites = incoming.get(edge.to_id);

    if (prerequisites) {
      prerequisites.push(edge.from_id);
    } else {
      incoming.set(edge.to_id, [edge.from_id]);
    }
  }

  const reachable = new Set([target.id]);
  const pending = [target.id];
  while (pending.length > 0) {
    const nodeId = pending.pop()!;
    for (const prerequisiteId of incoming.get(nodeId) ?? []) {
      if (!reachable.has(prerequisiteId)) {
        reachable.add(prerequisiteId);
        pending.push(prerequisiteId);
      }
    }
  }

  const nodes = walkthroughData.nodes.filter((node) => reachable.has(node.id));
  const nodeIds = new Set(nodes.map((node) => node.id));

  return {
    nodes,
    edges: walkthroughData.edges.filter(
      (edge) => nodeIds.has(edge.from_id) && nodeIds.has(edge.to_id)
    ),
  };
}

export function useGraphLayout({
  walkthroughData,
  targetSlug,
  hoveredGuide,
  nodeType,
  direction,
  nodeWidth,
  nodeSpacing,
  levelSpacing,
  getNodeState,
}: UseGraphLayoutProps) {
  const graph = useMemo(() => readerGraph(walkthroughData), [walkthroughData]);
  const [flowNodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [flowEdges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  useEffect(() => {
    setNodes(graph.nodes);
    setEdges(graph.edges);
  }, [graph, setNodes, setEdges]);

  // The server has no measured cards to place. Order once when xyflow mounts.
  const mounted = flowNodes.length > 0;
  const levels = useMemo(
    () => (mounted ? orderedLevels(graph.levels, graph.edges) : []),
    [graph, mounted]
  );

  // Keep xyflow's measurements across direction changes. Hover and selection
  // only decorate these positions; neither can trigger the spacing pass.
  const layout = useMemo(() => {
    const sizes = new Map<string, { width: number; height: number }>();
    for (const { id, measured } of flowNodes) {
      if (measured?.width && measured.height)
        sizes.set(id, { width: measured.width, height: measured.height });
    }

    const centres = sizedCentres(levels, graph.edges, sizes, direction, {
      nodeSpacing,
      levelSpacing,
    });
    const nodes: Array<Node> = [];
    for (const node of flowNodes) {
      const center = centres.get(node.id);

      if (!center) continue;

      const size = sizes.get(node.id);
      const position = {
        x: center.x - (size?.width ?? nodeWidth) / 2,
        y: center.y - (size?.height ?? 0) / 2,
      };
      nodes.push({
        ...node,
        type: nodeType,
        position,
        data: {
          ...node.data,
          direction,
          center,
          isTarget: node.id === targetSlug,
        },
      });
    }

    return {
      nodes,
      isLayoutSettled:
        nodes.length > 0 &&
        nodes.length === centres.size &&
        sizes.size === nodes.length,
    };
  }, [
    graph,
    levels,
    flowNodes,
    direction,
    nodeWidth,
    nodeSpacing,
    levelSpacing,
    nodeType,
    targetSlug,
  ]);

  const highlighted = useMemo(() => {
    if (hoveredGuide === null) return null;

    const lit = new Set<string>();
    for (const adjacency of [graph.prereqs, graph.dependents]) {
      const pending = [hoveredGuide];
      const visited = new Set<string>();
      while (pending.length > 0) {
        const slug = pending.pop()!;

        if (visited.has(slug)) continue;

        visited.add(slug);
        lit.add(slug);
        pending.push(...(adjacency.get(slug) ?? []));
      }
    }

    return lit;
  }, [graph, hoveredGuide]);

  const nodes = useMemo(() => {
    if (!highlighted && !getNodeState) return layout.nodes;

    return layout.nodes.map((node) => {
      const isHovered = node.id === hoveredGuide;
      const isDimmed = highlighted !== null && !highlighted.has(node.id);

      if (!getNodeState && !isHovered && !isDimmed) return node;

      return {
        ...node,
        data: { ...node.data, ...getNodeState?.(node.id), isHovered, isDimmed },
      };
    });
  }, [layout, highlighted, hoveredGuide, getNodeState]);

  const geometry = layout.isLayoutSettled ? layout.nodes : null;
  const routed = useMemo(() => {
    if (!geometry || !flowEdges.length) return flowEdges;

    const cards = geometry.map(({ id, position, measured }) => ({
      id,
      ...position,
      width: measured!.width!,
      height: measured!.height!,
    }));
    const paths = routeGraphArrows(cards, flowEdges, direction);

    return flowEdges.map((edge) => {
      const path = paths.get(edge.id);

      return path
        ? { ...edge, type: "routed", data: { ...edge.data, path } }
        : edge;
    });
  }, [geometry, flowEdges, direction]);

  const edges = useMemo(() => {
    if (!highlighted) return routed;

    return routed.map((edge): Edge => {
      const active =
        highlighted.has(edge.source) && highlighted.has(edge.target);

      if (!active) return { ...edge, style: { ...edge.style, opacity: 0.2 } };

      const color = "var(--primary)";

      return {
        ...edge,
        style: {
          ...edge.style,
          stroke: color,
          strokeWidth: edge.data?.readingOrder ? 4 : LIT_EDGE_WIDTH,
        },
        zIndex: 1,
        markerEnd: { type: MarkerType.ArrowClosed, color },
      };
    });
  }, [routed, highlighted]);

  return {
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    setNodes,
    geometry,
  };
}

function readerGraph({ nodes, edges, readingOrder }: LayoutGraph) {
  const idToSlug = new Map<string, string>();
  const prereqs = new Map<string, Array<string>>();
  const dependents = new Map<string, Array<string>>();
  const rows = new Map<number, Array<string>>();
  const ports = new Map<string, { in: number; out: number }>();
  for (const node of nodes) {
    idToSlug.set(node.id, node.slug);
    prereqs.set(node.slug, []);
    dependents.set(node.slug, []);
    ports.set(node.slug, { in: 0, out: 0 });

    const row = readingOrder?.rows.get(node.id) ?? node.level;
    const slugs = rows.get(row);

    if (slugs) slugs.push(node.slug);
    else rows.set(row, [node.slug]);
  }

  for (const { from_id, to_id } of edges) {
    const source = idToSlug.get(from_id);
    const target = idToSlug.get(to_id);

    if (!source || !target) continue;

    prereqs.get(target)!.push(source);
    dependents.get(source)!.push(target);
  }

  // Reduce prerequisites before adding suggestions: a reading path can
  // highlight a guide, but cannot replace a real dependency.
  const drawn: Array<Edge> = [];
  for (const [target, sources] of prereqs) {
    for (const source of sources) {
      if (
        sources.some(
          (other) => other !== source && isAncestor(prereqs, source, other)
        )
      )
        continue;

      drawn.push({
        id: JSON.stringify([source, target]),
        source,
        target,
        type: "step",
        style: { stroke: EDGE_COLOR, strokeWidth: EDGE_WIDTH },
        animated: false,
        zIndex: 0,
        markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_COLOR },
      });
    }
  }

  for (const { from_id, to_id } of readingOrder?.edges ?? []) {
    const source = idToSlug.get(from_id)!;
    const target = idToSlug.get(to_id)!;
    prereqs.get(target)!.push(source);
    dependents.get(source)!.push(target);
    drawn.push({
      id: JSON.stringify([source, target]),
      source,
      target,
      type: "step",
      ariaLabel: "Suggested reading order",
      data: { readingOrder: true },
      style: {
        stroke: "var(--primary)",
        strokeWidth: 3,
        strokeDasharray: "1 9",
        strokeLinecap: "round",
      },
      markerEnd: { type: MarkerType.ArrowClosed, color: "var(--primary)" },
    });
  }

  for (const { source, target } of drawn) {
    ports.get(source)!.out++;
    ports.get(target)!.in++;
  }

  const levels = Array.from(rows.keys())
    .sort((a, b) => a - b)
    .map((row) => rows.get(row)!);
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const cards: Array<Node> = [];
  for (const slugs of levels) {
    for (const slug of slugs) {
      const node = bySlug.get(slug)!;
      const count = ports.get(slug)!;
      const busiestSide = Math.max(count.in, count.out);
      cards.push({
        id: slug,
        position: { x: 0, y: 0 },
        data: {
          title: node.title,
          summary: node.summary,
          level: node.level,
          duration_minutes: node.duration_minutes,
          tags: node.tags,
          isHovered: false,
          isDimmed: false,
          faceLength: busiestSide ? (busiestSide + 1) * LANE_GAP : undefined,
        } satisfies Omit<GraphNodeData, "center" | "direction" | "isTarget">,
      });
    }
  }

  return { nodes: cards, edges: drawn, levels, prereqs, dependents };
}

function isAncestor(
  prereqs: ReadonlyMap<string, ReadonlyArray<string>>,
  ancestor: string,
  node: string
) {
  const pending = [...(prereqs.get(node) ?? [])];
  const visited = new Set(pending);
  while (pending.length > 0) {
    const current = pending.pop()!;

    if (current === ancestor) return true;

    for (const parent of prereqs.get(current) ?? []) {
      if (visited.has(parent)) continue;

      visited.add(parent);
      pending.push(parent);
    }
  }

  return false;
}
