import type { GraphDirection } from "@/lib/graphDirection";

type Card = { id: string; x: number; y: number; width: number; height: number };
type Edge = { id: string; source: string; target: string };
type Point = [x: number, y: number];
type Box = { left: number; right: number; top: number; bottom: number };
type Run = { axis: 0 | 1; at: number; lo: number; hi: number };
type Connection = { id: string; source: Box; target: Box };

export const LANE_GAP = 12;
export const CARD_GAP = 8;
// What a route pays in pixels of path, on top of its length. An arrow crosses
// another only when every way around it costs more.
const BEND_COST = 24;
const CROSSING_COST = 120;

export function routeGraphArrows(
  nodes: ReadonlyArray<Card>,
  edges: ReadonlyArray<Edge>,
  direction: GraphDirection
): Map<string, string> {
  const paths = new Map<string, string>();

  if (!edges.length) return paths;

  const boxes = new Map<string, Box>();
  for (const { id, x, y, width, height } of nodes) {
    boxes.set(
      id,
      direction === "horizontal"
        ? { left: x, right: x + width, top: y, bottom: y + height }
        : { left: y, right: y + height, top: x, bottom: x + width }
    );
  }

  const connections: Array<Connection> = [];
  for (const { id, source, target } of edges) {
    const from = boxes.get(source);
    const to = boxes.get(target);

    if (from && to) connections.push({ id, source: from, target: to });
  }

  const used: Array<Run> = [];
  const starts = assignPorts(connections, "source");
  const ends = assignPorts(connections, "target");
  // Between centres, so cards of two levels share one span whatever their
  // widths, and the port order below decides among them.
  const span = ({ source, target }: Connection) =>
    Math.abs(target.left + target.right - source.left - source.right) / 2;
  // Routing a fork in port order lets each arrow nest inside the last one;
  // in any other order a later arrow can be left a gap narrower than a lane.
  connections.sort(
    (a, b) =>
      span(a) - span(b) ||
      starts.get(a.id)![1] - starts.get(b.id)![1] ||
      ends.get(a.id)![1] - ends.get(b.id)![1] ||
      compareIds(a.id, b.id)
  );
  const obstacles = [...boxes.values()];

  for (const { id } of connections) {
    const start = starts.get(id)!;
    const end = ends.get(id)!;
    if (
      portCovered(start, "source", obstacles) ||
      portCovered(end, "target", obstacles)
    ) {
      continue;
    }

    const points = cheapestRoute(start, end, obstacles, used);

    if (!points) continue;

    paths.set(
      id,
      points
        .map(([x, y], index) => {
          const point = direction === "horizontal" ? `${x} ${y}` : `${y} ${x}`;
          return `${index === 0 ? "M" : "L"} ${point}`;
        })
        .join(" ")
    );
    used.push(...runsOf(points));
  }

  return paths;
}

// The route that crosses no arrow, or one that does when it costs less.
function cheapestRoute(
  start: Point,
  end: Point,
  cards: Array<Box>,
  used: Array<Run>
): Array<Point> | undefined {
  const clean =
    findRoute(start, end, cards, used, LANE_GAP) ??
    findRoute(start, end, cards, used, 0) ??
    findMultiTurnRoute(start, end, cards, used, false);

  // A clean route of at most two bends is as short as the ports allow.
  if (clean && clean.length <= 4) return clean;

  const budget = clean
    ? routeCost(pathLength(clean), clean.length - 2, 0)
    : Infinity;

  return (
    findCrossingRoute(start, end, cards, used, LANE_GAP, budget) ??
    findCrossingRoute(start, end, cards, used, 0, budget) ??
    clean ??
    // Fixed ports and previously drawn paths can close off the destination.
    findMultiTurnRoute(start, end, cards, used, true)
  );
}

function routeCost(length: number, bends: number, crossings: number) {
  return length + bends * BEND_COST + crossings * CROSSING_COST;
}

function pathLength(points: Array<Point>) {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i];
    const [fromX, fromY] = points[i - 1];
    length += Math.abs(x - fromX) + Math.abs(y - fromY);
  }
  return length;
}

function portCovered(
  [x, y]: Point,
  side: "source" | "target",
  cards: Array<Box>
) {
  return cards.some(({ left, right, top, bottom }) => {
    if (y <= top || y >= bottom) return false;

    return side === "source" ? left <= x && x < right : left < x && x <= right;
  });
}

