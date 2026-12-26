import { SPACE } from "./layout.js";
import { DEFAULT_PREFS } from "./prefs.js";

const TURN = 2 * Math.PI;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const LABEL_MARGIN = 34;
// The places of one to four inner planets, in turns. The inner orbit is flat,
// so a planet straight above or below the sun would cover it or its caption.
const INNER_PLACES = [
  [0.875],
  [0.34, 0.875],
  [0.5, 0.875, 0.16],
  [0.16, 0.34, 0.625, 0.875],
];

const PORTRAIT = { inner: 220, innerY: 285, outer: 360, outerY: 520, rx: 450, ry: 660 };
// Places for a tall sky, clockwise in turns. The inner sides sit above the
// sun's middle, to keep their captions beside its disc and off its caption.
const PORTRAIT_INNER_PLACES = [
  [0.75],
  [0.75, 0.25],
  [0.75, 0.965, 0.535],
  [0.75, 0.965, 0.25, 0.535],
];
const PORTRAIT_OUTER_PLACES = [
  [0.25],
  [0.056, 0.444],
  [0.75, 0.056, 0.444],
  [0.9, 0.094, 0.406, 0.6],
  [0.876, 0.052, 0.25, 0.448, 0.624],
  [0.75, 0.906, 0.058, 0.25, 0.442, 0.594],
  [0.75, 0.891, 0.052, 0.162, 0.338, 0.448, 0.609],
];

export function layoutSolar(model, prefs = DEFAULT_PREFS, portrait = false) {
  const orbit = SPACE[prefs.density ?? DEFAULT_PREFS.density].orbit;
  const { inner, outer, rx, ry } = portrait ? PORTRAIT : orbit;
  const innerCount = model.planets.reduce((count, body) => count + (body.orbitRing === 1), 0);
  const outerCount = model.planets.length - innerCount;
  const orbits = [];

  const innerY = portrait ? PORTRAIT.innerY : inner * 0.43;
  const outerY = portrait ? PORTRAIT.outerY : outer * 0.55;

  if (innerCount) orbits.push({ kind: "inner", rx: inner, ry: innerY });
  if (outerCount) orbits.push({ kind: "outer", rx: outer, ry: outerY });
  if (model.belt.length) orbits.push({ kind: "belt", r: rx, rx, ry });

  const bodies = [];
  const bodyPosById = new Map();

  for (const body of model.allBodies) {
    const { id, isSun, title, hue, plate, mass, orbitRing } = body;
    const r = isSun ? orbit.sun : Math.min(68, 48 + Math.sqrt(mass) * 1.6);
    const inside = orbitRing === 1;
    const slot = bodies.length - 1 - (inside ? 0 : innerCount);
    const count = inside ? innerCount : outerCount;
    // Leave a lane below the inner captions. On a full outer ring, moving
    // its southern pair outwards keeps the next two worlds off those labels.
    let angle = isSun ? 0 : TURN * (slot / count - 0.25);

    if (!isSun) {
      const places = portrait
        ? (inside ? PORTRAIT_INNER_PLACES : PORTRAIT_OUTER_PLACES)[count - 1]
        : inside && INNER_PLACES[count - 1];
      if (places) angle = TURN * places[slot];
      else if (!portrait && !inside && count === 7)
        angle += [0, 0, -0.05, -0.14, 0.14, 0.05, 0][slot];
    }
    const x = isSun ? 0 : (inside ? inner : outer) * Math.cos(angle);
    const y = isSun ? 0 : (inside ? innerY : outerY) * Math.sin(angle);

    bodies.push({
      id, isSun, x, y, r, angle, hue, title, plate, count: body.guides.filter(g => !g.requestId).length,
      requests: body.guides.filter(g => g.requestId).length,
      mass, orbitRing, body,
    });
    bodyPosById.set(id, { x, y, r });
  }

  const chords = model.bridges.map(({ fromId, toId, weight, strong }) => {
    const a = bodyPosById.get(fromId);
    const b = bodyPosById.get(toId);
    const cx = (a.x + b.x) / 2 - (b.y - a.y) * 0.08;
    const cy = (a.y + b.y) / 2 + (b.x - a.x) * 0.08;
    const path = `M${a.x} ${a.y}Q${cx} ${cy} ${b.x} ${b.y}`;

    return { fromId, toId, weight, strong, path };
  });

  const captions = portrait ? bodies.map(captionBox) : [];
  const asteroids = portrait
    ? layoutTallBelt(model.belt, bodyPosById, captions, rx, ry)
    : layoutBelt(model.belt, bodyPosById, rx, ry);
  let halfWidth = (outerCount ? outer : innerCount ? inner : 0) + 90;
  let halfHeight = (outerCount ? outerY : innerCount ? innerY : 0) + 80;

  if (asteroids.length) {
    halfWidth = Math.max(halfWidth, rx);
    halfHeight = Math.max(halfHeight, ry);

    for (const rock of asteroids) {
      halfWidth = Math.max(halfWidth, Math.abs(rock.x) + rock.r);
      halfHeight = Math.max(halfHeight, Math.abs(rock.y) + rock.r);
    }
  }

  for (const { left, right, bottom } of captions) {
    halfWidth = Math.max(halfWidth, -left, right);
    halfHeight = Math.max(halfHeight, bottom);
  }

  halfWidth += 14;
  halfHeight += 14;
  const height = halfHeight * 2 + (portrait ? 0 : 28);
  const bounds = { x: -halfWidth, y: -halfHeight, width: halfWidth * 2, height };

  return { bounds, center: { x: 0, y: 0 }, orbits, bodies, bodyPosById, asteroids, chords };
}

