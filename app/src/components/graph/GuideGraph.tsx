import { useCallback, useEffect, useRef } from "react";
import {
  BaseEdge,
  Controls,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  getViewportForBounds,
  useReactFlow,
  useStore,
} from "@xyflow/react";
import { Fullscreen, Minimize } from "lucide-react";
import type { EdgeProps, Node, NodeTypes, Rect } from "@xyflow/react";
import type { LayoutGraph } from "@/lib/useGraphLayout";
import { useGraphDirection } from "@/lib/graphDirection";
import { useGraphLayout } from "@/lib/useGraphLayout";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/lib/themeProvider";
import "@xyflow/react/dist/style.css";

const NODE_WIDTH = 320;
const SPACING = {
  horizontal: { nodeSpacing: 210, levelSpacing: 420 },
  vertical: { nodeSpacing: 400, levelSpacing: 240 },
};

const edgeTypes = {
  routed: function RoutedArrow({ id, data, style, markerEnd }: EdgeProps) {
    if (typeof data?.path !== "string") return null;

    return (
      <BaseEdge id={id} path={data.path} style={style} markerEnd={markerEnd} />
    );
  },
};

// On a large map, open around the starting guide. Fit View still shows the whole graph.
function initialFrame(
  getNodesBounds: (nodes: Array<Node>) => Rect,
  nodes: Array<Node>,
  originId: string,
  width: number,
  height: number
) {
  const all = getNodesBounds(nodes);

  if (getViewportForBounds(all, width, height, 0, 1, 0.1).zoom >= 0.55)
    return undefined;

  const origin = nodes.find((n) => n.id === originId);

  if (!origin) return undefined;

  const distance = (n: Node) =>
    (n.position.x - origin.position.x) ** 2 +
    (n.position.y - origin.position.y) ** 2;
  const nearest = [...nodes].sort((a, b) => distance(a) - distance(b));
  const frame = [origin];

  for (const node of nearest) {
    if (node === origin) continue;

    frame.push(node);
    const box = getNodesBounds(frame);
    const { zoom } = getViewportForBounds(box, width, height, 0, 1, 0.1);

    if (zoom < 0.55) {
      frame.pop();
      break;
    }
  }

  return frame;
}

const SINGLE_NODE_FIT = { maxZoom: 1 };

type GuideGraphProps = {
  walkthroughData: LayoutGraph;
  targetSlug: string;
  hoveredGuide: string | null;
  onHoverGuide: (slug: string | null) => void;
  nodeType: string;
  nodeTypes: NodeTypes;
  getNodeState?: (slug: string) => Record<string, unknown>;
  onNodeClick?: (slug: string) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  showFitView?: boolean;
  focusNodeId?: string | null;
  initialNodeId?: string;
};

// The provider hoists the xyflow store above the graph, so fitView is callable
// from the first render instead of waiting on onInit.
export function GuideGraph(props: GuideGraphProps) {
  return (
    <ReactFlowProvider>
      <Graph {...props} />
    </ReactFlowProvider>
  );
}

function Graph({
  walkthroughData,
  targetSlug,
  hoveredGuide,
  onHoverGuide,
  nodeType,
  nodeTypes,
  getNodeState,
  onNodeClick,
  isFullscreen,
  onToggleFullscreen,
  showFitView = true,
  focusNodeId,
  initialNodeId,
}: GuideGraphProps) {
  const direction = useGraphDirection();
  const { nodes, edges, onNodesChange, onEdgesChange, geometry } =
    useGraphLayout({
      walkthroughData,
      targetSlug,
      hoveredGuide,
      nodeType,
      nodeWidth: NODE_WIDTH,
      direction,
      ...SPACING[direction],
      getNodeState,
    });

  const handleNodeClick = useCallback(
    (_: React.MouseEvent, node: Node) => {
      onNodeClick?.(node.id);
    },
    [onNodeClick]
  );

  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const handleNodeMouseEnter = useCallback(
    (_: React.MouseEvent, node: Node) => {
      clearTimeout(hoverTimeoutRef.current);
      onHoverGuide(node.id);
    },
    [onHoverGuide]
  );

  const handleNodeMouseLeave = useCallback(() => {
    clearTimeout(hoverTimeoutRef.current);
    hoverTimeoutRef.current = setTimeout(() => {
      onHoverGuide(null);
    }, 50);
  }, [onHoverGuide]);

  const { fitView, getNodesBounds } = useReactFlow();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const { theme } = useTheme();
  const fitViewOptions =
    walkthroughData.nodes.length === 1 ? SINGLE_NODE_FIT : undefined;

  useEffect(() => {
    if (!geometry || !width || !height) return;

    if (focusNodeId) {
      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;

      void fitView({
        nodes: [{ id: focusNodeId }],
        maxZoom: 1,
        duration: reducedMotion ? 0 : 200,
      });
      return;
    }

    const frame = initialNodeId
      ? initialFrame(getNodesBounds, geometry, initialNodeId, width, height)
      : undefined;
    void fitView(frame ? { nodes: frame, maxZoom: 1 } : fitViewOptions);
  }, [
    geometry,
    width,
    height,
    fitView,
    getNodesBounds,
    fitViewOptions,
    focusNodeId,
    initialNodeId,
  ]);

  return (
    <div
      className={`relative h-full w-full transition-opacity duration-150 ${initialNodeId ? "" : "min-h-[500px]"} ${
        geometry ? "opacity-100" : "opacity-0"
      }`}
    >
      <ReactFlow
        key={targetSlug}
        nodes={nodes}
        edges={edges}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={handleNodeClick}
        onNodeMouseEnter={handleNodeMouseEnter}
        onNodeMouseLeave={handleNodeMouseLeave}
        nodeTypes={nodeTypes}
        proOptions={{ hideAttribution: true }}
        fitView
        fitViewOptions={fitViewOptions}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        colorMode={theme}
        className="bg-background!"
        minZoom={initialNodeId ? 0.005 : 0.2}
        maxZoom={1.5}
      >
        {walkthroughData.readingOrder && (
          <Panel
            position="top-left"
            className="pointer-events-none! flex max-w-[calc(100%-6rem)] flex-col gap-1 rounded-md bg-background/90 p-2 text-xs text-muted-foreground"
          >
            {walkthroughData.edges.length > 0 && (
              <span className="flex items-center gap-2">
                <span aria-hidden className="w-7 border-t-2" />
                Prerequisite
              </span>
            )}
            <span className="flex items-center gap-2">
              <span
                aria-hidden
                className="w-7 border-t-[3px] border-dotted border-primary"
              />
              Suggested reading order
            </span>
          </Panel>
        )}
        {onToggleFullscreen && (
          <Panel position="top-right" className="m-4 flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              onClick={onToggleFullscreen}
              className="bg-card dark:bg-card"
              title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
            >
              {isFullscreen ? (
                <Minimize className="size-5" />
              ) : (
                <Fullscreen className="size-5" />
              )}
            </Button>
          </Panel>
        )}

        <Controls
          position="bottom-right"
          showInteractive={false}
          showFitView={showFitView}
          fitViewOptions={fitViewOptions}
          className="rounded-(--radius) border! border-border! shadow-none! [&_svg]:max-h-4! [&_svg]:max-w-4! [&>button]:box-border! [&>button]:size-(--demo-control)! [&>button]:border-border! [&>button]:bg-card! [&>button]:text-foreground! [&>button:hover]:bg-muted!"
        />
      </ReactFlow>
    </div>
  );
}