function compareIds(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function assignPorts(
  connections: Array<Connection>,
  side: "source" | "target"
) {
  const byFace = new Map<Box, Array<Connection>>();
  for (const connection of connections) {
    const face = connection[side];
    const siblings = byFace.get(face);

    if (siblings) siblings.push(connection);
    else byFace.set(face, [connection]);
  }

  const ports = new Map<string, Point>();
  const other = side === "source" ? "target" : "source";
  for (const [box, siblings] of byFace) {
    const x = side === "source" ? box.right : box.left;
    const reach = (peer: Box) =>
      Math.abs(peer.left + peer.right - box.left - box.right);
    const angle = (peer: Box) =>
      Math.atan2(peer.top + peer.bottom - box.top - box.bottom, reach(peer));
    siblings.sort(
      (a, b) =>
        angle(a[other]) - angle(b[other]) ||
        reach(b[other]) - reach(a[other]) ||
        compareIds(a.id, b.id)
    );
    for (let i = 0; i < siblings.length; i++) {
      const y =
        box.top + ((box.bottom - box.top) * (i + 1)) / (siblings.length + 1);
      ports.set(siblings[i].id, [x, y]);
    }
  }

  return ports;
}

// The shortest route of at most four bends that crosses no arrow.
function findRoute(
  start: Point,
  end: Point,
  cards: Array<Box>,
  used: Array<Run>,
  gap: number
): Array<Point> | undefined {
  const [sx, sy] = start;
  const [tx, ty] = end;
  const crossings = crossingCounter(cards, used, gap);
  const free = (a: Point, b: Point) => crossings(a, b) === 0;

  if (sx < tx && sy === ty && free(start, end)) return [start, end];

  const middle = (sx + tx) / 2;
  const xs = laneCoordinates(cards, used, 0, [sx, tx, middle]);
  const turns = [...xs].sort(
    (a, b) => Math.abs(a - middle) - Math.abs(b - middle)
  );
  for (const x of turns) {
    if (x <= sx || x >= tx || sy === ty) continue;

    const a: Point = [x, sy];
    const b: Point = [x, ty];

    if (free(start, a) && free(a, b) && free(b, end)) return [start, a, b, end];
  }

  // Most layouts need only one cross-row detour; try those before walking the grid.
  const leaves = xs.filter((x) => x > sx && free(start, [x, sy]));
  const enters = xs.filter((x) => x < tx && free([x, ty], end)).reverse();
  const ys = laneCoordinates(cards, used, 1, [sy, ty]);
  const distance = (y: number) => Math.abs(y - sy) + Math.abs(y - ty);
  ys.sort((a, b) => distance(a) - distance(b));
  for (const y of ys) {
    if (y === sy || y === ty) continue;

    const detour = acrossRow(start, end, leaves, enters, y, free);

    if (detour) return detour;
  }
}

function acrossRow(
  start: Point,
  end: Point,
  leaves: Array<number>,
  enters: Array<number>,
  y: number,
  free: (a: Point, b: Point) => boolean
): Array<Point> | undefined {
  const arrivals = enters.filter((x) => free([x, y], [x, end[1]]));
  for (const x of leaves) {
    const a: Point = [x, start[1]];
    const b: Point = [x, y];

    if (!free(a, b)) continue;

    for (const arrival of arrivals) {
      if (arrival === x || (start[0] < end[0] && arrival < x)) continue;

      const c: Point = [arrival, y];

      if (free(b, c)) return [start, a, b, c, [arrival, end[1]], end];
    }
  }
}

type Costed = { points: Array<Point>; cost: number };

// The cheapest route of at most four bends that crosses arrows, when it costs
// less than the budget.
function findCrossingRoute(
  start: Point,
  end: Point,
  cards: Array<Box>,
  used: Array<Run>,
  gap: number,
  budget: number
): Array<Point> | undefined {
  const [sx, sy] = start;
  const [tx, ty] = end;
  const crossings = crossingCounter(cards, used, gap);
  const xs = laneCoordinates(cards, used, 0, [sx, tx, (sx + tx) / 2]);
  const ys = laneCoordinates(cards, used, 1, [sy, ty]);
  const direct = cheapestDirectRoute(start, end, xs, crossings, budget);
  const detour = cheapestDetour(
    start,
    end,
    xs,
    ys,
    crossings,
    direct?.cost ?? budget
  );

  return (detour ?? direct)?.points;
}

type CrossingCount = (a: Point, b: Point) => number | undefined;

// Straight, or with one turn between the ports.
function cheapestDirectRoute(
  start: Point,
  end: Point,
  xs: Array<number>,
  crossings: CrossingCount,
  budget: number
): Costed | undefined {
  const [sx, sy] = start;
  const [tx, ty] = end;
  const routes: Array<Array<Point>> = [];
  if (sy === ty) {
    if (sx < tx) routes.push([start, end]);
  } else {
    // Nearest the middle first, so equal routes keep the centred turn.
    const middle = (sx + tx) / 2;
    const turns = xs
      .filter((x) => sx < x && x < tx)
      .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
    for (const x of turns) routes.push([start, [x, sy], [x, ty], end]);
  }

  const length = Math.abs(tx - sx) + Math.abs(ty - sy);
  let best: Costed | undefined;
  for (const points of routes) {
    const crossed = crossingsAlong(points, crossings);

    if (crossed === undefined) continue;

    const cost = routeCost(length, points.length - 2, crossed);

    if (cost < (best?.cost ?? budget)) best = { points, cost };
  }

  return best;
}

// The crossings of a whole route, or undefined when one of its runs is blocked.
function crossingsAlong(points: Array<Point>, crossings: CrossingCount) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const onRun = crossings(points[i - 1], points[i]);

    if (onRun === undefined) return undefined;

    total += onRun;
  }
  return total;
}