// Room for the largest phone caption in atlas.css. Its type grows as the map
// shrinks, so the drawn text can only be smaller than this box.
function captionBox({ x, y, r, title, isSun }) {
  const half = Math.max(150, title.length * (isSun ? 25 : 20)) / 2;
  const top = y + r + 4;

  return { left: x - half, right: x + half, top, bottom: top + (isSun ? 84 : 75) };
}

// A tall belt runs close to the outer worlds. Slide each rock along it to the
// nearest open place, and start another lane outside only when it is full.
function layoutTallBelt(belt, bodies, captions, rx, ry) {
  const asteroids = [];
  // Give fingers room between a few rocks; pack a busy belt tighter.
  const spacing = Math.max(42 + LABEL_MARGIN, Math.min(120, 2400 / belt.length));
  const step = 0.02;
  const steps = Math.ceil(TURN / step);

  for (const [i, item] of belt.entries()) {
    const { slug, hue, title, subject, nearestBodyId } = item;
    let seed = 0;

    for (let j = 0; j < slug.length; j++) seed = (seed * 31 + slug.charCodeAt(j)) >>> 0;

    const home = bodies.get(nearestBodyId);
    const start = home && (home.x || home.y)
      ? Math.atan2(home.y / ry, home.x / rx)
      : i * GOLDEN_ANGLE;
    const r = 18 + seed % 4;
    let drift = seed % 13;
    let angle, x, y;

    for (let turn = 0; ; turn++) {
      if (turn === steps) {
        turn = 0;
        drift += spacing;
      }

      // Try 0, +1, -1, +2, -2... steps from home.
      angle = start + (turn % 2 ? 1 : -1) * Math.ceil(turn / 2) * step;
      x = (rx + drift) * Math.cos(angle);
      y = (ry + drift) * Math.sin(angle);

      if (isOpen(x, y, r)) break;
    }

    asteroids.push({ slug, x, y, r, angle, hue, title, subject, nearestBodyId, item });
  }

  return asteroids;

  function isOpen(x, y, r) {
    for (const rock of asteroids)
      if (Math.hypot(rock.x - x, rock.y - y) < spacing) return false;

    for (const body of bodies.values())
      if (Math.hypot(body.x - x, body.y - y) < body.r + r + 10) return false;

    for (const { left, right, top, bottom } of captions) {
      const dx = Math.max(left - x, 0, x - right);
      const dy = Math.max(top - y, 0, y - bottom);

      if (Math.hypot(dx, dy) < r + 8) return false;
    }

    return true;
  }
}

function layoutBelt(belt, bodies, rx, ry) {
  const asteroids = [];
  const siblings = Map.groupBy(belt, item => item.nearestBodyId);

  for (const [i, item] of belt.entries()) {
    const { slug, hue, title, subject, nearestBodyId } = item;
    let seed = 0;

    for (let j = 0; j < slug.length; j++) seed = (seed * 31 + slug.charCodeAt(j)) >>> 0;

    const home = bodies.get(nearestBodyId);
    const family = siblings.get(nearestBodyId);
    const offset = family.indexOf(item) - (family.length - 1) / 2;
    const angle = home && (home.x || home.y)
      ? Math.atan2(home.y / ry, home.x / rx) + offset * 0.14
      : i * GOLDEN_ANGLE;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const r = 10 + seed % 4;
    let drift = (seed % 25) - 12;

    // Project each settled disc onto this radial line. Push past the far
    // intersection so no later push can undo an earlier separation.
    // enough: O(n^2) repulsion for <=120 belt asteroids; use spatial hash if belt exceeds 250.
    for (const other of asteroids) {
      const dx = other.x - rx * cos;
      const dy = other.y - ry * sin;
      const across = dx * sin - dy * cos;
      const gap = r + other.r + LABEL_MARGIN;

      if (Math.abs(across) >= gap) continue;

      drift = Math.max(drift, dx * cos + dy * sin + Math.sqrt(gap ** 2 - across ** 2));
    }

    const x = (rx + drift) * cos;
    const y = (ry + drift) * sin;
    asteroids.push({ slug, x, y, r, angle, hue, title, subject, nearestBodyId, item });
  }

  return asteroids;
}
