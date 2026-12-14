import { describe, expect, it } from "vitest";
import type { GraphDirection } from "@/lib/graphDirection";
import { routeGraphArrows } from "@/lib/graphArrowLanes";

type Point = [number, number];
type Segment = [Point, Point];

const card = (id: string, x: number, y: number, width = 100, height = 60) => ({
  id,
  x,
  y,
  width,
  height,
});
const edge = (source: string, target: string) => ({
  id: `${source}-${target}`,
  source,
  target,
});

function pathPoints(path: string) {
  const tokens = path.split(" ");
  const points: Array<Point> = [];
  for (let i = 0; i < tokens.length; i += 3) {
    expect(tokens[i]).toBe(i === 0 ? "M" : "L");
    points.push([Number(tokens[i + 1]), Number(tokens[i + 2])]);
  }
  return points;
}

function segments(points: Array<Point>): Array<Segment> {
  return points.slice(1).map((point, i) => [points[i], point]);
}

function cleanCrossings(a: Array<Point>, b: Array<Point>) {
  let crossings = 0;
  for (const [from, to] of segments(a)) {
    for (const [start, end] of segments(b)) {
      const left = Math.max(
        Math.min(from[0], to[0]),
        Math.min(start[0], end[0])
      );
      const right = Math.min(
        Math.max(from[0], to[0]),
        Math.max(start[0], end[0])
      );
      const top = Math.max(
        Math.min(from[1], to[1]),
        Math.min(start[1], end[1])
      );
      const bottom = Math.min(
        Math.max(from[1], to[1]),
        Math.max(start[1], end[1])
      );

      if (left > right || top > bottom) continue;

      expect([from, to, start, end]).not.toContainEqual([left, top]);
      crossings++;
    }
  }
  return crossings;
}

const flipCard = ({ id, x, y, width, height }: ReturnType<typeof card>) =>
  card(id, y, x, height, width);

function inHorizontalAxes(path: string, direction: GraphDirection) {
  return pathPoints(path).map(
    ([x, y]): Point => (direction === "horizontal" ? [x, y] : [y, x])
  );
}