// A column a route can turn at, with the crossings on the way to it.
type Turn = { x: number; crossed: number };

// Out of the source's row, along another row, and back to the target's row.
function cheapestDetour(
  start: Point,
  end: Point,
  xs: Array<number>,
  ys: Array<number>,
  crossings: CrossingCount,
  budget: number
): Costed | undefined {
  const [sx, sy] = start;
  const [tx, ty] = end;
  const columns = xs.map((x): Turn => ({ x, crossed: 0 }));
  const leaves = openTurns(columns, (x) =>
    x > sx ? crossings(start, [x, sy]) : undefined
  );
  // Nearest the target first, as the leaves are nearest the source first.
  const enters = openTurns(columns, (x) =>
    x < tx ? crossings([x, ty], end) : undefined
  ).reverse();
  const distance = (y: number) => Math.abs(y - sy) + Math.abs(y - ty);
  const rows = ys
    .filter((y) => y !== sy && y !== ty)
    .sort((a, b) => distance(a) - distance(b));

  let best: Costed | undefined;
  for (const y of rows) {
    // Nearest rows first, so no later row gives a shorter route.
    const shortest = routeCost(Math.abs(tx - sx) + distance(y), 4, 0);

    if (shortest >= (best?.cost ?? budget)) break;

    const outs = openTurns(leaves, (x) => crossings([x, sy], [x, y]));
    const backs = openTurns(enters, (x) => crossings([x, y], [x, ty]));
    for (const out of outs) {
      for (const back of backs) {
        if (back.x === out.x || (sx < tx && back.x < out.x)) continue;

        const length =
          Math.abs(out.x - sx) +
          Math.abs(back.x - out.x) +
          Math.abs(tx - back.x) +
          distance(y);
        const limit = best?.cost ?? budget;

        if (routeCost(length, 4, out.crossed + back.crossed) >= limit) continue;

        const across = crossings([out.x, y], [back.x, y]);

        if (across === undefined) continue;

        const cost = routeCost(length, 4, out.crossed + across + back.crossed);

        if (cost >= limit) continue;

        const points: Array<Point> = [
          start,
          [out.x, sy],
          [out.x, y],
          [back.x, y],
          [back.x, ty],
          end,
        ];
        best = { points, cost };
      }
    }
  }

  return best;
}

function openTurns(
  turns: Array<Turn>,
  crossingsFrom: (x: number) => number | undefined
) {
  const open: Array<Turn> = [];
  for (const { x, crossed } of turns) {
    const more = crossingsFrom(x);

    if (more !== undefined) open.push({ x, crossed: crossed + more });
  }
  return open;
}

type GridStep = {
  column: number;
  row: number;
  nextAxis: 0 | 1;
  parent: number;
};

