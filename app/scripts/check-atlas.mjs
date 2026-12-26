import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sampleRequests } from "../src/data/sample-requests.js";
import { layoutIslands } from "../src/atlas/islands.js";
import { layoutSurface } from "../src/atlas/layout.js";
import { buildGravityModel, projectIsland } from "../src/atlas/model.js";
import { layoutSolar } from "../src/atlas/solar.js";
import { buildSurfaceWires } from "../src/atlas/wires.js";

let checked = 0;

for (const name of ["live", "seeded", "community"]) {
  const snapshot = JSON.parse(readFileSync(new URL(`../public/world/${name}.json`, import.meta.url)));
  if (name === "seeded") snapshot.requests = sampleRequests(snapshot.guides);

  for (const calculation of ["total", "depth"]) for (const belt of [true, false]) {
    const model = buildGravityModel(snapshot, [], { belt, calculation });

    for (const density of ["airy", "compact"])
      checkPortraitSky(model, density, `${name} ${calculation} ${density} belt=${belt} portrait`);

    for (const body of model.bodyById.values()) {
      if (body.islands.length) {
        checkPortraitIslands(body.islands, `${name}/${body.id} portrait islands`);
        const members = body.islands.flatMap(place => place.guides.map(guide => guide.slug));
        assert.deepEqual(members.sort(), body.guides.map(guide => guide.slug).sort());

        for (const island of body.islands) {
          const surface = projectIsland(body, island, model);

          for (const guide of island.guides) {
            if (guide.requestId) assert(island.members.has(guide.leadsTo[0]));
          }

          for (const dir of ["pyramid-up", "flow-right", "tree-down"]) {
            const prefs = { dir, near: "always" };
            const layout = layoutSurface(surface, prefs);
            const wires = buildSurfaceWires(surface, layout, prefs);
            const label = `${name}/${body.id}/${island.id} ${dir}`;

            check(surface, layout, wires, label);
            for (const slug of island.members) assert(layout.cardBySlug.has(slug), `${label}: lost ${slug}`);
            checked++;
          }
        }
      }

      const companions = body.guides.filter(guide => !guide.level);

      for (const item of model.belt)
        if (item.nearestBodyId === body.id) companions.push(item.guide);

      for (const dir of ["pyramid-up", "flow-right", "tree-down"]) {
        for (const density of ["airy", "compact"]) {
          for (const standalone of ["rim", "base", "hide"]) {
            const prefs = { dir, density, standalone, near: "always" };
            const layout = layoutSurface(body, prefs);
            const wires = buildSurfaceWires(body, layout, prefs);
            const label = `${name}/${body.id} ${calculation} ${dir} ${density} ${standalone} belt=${belt}`;
            check(body, layout, wires, label);
            checkCompanions(companions, layout, standalone, label);
            checked++;
          }
        }
      }
    }
  }
}

console.log(`Atlas: checked ranks, bends, crossings and card clearance on ${checked} surfaces.`);

// Check the sky as it is, then every number of planets at the largest size
// and with the longest category name.
function checkPortraitSky(model, density, label) {
  const largest = { title: "Mathematics", mass: 999 };

  for (let run = -1; run <= model.planets.length; run++) {
    const count = run < 0 ? model.planets.length : run;
    const inner = Math.min(4, Math.ceil(count / 2));
    const planets = run < 0 ? model.planets : model.planets.slice(0, count)
      .map((body, i) => ({ ...body, ...largest, orbitRing: i < inner ? 1 : 2 }));
    const sun = run < 0 ? model.sun : model.sun && { ...model.sun, ...largest };
    const allBodies = sun ? [sun, ...planets] : planets;
    const ids = new Set(allBodies.map(body => body.id));
    const bridges = model.bridges.filter(({ fromId, toId }) => ids.has(fromId) && ids.has(toId));
    const { bodies, asteroids, bounds } = layoutSolar({ ...model, planets, allBodies, bridges }, { density }, true);
    const shapes = [];

    assert.equal(bodies.length, allBodies.length, `${label}: lost a planet`);
    assert.equal(asteroids.length, model.belt.length, `${label}: lost a rock`);
    assert.equal(bounds.x + bounds.width / 2, 0, `${label}: sun off centre`);
    assert.equal(bounds.y + bounds.height / 2, 0, `${label}: sun off centre`);

    for (const { id, title, isSun, x, y, r } of bodies) {
      if (isSun) assert(x === 0 && y === 0, `${label}: sun off centre`);

      // The largest phone type in atlas.css: 34px names (42px for the sun)
      // over 27px counts, with a generous width for each character.
      const w = Math.max(150, title.length * (isSun ? 24.5 : 19.8));
      const h = isSun ? 84 : 75;
      shapes.push({ owner: id, x, y, r, w: 0, h: 0 });
      shapes.push({ owner: id, x: x - w / 2, y: y + r + 4, r: 0, w, h });
    }

    for (const { slug, x, y, r } of asteroids) shapes.push({ owner: slug, x, y, r, w: 0, h: 0 });

    for (const [i, a] of shapes.entries()) {
      assert(a.x - a.r >= bounds.x && a.x + a.w + a.r <= bounds.x + bounds.width
        && a.y - a.r >= bounds.y && a.y + a.h + a.r <= bounds.y + bounds.height,
      `${label}: ${a.owner} leaves the sky with ${count} planets`);

      for (const b of shapes.slice(0, i)) {
        if (a.owner === b.owner) continue;

        const dx = Math.max(a.x - b.x - b.w, b.x - a.x - a.w, 0);
        const dy = Math.max(a.y - b.y - b.h, b.y - a.y - a.h, 0);
        assert(Math.hypot(dx, dy) > a.r + b.r, `${label}: ${a.owner} overlaps ${b.owner} with ${count} planets`);
      }
    }
  }
}

