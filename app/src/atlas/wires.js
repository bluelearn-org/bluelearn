import { SPACE } from "./layout.js";
import { DEFAULT_PREFS } from "./prefs.js";

// Work in reading order: u advances one rank, v runs across the siblings.
export function buildSurfaceWires(body, layout, prefs = DEFAULT_PREFS) {
  const { gapX, gapY } = SPACE[prefs.density ?? DEFAULT_PREFS.density];
  const flow = layout.dir === "flow-right";
  const up = layout.dir === "pyramid-up";
  const gap = flow ? gapX : gapY;
  const rows = [];
  const ports = new Map();

  for (const { x, y, w, h, slug } of layout.cards) {
    const start = flow ? x : up ? -y - h : y;
    const end = start + (flow ? w : h);
    const centre = flow ? y + h / 2 : x + w / 2;
    const half = (flow ? h : w) / 2;
    const port = { start, end, centre, half, incoming: [], row: null };
    ports.set(slug, port);
  }

  for (const rank of Map.groupBy(ports.values(), (port) => port.start).values()) {
    const row = { rank, forks: [], legs: [] };
    for (const port of rank) port.row = row;
    rows.push(row);
  }

  if (up) rows.reverse();
  for (const [index, row] of rows.entries()) row.index = index;

  const prereq = [];
  const near = [];
  const move = (u, v) => flow ? `M${u} ${v}` : `M${v} ${up ? -u : u}`;
  const advance = flow ? u => `H${u}` : u => `V${up ? -u : u}`;
  const across = flow ? v => `V${v}` : v => `H${v}`;

  const destinations = [...ports.values()];

  for (const edge of body.edges) {
    const { from, to } = edge;
    let a = ports.get(from);
    let b = ports.get(to);
    const reverse = a.row.index > b.row.index;

    if (reverse) [a, b] = [b, a];

    const legs = [];
    const slots = layout.passages.get(edge);

    if (slots) {
      for (let i = 0; i < slots.length; i++) {
        const row = rows[a.row.index + 1];
        const { start, end } = row.rank[0];
        const centre = slots[up ? slots.length - 1 - i : i];
        const slot = { row, start, end, centre, half: 0, incoming: [] };

        destinations.push(slot);
        join(legs, a, slot, reverse);
        a = slot;
      }
    }

    join(legs, a, b, reverse);
    prereq.push({ from, to, legs, reverse });
  }

  // A through-lane can line up with an unrelated stem in the previous
  // rank. Move the slot within its reserved gutter before routing either leg.
  for (const row of rows) {
    for (const leg of row.legs) {
      const slot = leg.b;

      if (slot.half) continue;

      const clear = offset => row.legs.every(other =>
        other === leg || Math.abs(other.exit - slot.centre - offset) >= 6);

      if (clear(0)) continue;

      slot.centre += clear(8) ? 8 : -8;

      for (const next of slot.row.legs)
        if (next.a === slot) next.exit = slot.centre;
    }
  }

  // Give converging arrows separate tips. Departures from one parent share
  // a stem and a single crossbar, never a stack of almost parallel elbows.
  for (const b of destinations) {
    if (!b.incoming.length) continue;

    const inputs = b.incoming.sort((p, q) => p.a.centre - q.a.centre);
    const pitch = Math.min(20, b.half * 1.5 / inputs.length);
    const span = (inputs.length - 1) * pitch;
    const first = b.centre - span / 2;
    let shift = 0;
    let room = (b.half - span / 2) / 2;

    // Slide the whole bank of arrowheads to straighten a short dogleg.
    for (const [i, { a }] of inputs.entries()) {
      const delta = a.centre - (first + i * pitch);

      if (b.row.index === a.row.index + 1 && Math.abs(delta) < room) {
        shift = delta;
        room = Math.abs(delta);
      }
    }

    if (b.half) {
      const stems = inputs[0].a.row.legs;
      const clear = offset => inputs.every((leg, i) => stems.every(other =>
        other.a === leg.a || Math.abs(other.exit - (first + i * pitch + offset)) >= 5));
      const limit = b.half - span / 2 - 6;

      if (!clear(shift)) {
        for (let offset = 0; offset <= limit; offset += 6) {
          if (!clear(offset) && !clear(-offset)) continue;

          shift = clear(offset) ? offset : -offset;
          break;
        }
      }
    }

    for (const [i, leg] of inputs.entries()) {
      const { a } = leg;
      leg.entry = first + i * pitch + shift;

      if (leg.exit === leg.entry) continue;

      const key = leg.reverse ? "returnFork" : "fork";
      const fork = a[key] ??= { stem: leg.exit, lo: leg.exit, hi: leg.exit, branches: [] };

      if (!fork.branches.length) a.row.forks.push(fork);

      fork.lo = Math.min(fork.lo, leg.entry);
      fork.hi = Math.max(fork.hi, leg.entry);
      fork.branches.push(leg);
    }
  }

  for (const row of rows) {
    const lanes = packForks(row.forks);

    for (const [index, lane] of lanes.entries()) {
      const start = row.rank[0].end;
      const end = rows[row.index + 1].rank[0].start;
      const pitch = Math.min(16, (end - start - 24) / lanes.length);
      const bar = (start + end) / 2 + (index - (lanes.length - 1) / 2) * pitch;

      for (const fork of lane)
        for (const leg of fork.branches) leg.bar = bar;
    }
  }

  if (prefs.near !== "off") {
    for (const { a, b } of body.nearLinks) {
      const source = ports.get(a);
      const target = ports.get(b);

      if (source && target) near.push({ a, b, path: detour(source, target, target.centre) });
    }
  }

  return { prereq: prereq.map(draw), near };

  function draw({ from, to, legs, reverse }) {
    const first = legs[0];
    const last = legs.at(-1);
    let path = reverse ? move(last.b.start, last.entry) : move(first.a.end, first.exit);
    let cursor = reverse ? last.b.start : first.a.end;
    let distance = 0;
    const breaks = [];

    if (reverse) legs.reverse();

    for (const leg of legs) {
      const { bar, exit, entry } = leg;

      if (bar === undefined) continue;

      const source = reverse ? entry : exit;
      const target = reverse ? exit : entry;
      path += advance(bar) + across(target);
      distance += Math.abs(bar - cursor);
      underpasses(leg, source, target, distance, breaks);
      distance += Math.abs(target - source);
      cursor = bar;
    }

    const end = reverse ? first.a.end : last.b.start;
    path += advance(end);

    if (breaks.length) breaks.push(distance + Math.abs(end - cursor));

    return { from, to, path, breaks };
  }

  // Optional dotted links use free space, never a slot that rearranges the ranks.
  function detour(a, b, entry) {
    const first = a.row.index;
    const last = b.row.index;

    if (first === last) {
      const side = Math.sign(entry - a.centre);
      const rank = a.row.rank;

      if (Math.abs(rank.indexOf(a) - rank.indexOf(b)) === 1) {
        const mid = (a.start + a.end) / 2;

        return move(mid, a.centre + side * a.half) + across(entry - side * b.half);
      }

      const bar = a.end + gap / 2;

      return move(a.end, a.centre) + advance(bar) + across(entry) + advance(b.end);
    }

    const sign = first < last ? 1 : -1;
    const start = sign > 0 ? a.end : a.start;
    const end = sign > 0 ? b.start : b.end;
    let path = move(start, a.centre);
    let position = a.centre;
    let exit = start;

    for (let i = first + sign; i !== last; i += sign) {
      const { rank } = rows[i];
      const obstacle = rank.find(port => Math.abs(port.centre - position) < port.half + 10);

      if (obstacle) {
        const side = entry < obstacle.centre ? -1 : 1;
        position = obstacle.centre + side * (obstacle.half + 16);
        path += advance(exit + sign * gap / 2) + across(position);
      }

      exit = sign > 0 ? rank[0].end : rank[0].start;
    }

    if (position !== entry) path += advance(end - sign * gap / 2) + across(entry);

    return path + advance(end);
  }
}