function findMultiTurnRoute(
  start: Point,
  end: Point,
  cards: Array<Box>,
  used: Array<Run>,
  allowCrossings: boolean
): Array<Point> | undefined {
  const xs = laneCoordinates(cards, used, 0, [start[0], end[0]]);
  const ys = laneCoordinates(cards, used, 1, [start[1], end[1]]);
  const destination = xs.indexOf(end[0]);
  const destinationRow = ys.indexOf(end[1]);
  const queue: Array<GridStep> = [
    {
      column: xs.indexOf(start[0]),
      row: ys.indexOf(start[1]),
      nextAxis: 0,
      parent: -1,
    },
  ];
  // Indexed by the axis a move runs along, then the line it runs on.
  const unreached = [
    laneSlots(ys.length, xs.length),
    laneSlots(xs.length, ys.length),
  ];
  const lines: [Array<Line | undefined>, Array<Line | undefined>] = [[], []];

  // Each move is a whole run, so we never split an interior crossing at a
  // grid intersection. Breadth-first visits the fewest bends first.
  // enough: one grid per blocked arrow; share a visibility index if dense
  // graphs need this search regularly during a drag.
  for (let index = 0; index < queue.length; index++) {
    const { column, row, nextAxis } = queue[index];
    const from: Point = [xs[column], ys[row]];
    const lanes = nextAxis === 0 ? xs : ys;
    const origin = nextAxis === 0 ? column : row;
    const first = index === 0 ? origin + 1 : 0;
    const across = nextAxis === 0 ? row : column;
    const line = (lines[nextAxis][across] ??= lineObstacles(
      nextAxis,
      from[1 - nextAxis],
      cards,
      used,
      0
    ));
    const [low, high] = reachableLanes(lanes, origin, line, allowCrossings);
    const slots = unreached[nextAxis];
    const base = across * (lanes.length + 1);

    for (
      let lane = nextSlot(slots, base + Math.max(first, low)) - base;
      lane <= high;
      lane = nextSlot(slots, base + lane + 1) - base
    ) {
      if (lane === origin) continue;

      const c = nextAxis === 0 ? lane : column;
      const r = nextAxis === 1 ? lane : row;
      const next = nextAxis === 0 ? 1 : 0;
      const atEnd = c === destination && r === destinationRow;

      if (atEnd && (nextAxis !== 0 || column > destination)) continue;

      if (allowCrossings && endsOnCrossing(line, lanes[lane])) continue;
      if (atEnd) return traceGridRoute(queue, index, xs, ys, end);

      slots[base + lane] = base + lane + 1;
      queue.push({ column: c, row: r, nextAxis: next, parent: index });
    }
  }
}

// One slot per grid point on each line, plus an end slot. A reached point
// links to the next one, so a move skips the points the search already holds.
function laneSlots(lines: number, lanes: number) {
  const slots = new Int32Array(lines * (lanes + 1));
  for (let i = 0; i < slots.length; i++) slots[i] = i;
  return slots;
}

function nextSlot(slots: Int32Array, slot: number) {
  let root = slot;
  while (slots[root] !== root) root = slots[root];

  while (slots[slot] !== root) {
    const next = slots[slot];
    slots[slot] = root;
    slot = next;
  }

  return root;
}

function traceGridRoute(
  queue: Array<GridStep>,
  index: number,
  xs: Array<number>,
  ys: Array<number>,
  end: Point
) {
  const path = [end];
  while (index >= 0) {
    const { column, row, parent } = queue[index];
    path.push([xs[column], ys[row]]);
    index = parent;
  }

  return path.reverse();
}

// Cards and parallel runs as flat lo, hi pairs. Crossing runs by where they
// cross: those that end on the line, and those that pass through it.
type Line = {
  cards: Array<number>;
  runs: Array<number>;
  ending: Array<number>;
  passing: Array<number>;
};

// The cards and runs that a run along one grid line can meet.
function lineObstacles(
  axis: 0 | 1,
  at: number,
  cards: Array<Box>,
  used: Array<Run>,
  gap: number
): Line {
  const line: Line = { cards: [], runs: [], ending: [], passing: [] };

  for (const { left, right, top, bottom } of cards) {
    const [lo, hi, near, far] =
      axis === 0 ? [left, right, top, bottom] : [top, bottom, left, right];

    if (near < at && at < far) line.cards.push(lo, hi);
  }

  for (const run of used) {
    if (run.axis === axis) {
      const distance = Math.abs(run.at - at);

      if (distance === 0 || distance < gap) line.runs.push(run.lo, run.hi);
    } else if (run.lo <= at && at <= run.hi) {
      const ends = at === run.lo || at === run.hi;

      (ends ? line.ending : line.passing).push(run.at);
    }
  }

  return line;
}

