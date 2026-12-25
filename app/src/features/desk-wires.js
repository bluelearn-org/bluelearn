import { cardWidth, cardHeight } from "./desk-geometry.js";

const half = [cardWidth / 2, cardHeight / 2];
const radius = 16;
const clearance = 5;
const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const span = (node, axis) =>
  axis === 0 ? (node.w ?? cardWidth) : (node.h ?? cardHeight);
const center = (node) => [node.x + span(node, 0) / 2, node.y + span(node, 1) / 2];
const point = (axis, u, v) => (axis === 0 ? [u, v] : [v, u]);
const toward = (a, b, steps) => [
  a[0] + Math.sign(b[0] - a[0]) * steps,
  a[1] + Math.sign(b[1] - a[1]) * steps,
];

function crosses(points, { x, y, w = cardWidth, h = cardHeight }) {
  // A rounded right angle can cut up to radius / 4 inside its square corner.
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];

    if (
      Math.min(ax, bx) < x + w + clearance &&
      Math.max(ax, bx) > x - clearance &&
      Math.min(ay, by) < y + h + clearance &&
      Math.max(ay, by) > y - clearance
    )
      return true;
  }

  return false;
}

function rounded(points, target, mid) {
  const end = points.at(-1);
  const before = points.at(-2);
  // A plate has no port. On a card leave room beside the right-hand connector.
  const inset = before[0] > end[0] ? 15 : 3;
  const tip =
    target.w != null || target.h != null
      ? end
      : toward(end, before, Math.min(inset, distance(before, end) / 2));
  let start = points[0];
  let d = `M${start[0]} ${start[1]}`;
  let longest = -1;

  // Measure the actual straight runs, excluding both bends and the arrow inset.
  function line(to) {
    d += `L${to[0]} ${to[1]}`;

    if (!mid) return;

    const length = distance(start, to);

    if (length <= longest) return;

    longest = length;
    mid[0] = (start[0] + to[0]) / 2;
    mid[1] = (start[1] + to[1]) / 2;
  }

  for (let i = 1; i < points.length - 1; i++) {
    const corner = points[i];
    const prev = points[i - 1];
    const next = i === points.length - 2 ? tip : points[i + 1];
    const r = Math.min(
      radius,
      distance(corner, prev) / 2,
      distance(corner, next) / 2,
    );
    line(toward(corner, prev, r));
    start = toward(corner, next, r);
    d += `Q${corner[0]} ${corner[1]} ${start[0]} ${start[1]}`;
  }

  line(tip);

  return d;
}

function route(a, b, nodes) {
  const from = center(a);
  const to = center(b);
  let best;
  let bestHits = Infinity;
  let bestCost = Infinity;

  function consider(points) {
    let cost = (points.length - 2) * 2 * radius;
    for (let i = 1; i < points.length; i++)
      cost += distance(points[i - 1], points[i]);

    if (bestHits === 0 && cost >= bestCost) return false;

    let hits = 0;
    for (const node of nodes) {
      if (node.id !== a.id && node.id !== b.id && crosses(points, node)) hits++;
    }

    if (hits < bestHits || (hits === bestHits && cost < bestCost)) {
      best = points;
      bestHits = hits;
      bestCost = cost;
    }

    return hits > 0;
  }

  for (const axis of [0, 1]) {
    const across = 1 - axis;
    const u = from[axis],
      v = from[across];
    const tu = to[axis],
      tv = to[across];
    const h = span(a, axis) / 2,
      k = span(a, across) / 2;
    const th = span(b, axis) / 2,
      tk = span(b, across) / 2;
    const forward = Math.sign(tu - u),
      sideways = Math.sign(tv - v);
    const start = u + forward * h;
    const end = tu - forward * th;
    const at = (u, v) => point(axis, u, v);

    if ((end - start) * forward > 0) {
      if (!sideways) {
        consider([at(start, v), at(end, tv)]);

        if (bestHits === 0) return best;
      } else {
        const middle = (start + end) / 2;
        const route = (lane) => [
          at(start, v),
          at(lane, v),
          at(lane, tv),
          at(end, tv),
        ];

        if (consider(route(middle)) && Math.abs(end - start) > 2 * radius) {
          consider(route(start + forward * radius));
          consider(route(end - forward * radius));
        }
      }
    }

    if (Math.abs(tu - u) > h && Math.abs(tv - v) > tk) {
      consider([at(start, v), at(tu, v), at(tu, tv - sideways * tk)]);
    }

    if (!sideways) continue;

    for (const side of [-1, 1]) {
      const near = u + side * h;
      const far = tu + side * th;
      const otherHalf = (far - near) * side > 0 ? tk : k;

      // The longer arm of a same-facing route must clear the other endpoint.
      if (near !== far && Math.abs(tv - v) < otherHalf) continue;

      const edge = side < 0 ? Math.min(near, far) : Math.max(near, far);
      const lane = edge + side * radius;
      const route = (lane) => [
        at(near, v),
        at(lane, v),
        at(lane, tv),
        at(far, tv),
      ];

      if (!consider(route(lane))) continue;

      // enough: one wider lane per side; search more bends if no crossing is allowed.
      let wider = lane;
      for (const node of nodes) {
        if (node.id === a.id || node.id === b.id) continue;

        const nu = axis === 0 ? node.x : node.y;
        const nv = axis === 0 ? node.y : node.x;

        if (
          lane <= nu - clearance ||
          lane >= nu + span(node, axis) + clearance ||
          Math.max(v, tv) <= nv - clearance ||
          Math.min(v, tv) >= nv + span(node, across) + clearance
        )
          continue;

        wider =
          side < 0
            ? Math.min(wider, nu - radius)
            : Math.max(wider, nu + span(node, axis) + radius);
      }

      if (wider !== lane) consider(route(wider));
    }
  }

  if (best) return best;

  // Closely stacked cards still have two exposed faces around an outer corner.
  const [x, y] = from;
  const [tx, ty] = to;
  const sx = x <= tx ? -1 : 1;
  const sy = ty <= y ? -1 : 1;
  const start = x + sx * span(a, 0) / 2;
  const end = ty + sy * span(b, 1) / 2;
  const outerX = start + sx * radius;
  const outerY = end + sy * radius;

  return [
    [start, y],
    [outerX, y],
    [outerX, outerY],
    [tx, outerY],
    [tx, end],
  ];
}

export function stroke(a, b, nodes) {
  return rounded(route(a, b, nodes), b);
}

export function strokeWithMid(a, b, nodes) {
  const mid = [];

  return { d: rounded(route(a, b, nodes), b, mid), mid };
}

export function lead(a, point) {
  const x = a.x + cardWidth;
  const y = a.y + half[1];
  const dx = point.x - x;
  const bend = Math.min(96, Math.hypot(dx, point.y - y) * 0.45);
  const controlX = point.x - Math.sign(dx) * bend;

  return `M${x} ${y}C${x + bend} ${y} ${controlX} ${point.y} ${point.x} ${point.y}`;
}