describe.each(["horizontal", "vertical"] as const)(
  "arrow lanes: %s",
  (direction) => {
    const inDirection = (nodes: Array<ReturnType<typeof card>>) =>
      direction === "horizontal" ? nodes : nodes.map(flipCard);
    const trace = (path: string) => inHorizontalAxes(path, direction);

    it("gives a fork and a join their own ports and runs on input permutation", () => {
      const source = card("source", 0, 0);
      const target = card("target", 480, 0);
      const nodes = inDirection([
        source,
        card("upper", 240, -90),
        card("lower", 240, 90),
        target,
      ]);
      const edges = [
        edge("source", "upper"),
        edge("source", "lower"),
        edge("upper", "target"),
        edge("lower", "target"),
      ];
      const paths = routeGraphArrows(nodes, edges, direction);
      const routes = edges.map(({ id }) => trace(paths.get(id)!));
      const [upperStart, lowerStart] = routes.map((route) => route[0]);
      const upperEnd = routes[2].at(-1)!;
      const lowerEnd = routes[3].at(-1)!;

      expect(upperStart[0]).toBe(source.x + source.width);
      expect(lowerStart[0]).toBe(upperStart[0]);
      expect(upperStart[1]).toBeGreaterThan(source.y);
      expect(lowerStart[1]).toBeLessThan(source.y + source.height);
      expect(upperStart[1]).toBeLessThan(lowerStart[1]);
      expect(upperEnd[0]).toBe(target.x);
      expect(lowerEnd[0]).toBe(upperEnd[0]);
      expect(upperEnd[1]).toBeGreaterThan(target.y);
      expect(lowerEnd[1]).toBeLessThan(target.y + target.height);
      expect(upperEnd[1]).toBeLessThan(lowerEnd[1]);
      expect(cleanCrossings(routes[0], routes[1])).toBe(0);
      expect(cleanCrossings(routes[2], routes[3])).toBe(0);
      expect([
        ...routeGraphArrows(
          [...nodes].reverse(),
          [...edges].reverse(),
          direction
        ),
      ]).toEqual([...paths]);
    });

    it("crosses the other arrow once where the way around it laps a card", () => {
      const nodes = inDirection([
        card("a", 0, 0),
        card("b", 0, 100),
        card("c", 300, 220),
        card("d", 300, -100),
      ]);
      const paths = routeGraphArrows(
        nodes,
        [edge("a", "c"), edge("b", "d")],
        direction
      );
      const down = trace(paths.get("a-c")!);
      const up = trace(paths.get("b-d")!);

      expect(cleanCrossings(down, up)).toBe(1);
      expect(down).toHaveLength(4);
      expect(up).toHaveLength(4);
    });

    it("detours a skipped-level arrow around aligned cards without losing its neighbours", () => {
      const source = card("a", 0, 0);
      const obstacle = card("b", 240, 0, 100, 80);
      const target = card("c", 480, 0);
      const nodes = inDirection([source, obstacle, target]);
      const paths = routeGraphArrows(
        nodes,
        [edge("a", "b"), edge("b", "c"), edge("a", "c")],
        direction
      );
      const long = trace(paths.get("a-c")!);
      const spansObstacle = segments(long).filter(
        ([a, b]) =>
          Math.min(a[0], b[0]) < obstacle.x + obstacle.width &&
          Math.max(a[0], b[0]) > obstacle.x
      );

      expect(long[0][0]).toBe(source.x + source.width);
      expect(long.at(-1)![0]).toBe(target.x);
      expect(spansObstacle.length).toBeGreaterThan(0);
      for (const [a, b] of spansObstacle) {
        expect(a[1]).toBe(b[1]);
        expect(a[1] <= obstacle.y || a[1] >= obstacle.y + obstacle.height).toBe(
          true
        );
      }
      for (const [a, b] of segments(long)) {
        expect(Number(a[0] === b[0]) + Number(a[1] === b[1])).toBe(1);
      }
      expect(cleanCrossings(long, trace(paths.get("a-b")!))).toBe(0);
      expect(cleanCrossings(long, trace(paths.get("b-c")!))).toBe(0);
    });

    it("threads past staggered obstructions that require more than four turns", () => {
      const source = card("a", 0, 0);
      const target = card("b", 600, 0);
      const obstacles = [
        card("over-exit", 80, -300, 180, 310),
        card("after-exit", 220, 0, 40, 180),
        card("before-entry", 430, -200, 40, 260),
        card("under-entry", 430, 50, 190, 250),
      ];
      const paths = routeGraphArrows(
        inDirection([source, target, ...obstacles]),
        [edge("a", "b")],
        direction
      );
      const route = trace(paths.get("a-b")!);

      expect(route[0]).toEqual([100, 30]);
      expect(route.at(-1)).toEqual([600, 30]);
      expect(route.length - 2).toBeGreaterThan(4);
      for (const [[ax, ay], [bx, by]] of segments(route)) {
        expect(Number(ax === bx) + Number(ay === by)).toBe(1);
        for (const { x, y, width, height } of obstacles) {
          const hitsInterior =
            Math.min(ax, bx) < x + width &&
            Math.max(ax, bx) > x &&
            Math.min(ay, by) < y + height &&
            Math.max(ay, by) > y;
          expect(hitsInterior).toBe(false);
        }
      }
    });

    it("leaves covered ports to the renderer without losing unobstructed arrows", () => {
      const nodes = inDirection([
        card("a", 0, 0),
        card("draft", 80, 0),
        card("c", 320, 0),
      ]);
      const paths = routeGraphArrows(
        nodes,
        [edge("a", "draft"), edge("draft", "c")],
        direction
      );

      expect(paths.has("a-draft")).toBe(false);
      expect(trace(paths.get("draft-c")!)).toEqual([
        [180, 30],
        [320, 30],
      ]);
    });
  }
);