function checkPortraitIslands(islands, label) {
  const { boxes, places, bounds } = layoutIslands(islands, true);
  // The art, then a name and a count that each wrap once.
  const height = 252;

  assert.equal(places.size, islands.length, `${label}: lost an island`);
  for (const island of islands)
    for (const id of island.connections.keys()) assert(places.has(id), `${label}: passage to missing ${id}`);

  for (const [i, a] of boxes.entries()) {
    assert(a.x >= bounds.x && a.x + a.w <= bounds.x + bounds.width
      && a.y >= bounds.y && a.y + height <= bounds.y + bounds.height, `${label}: ${a.island.id} leaves the sea`);

    for (const b of boxes.slice(0, i))
      assert(Math.abs(a.x - b.x) >= a.w || Math.abs(a.y - b.y) >= height, `${label}: ${a.island.id} overlaps ${b.island.id}`);
  }
}

function checkCompanions(companions, { cards, cardBySlug, dir }, mode, label) {
  const axis = dir === "flow-right" ? "x" : "y";
  const foundation = cards.find(card => card.guide.depth === 1);

  for (const guide of companions) {
    const card = cardBySlug.get(guide.slug);

    if (mode === "hide") {
      assert(!card, `${label}: visible independent guide ${guide.slug}`);
      continue;
    }

    assert(card?.isStandalone && !guide.depth, `${label}: missing or ranked ${guide.slug}`);

    if (mode === "base" && foundation) {
      assert.equal(card[axis], foundation[axis], `${label}: misplaced ${guide.slug}`);
    } else {
      const matches = guide.near.map(slug => cardBySlug.get(slug)).filter(peer => peer?.guide.depth);

      if (matches.length)
        assert(matches.some(peer => peer[axis] === card[axis]), `${label}: misplaced ${guide.slug}`);
    }

    for (const other of cards) {
      if (other !== card && Math.abs(card.x - other.x) < card.w && Math.abs(card.y - other.y) < card.h)
        assert.fail(`${label}: ${guide.slug} overlaps ${other.slug}`);
    }
  }
}

function check(body, layout, wires, label) {
  const { cards, cardBySlug, dir } = layout;
  const axis = dir === "flow-right" ? "x" : "y";
  const ranks = new Map();
  const segments = [];

  for (const { slug, depth } of body.linkedGuides) {
    const position = cardBySlug.get(slug)[axis];

    if (ranks.has(depth)) assert.equal(position, ranks.get(depth), `${label}: wrapped ${slug}`);
    ranks.set(depth, position);
  }

  const expected = new Set(body.edges.map(({ from, to }) => `${from} ${to}`));

  for (const wire of wires.prereq) {
    const { from, to } = wire;
    const a = cardBySlug.get(from);
    const b = cardBySlug.get(to);
    const path = readPath(wire, cards, label);

    assert(expected.delete(`${from} ${to}`), `${label}: unexpected ${from} → ${to}`);
    if (b.guide.depth === a.guide.depth + 1)
      assert(path.length <= 3, `${label}: unnecessary detour ${from} → ${to}`);

    for (const segment of path) {
      for (const other of segments) {
        if (segment.from === other.from) continue;
        if (segment.horizontal === other.horizontal) {
          if (segment.fixed === other.fixed && segment.lo < other.hi && segment.hi > other.lo)
            assert.fail(`${label}: shared track from ${from} and ${other.from}`);
        } else if (interior(segment, other.fixed) && interior(other, segment.fixed)) {
          assert.fail(`${label}: false junction from ${from} and ${other.from}`);
        }
      }
      segments.push(segment);
    }
  }

  assert.equal(expected.size, 0, `${label}: missing prerequisites`);
  for (const wire of wires.near) readPath(wire, cards, label);
}

function interior(segment, coordinate) {
  if (coordinate <= segment.lo || coordinate >= segment.hi) return false;

  const distance = segment.offset + Math.abs(coordinate - segment.start);
  const gaps = segment.breaks;

  for (let i = 1; i < gaps.length; i += 2)
    if (distance > gaps[i - 1] && distance < gaps[i]) return false;

  return true;
}

// Inspect the emitted SVG, independently of the router's ranks and lanes.
function readPath({ path, from, breaks }, cards, label) {
  assert.match(path, /^M-?[\d.]+ -?[\d.]+(?:[HV]-?[\d.]+)+$/, label);
  const result = [];
  let [x, y] = path.slice(1).split(/[ HV]/, 2).map(Number);
  let offset = 0;

  for (const [, command, value] of path.matchAll(/([HV])(-?[\d.]+)/g)) {
    const horizontal = command === "H";
    const start = horizontal ? x : y;
    const fixed = horizontal ? y : x;
    const end = Number(value);
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);

    for (const card of cards) {
      const hit = horizontal
        ? y > card.y && y < card.y + card.h && lo < card.x + card.w && hi > card.x
        : x > card.x && x < card.x + card.w && lo < card.y + card.h && hi > card.y;

      if (hit) assert.fail(`${label}: ${path} crosses ${card.slug}`);
    }

    result.push({ from, horizontal, fixed, start, lo, hi, offset, breaks });
    offset += hi - lo;
    if (horizontal) x = end;
    else y = end;
  }

  return result;
}