function join(legs, a, b, reverse) {
  // A cycle returns to its own port, not the outgoing stem of a different edge.
  const exit = reverse && a.half ? a.centre - a.half / 2 : a.centre;
  const leg = { a, b, reverse, exit };

  legs.push(leg);
  a.row.legs.push(leg);
  b.incoming.push(leg);
}

// Leave daylight in the crossbar at a genuine crossing. Shared stems stay
// solid. Measure along the original path so its arrow and hit geometry stay put.
function underpasses(leg, source, target, distance, breaks) {
  const cuts = [];

  for (const other of leg.a.row.legs) {
    if (leg.exit === other.exit) continue;

    const stem = other.bar === undefined || other.bar > leg.bar ? other.exit : other.entry;

    if (stem <= Math.min(source, target) || stem >= Math.max(source, target)) continue;

    cuts.push(distance + Math.abs(stem - source));
  }

  for (const cut of cuts.sort((a, b) => a - b)) {
    const radius = Math.min(5, (cut - distance) / 2, (distance + Math.abs(target - source) - cut) / 2);
    const previous = breaks.at(-1) ?? 0;

    if (cut - radius > previous) breaks.push(cut - radius, cut + radius);
    else breaks[breaks.length - 1] = Math.max(previous, cut + radius);
  }
}

// When A turns before B, B's stem can cut A's bar, and A's tips can cut B's.
function cuts(a, b) {
  let count = Number(a.lo <= b.stem && b.stem <= a.hi);

  for (const { entry } of a.branches)
    if (b.lo <= entry && entry <= b.hi) count++;

  return count;
}

// Score each insertion by crossings first. Reuse a disjoint lane on ties.
function packForks(forks) {
  const lanes = [];

  for (const fork of forks) {
    let cost = 0;
    const positions = lanes.map(lane => {
      let delta = 0;
      let clear = true;

      for (const other of lane) {
        if (fork.lo > other.hi + 8 || fork.hi < other.lo - 8) continue;

        const before = cuts(fork, other);
        cost += before;
        delta += cuts(other, fork) - before;
        clear = false;
      }

      return { delta, clear };
    });
    let best = cost;
    let slot = 0;
    let reuse = false;

    for (const [i, { delta, clear }] of positions.entries()) {
      if (clear && cost === best && !reuse) {
        slot = i;
        reuse = true;
      }

      cost += delta;

      if (cost < best) {
        best = cost;
        slot = i + 1;
        reuse = false;
      }
    }

    if (reuse) lanes[slot].push(fork);
    else lanes.splice(slot, 0, [fork]);
  }

  return lanes;
}