it("waits for both endpoints and draws an aligned, unobstructed edge directly", () => {
  const paths = routeGraphArrows(
    [card("from", -200, -40), card("to", 60, -40)],
    [edge("from", "to"), edge("from", "unmeasured")],
    "horizontal"
  );

  expect(paths.has("from-unmeasured")).toBe(false);
  expect(pathPoints(paths.get("from-to")!)).toEqual([
    [-100, -10],
    [60, -10],
  ]);
});

it.each([
  ["horizontal", "equal", () => 160],
  ["vertical", "equal", () => 160],
  ["horizontal", "different", (i: number) => 120 + ((i * 37) % 80)],
  ["vertical", "different", (i: number) => 120 + ((i * 37) % 80)],
] as const)(
  "keeps a lane between every pair of parallel runs of a wide %s fork to cards of %s widths, with no crossing",
  (direction, _widths, width) => {
    // A hub tall enough for its 15 ports a lane apart, and a gap for 15 lanes
    // between it and the widest leaf, every leaf centred on one line.
    const leaves = Array.from({ length: 15 }, (_, i) =>
      card(`leaf-${i}`, 380 - width(i) / 2, (i - 7) * 96 - 40, width(i), 80)
    );
    const nodes = [card("hub", -80, -96, 160, 192), ...leaves];
    const edges = leaves.map(({ id }) => edge("hub", id));
    const paths = routeGraphArrows(
      direction === "horizontal" ? nodes : nodes.map(flipCard),
      edges,
      direction
    );
    const routes = edges.map(({ id }) =>
      inHorizontalAxes(paths.get(id)!, direction)
    );
    const runs = routes.map((route) =>
      segments(route).map(([[x1, y1], [x2, y2]]) =>
        y1 === y2
          ? { axis: 0, at: y1, lo: Math.min(x1, x2), hi: Math.max(x1, x2) }
          : { axis: 1, at: x1, lo: Math.min(y1, y2), hi: Math.max(y1, y2) }
      )
    );

    for (let a = 0; a < routes.length; a++) {
      for (let b = a + 1; b < routes.length; b++) {
        expect(cleanCrossings(routes[a], routes[b])).toBe(0);

        for (const one of runs[a]) {
          for (const other of runs[b]) {
            if (one.axis !== other.axis) continue;
            if (one.hi < other.lo || other.hi < one.lo) continue;

            expect(Math.abs(one.at - other.at)).toBeGreaterThanOrEqual(12);
          }
        }
      }
    }
  }
);

it("routes every arrow of a 40-card, five-level tree within a second", () => {
  // Each arrow joins a card of one level, named by its level and a letter,
  // to a card of a later level.
  const arrows = [
    "0a-1a 0a-1b 0a-1c 1a-2a 1a-2b 1b-2b 1a-2c 1b-2d 1b-2e 1c-2f 1a-2f 1c-2g",
    "2a-3a 2a-3b 2b-3b 2b-3c 2b-3d 2c-3e 2c-3f 2d-3f 2d-3g 2d-3h 2e-3i 2e-3j",
    "2f-3j 2f-3k 2f-3l 2g-3m 3a-4a 3a-4b 3b-4b 3b-4c 3c-4d 3d-4e 3e-4f 3f-4f",
    "3e-4g 3f-4h 3g-4i 3h-4j 3i-4j 3i-4k 3i-4l 3j-4m 3k-4n 3l-4n 3l-4o 3m-4p",
    "0a-3f 1c-4k",
  ]
    .join(" ")
    .split(" ")
    .map((pair) => edge(pair.slice(0, 2), pair.slice(3)));
  const nodes = [1, 3, 7, 13, 16].flatMap((count, level) =>
    Array.from({ length: count }, (_, i) => {
      const width = 160 + (((level * 16 + i) * 37) % 101);
      const y = (i - (count - 1) / 2) * 92 - 35;
      return card(
        `${level}${String.fromCharCode(97 + i)}`,
        level * 340 - width / 2,
        y,
        width,
        70
      );
    })
  );

  const startedAt = performance.now();
  const paths = routeGraphArrows(nodes, arrows, "horizontal");

  expect(performance.now() - startedAt).toBeLessThan(1000);
  expect(paths.size).toBe(arrows.length);
});