// Whatever blocks a move from the origin also blocks every longer move past
// it, so the free moves form one span of lanes. Only a crossing the move
// would end on blocks a single lane, which endsOnCrossing checks.
function reachableLanes(
  lanes: Array<number>,
  origin: number,
  line: Line,
  allowCrossings: boolean
): [number, number] {
  const at = lanes[origin];
  let ceiling = Infinity;
  let above = Infinity;
  let floor = -Infinity;
  let below = -Infinity;

  for (let i = 0; i < line.cards.length; i += 2) {
    if (line.cards[i + 1] > at) ceiling = Math.min(ceiling, line.cards[i]);
    if (line.cards[i] < at) floor = Math.max(floor, line.cards[i + 1]);
  }

  for (let i = 0; i < line.runs.length; i += 2) {
    if (line.runs[i + 1] >= at) above = Math.min(above, line.runs[i]);
    if (line.runs[i] <= at) below = Math.max(below, line.runs[i + 1]);
  }

  for (const crossing of line.ending) {
    if (crossing >= at) above = Math.min(above, crossing);
    if (crossing <= at) below = Math.max(below, crossing);
  }

  for (const crossing of line.passing) {
    if (allowCrossings && crossing !== at) continue;
    if (crossing >= at) above = Math.min(above, crossing);
    if (crossing <= at) below = Math.max(below, crossing);
  }

  // A move may end on a card's edge, never on another run.
  const high = Math.min(lanesUpTo(lanes, ceiling), lanesBelow(lanes, above));
  const low = Math.max(lanesBelow(lanes, floor), lanesUpTo(lanes, below));

  return [Math.min(origin, low), Math.max(origin, high - 1)];
}

// How many of the sorted lanes lie below the value, or at most at it.
function lanesBelow(lanes: Array<number>, value: number) {
  let lo = 0;
  let hi = lanes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lanes[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function lanesUpTo(lanes: Array<number>, value: number) {
  let lo = 0;
  let hi = lanes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lanes[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function endsOnCrossing(line: Line, at: number) {
  return line.passing.includes(at);
}

function laneCoordinates(
  cards: Array<Box>,
  used: Array<Run>,
  axis: 0 | 1,
  anchor: Array<number>
) {
  const boundaries = new Set(anchor);
  const lanes = new Set(anchor);
  for (const card of cards) {
    const lo = axis === 0 ? card.left : card.top;
    const hi = axis === 0 ? card.right : card.bottom;
    boundaries.add(lo).add(hi);
    lanes.add(lo - CARD_GAP).add(hi + CARD_GAP);
  }
  for (const run of used) {
    if (run.axis === axis) {
      boundaries.add(run.lo).add(run.hi);
      continue;
    }

    boundaries.add(run.at);
    lanes.add(run.at - LANE_GAP).add(run.at + LANE_GAP);
  }

  // Midpoints also admit corridors too narrow for the normal spacing.
  const sorted = [...boundaries].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) {
    lanes.add((sorted[i - 1] + sorted[i]) / 2);
  }

  return [...lanes].sort((a, b) => a - b);
}

function makeRun(a: Point, b: Point): Run {
  const axis = a[1] === b[1] ? 0 : 1;
  return {
    axis,
    at: a[1 - axis],
    lo: Math.min(a[axis], b[axis]),
    hi: Math.max(a[axis], b[axis]),
  };
}

function runsOf(points: Array<Point>) {
  const runs: Array<Run> = [];
  for (let i = 1; i < points.length; i++) {
    runs.push(makeRun(points[i - 1], points[i]));
  }
  return runs;
}

// Counts the arrows a run from a to b crosses. The count is undefined when a
// card or another run is in the way. Each grid line is read once.
function crossingCounter(cards: Array<Box>, used: Array<Run>, gap: number) {
  const lines: [Map<number, Line>, Map<number, Line>] = [new Map(), new Map()];

  return (a: Point, b: Point) => {
    const { axis, at, lo, hi } = makeRun(a, b);
    let line = lines[axis].get(at);

    if (!line) {
      line = lineObstacles(axis, at, cards, used, gap);
      lines[axis].set(at, line);
    }

    return countCrossings(line, lo, hi);
  };
}

function countCrossings(line: Line, lo: number, hi: number) {
  for (let i = 0; i < line.cards.length; i += 2) {
    if (lo < line.cards[i + 1] && line.cards[i] < hi) return undefined;
  }

  for (let i = 0; i < line.runs.length; i += 2) {
    if (lo <= line.runs[i + 1] && line.runs[i] <= hi) return undefined;
  }

  for (const at of line.ending) {
    if (lo <= at && at <= hi) return undefined;
  }

  let crossings = 0;
  for (const at of line.passing) {
    if (at < lo || hi < at) continue;
    // A crossing at an elbow or a port would read as a junction.
    if (at === lo || at === hi) return undefined;

    crossings++;
  }
  return crossings;
}
