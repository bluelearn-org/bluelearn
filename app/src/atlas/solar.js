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

export function layoutSolar(model, prefs = DEFAULT_PREFS) {
  const orbit = SPACE[prefs.density ?? DEFAULT_PREFS.density].orbit;
  const { inner, outer, rx, ry } = orbit;
  const innerCount = model.planets.reduce((count, body) => count + (body.orbitRing === 1), 0);
  const outerCount = model.planets.length - innerCount;
  const orbits = [];

  const innerY = inner * 0.43;
  const outerY = outer * 0.55;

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

    if (inside) angle = TURN * INNER_PLACES[count - 1][slot];
    else if (!inside && count === 7) angle += [0, 0, -0.05, -0.14, 0.14, 0.05, 0][slot];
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

  const asteroids = layoutBelt(model.belt, bodyPosById, rx, ry);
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

  halfWidth += 14;
  halfHeight += 14;
  const bounds = { x: -halfWidth, y: -halfHeight, width: halfWidth * 2, height: halfHeight * 2 + 28 };

  return { bounds, center: { x: 0, y: 0 }, orbits, bodies, bodyPosById, asteroids, chords };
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
    const r = 6 + seed % 4;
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
