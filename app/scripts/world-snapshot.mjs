// Writes the stored world map of one catalogue to public/world/<source>.json:
// a place and the card text for each guide, the prerequisite edges and the
// near links.
//
//   node scripts/world-snapshot.mjs live|seeded|community|beta
//
// `community` and `beta` read the public functions of the database at
// SUPABASE_URL, with the publishable key in SUPABASE_KEY.
//
// The browser derives the islands from this file alone, without the guide list.
// The same catalogue gives the same bytes: every input is sorted, and nothing
// in the file is random or dated.
import { mkdir, writeFile } from "node:fs/promises";
import { register } from "node:module";
import { format } from "prettier";
import { assembleCommunity } from "../../edge/src/community-file.ts";
import { databaseService } from "../account-proxy.mjs";
import { categories, categoryOf } from "../src/data/categories.js";
import { nearLinks, pairKey } from "../src/features/near-links.js";

// near-links.js loads its model through a Vite asset import (`?url`). Node has
// no such import: this hook gives it the same model file as a data URL.
const assetHook = `
  import { readFile } from "node:fs/promises";

  export async function resolve(specifier, context, next) {
    if (!specifier.endsWith("?url")) return next(specifier, context);

    const { url } = await next(specifier.slice(0, -4), context);

    return { url: url + "?url", shortCircuit: true };
  }

  export async function load(url, context, next) {
    if (!url.endsWith("?url")) return next(url, context);

    const bytes = await readFile(new URL(url.slice(0, -4)));
    const data = "data:application/octet-stream;base64," + bytes.toString("base64");

    return {
      format: "module",
      source: "export default " + JSON.stringify(data),
      shortCircuit: true,
    };
  }
`;

register(`data:text/javascript,${encodeURIComponent(assetHook)}`);

const origins = {
  live: "https://api.bluelearn.org",
  seeded: `http://127.0.0.1:${process.env.BLUEPRINT_API_PORT || 8803}`,
  community: "https://api.bluelearn.org",
  beta: process.env.SUPABASE_URL,
};

// The guide at 0, 0. The sample catalogue has no Bluelearn guide, so its
// centre is the guide without prerequisites that leads to the most guides.
const centres = {
  live: "what-is-bluelearn",
  seeded: "measuring-physical-quantities-and-units",
  beta: "what-is-bluelearn",
};

// One cell holds one card or one folded group, in the unit of `branch` in
// studies.js. A cell is as far from its neighbours as the cards of
// `canvas-world`: 1.15 units across and 1.12 units down.
const cell = { x: 1.15, y: 1.12 };

const source = process.argv[2];

if (!Object.hasOwn(origins, source))
  throw new Error(
    "Usage: node scripts/world-snapshot.mjs live|seeded|community|beta",
  );

const origin = origins[source];

if (!origin || (source === "beta" && !process.env.SUPABASE_KEY))
  throw new Error("Set SUPABASE_URL and SUPABASE_KEY to read the beta guides.");

const { guides, edges } = await readSource();
const linked = new Set(edges.flat());
const near = await automaticLinks(
  guides.filter(({ slug }) => !linked.has(slug)),
);
// enough: each run places the whole catalogue again, so a new guide can move
// the guides around it. Start from the places in the last snapshot when a
// published place must stay fixed.
const world = placeWorld(guides, edges, near, centreOf(guides, near));
// A guide with an edge has no place to gain from a near link. Its near links
// let a reader move to another branch, so they leave out each guide that
// people already put before or after it.
const line = readingLines(edges);
const jumps = await automaticLinks(
  guides.filter(({ slug }) => linked.has(slug)),
  (slug) => new Set([...line.get(slug)].map((other) => pairKey(slug, other))),
);
const stored = new Map(
  [...near, ...jumps].map((link) => [pairKey(link.a, link.b), link]),
);
const snapshot = {
  source,
  guides: world.guides.map((place, i) => ({
    ...place,
    ...cardText(guides[i]),
    subjects: guides[i].tags.map(({ slug, name }) => ({ slug, name })),
  })),
  groups: world.groups,
  edges,
  near: [...stored.values()]
    .sort((x, y) => compare(x.a, y.a) || compare(x.b, y.b))
    .map(({ a, b, score }) => [a, b, Math.round(score * 1000) / 1000]),
};
const file = new URL(`../public/world/${source}.json`, import.meta.url);

await mkdir(new URL(".", file), { recursive: true });
await writeFile(
  file,
  await format(JSON.stringify(snapshot), { parser: "json" }),
);

console.log(
  `${source}: ${guides.length} guides, ${edges.length} edges, ${stored.size} near links, ${world.groups.length} groups`,
);

async function readJSON(origin, path) {
  const response = await fetch(origin + path, {
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);

  return response.json();
}

async function readSource() {
  if (source === "beta") {
    const file = await callDatabase("catalogue_file");
    const arrows = await callDatabase("map_edges");
    const known = new Set(file.guides.map(({ slug }) => slug));

    return {
      guides: file.guides.sort((a, b) => compare(a.slug, b.slug)),
      // A topic without a default explanation has arrows but no card.
      edges: arrows
        .filter((arrow) => arrow.every((slug) => known.has(slug)))
        .sort(comparePairs),
    };
  }

  // Nobody orders Community guides, so they have no paths and no walkthroughs.
  if (source === "community") {
    const { file } = await assembleCommunity(databaseService());

    return {
      guides: file.guides.sort((a, b) => compare(a.slug, b.slug)),
      edges: [],
    };
  }

  const guides = await readCollection(origin, "guides");
  const objectives = await readCollection(origin, "objectives");
  const paths = await readEach(
    origin,
    objectives,
    ({ slug }) => `/objectives/${encodeURIComponent(slug)}`,
  );
  const walkthroughs = await readEach(
    origin,
    guides,
    ({ slug }) => `/guides/${encodeURIComponent(slug)}/walkthrough`,
  );

  return { guides, edges: prerequisites(guides, paths, walkthroughs) };
}

async function callDatabase(name) {
  const response = await fetch(`${origin}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: process.env.SUPABASE_KEY,
      "Content-Profile": "app_api",
      "Content-Type": "application/json",
    },
    body: "{}",
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);

  return response.json();
}

// A missing page must never look like a missing guide.
async function readCollection(origin, name) {
  const items = new Map();
  const sort = name === "guides" ? "&sort=newest" : "";
  let total;

  for (let page = 1; ; page++) {
    const result = await readJSON(
      origin,
      `/${name}?page=${page}&limit=100${sort}`,
    );
    const list = result[name];

    total ??= result.total;

    if (
      result.total !== total ||
      items.size + list.length > total ||
      (!list.length && items.size < total)
    )
      throw new Error(`The ${name} list changed while it was read.`);

    for (const item of list) {
      if (items.has(item.slug))
        throw new Error(`The ${name} list repeats ${item.slug}.`);

      items.set(item.slug, item);
    }

    if (items.size === total)
      return [...items.values()].sort((a, b) => compare(a.slug, b.slug));
  }
}

// A new beta database can hold sample guides only, so its known centre may be
// missing. In any other catalogue that is an error.
function centreOf(guides, near) {
  const known = centres[source];
  const missing =
    source === "beta" && !guides.some(({ slug }) => slug === known);

  return known && !missing ? known : mostLinked(guides, near);
}

// The centre of a source without a known centre: the guide with the most near
// links. On a tie, the first slug.
function mostLinked(guides, near) {
  const counts = new Map(guides.map(({ slug }) => [slug, 0]));

  for (const { a, b } of near)
    for (const slug of [a, b]) counts.set(slug, counts.get(slug) + 1);

  const most = Math.max(...counts.values());

  return guides.find(({ slug }) => counts.get(slug) === most)?.slug;
}

// What the world shows for a guide: on its card and in the side panel.
function cardText({ title, summary, author, duration_minutes, subjects, tags, edition }) {
  // The current guide list calls its subjects `tags`.
  const primary = subjects?.[0] ?? tags[0];

  return {
    title: title ?? null,
    summary: summary ?? null,
    author: author ?? null,
    minutes: duration_minutes ?? null,
    subject: primary?.slug ?? null,
    subjectName: primary?.name ?? null,
    ...(edition && { edition }),
  };
}

// Reads four details at a time. The results keep the order of `items`.
async function readEach(origin, items, path) {
  const results = [];
  let next = 0;

  async function reader() {
    while (next < items.length) {
      const i = next++;
      results[i] = await readJSON(origin, path(items[i]));
    }
  }

  await Promise.all([reader(), reader(), reader(), reader()]);

  return results;
}

// The connections people made: the arrows of every path and of every
// walkthrough. An arrow to a request has no guide at its end.
function prerequisites(guides, paths, walkthroughs) {
  const known = new Set(guides.map(({ slug }) => slug));
  const edges = new Map();

  function add(from, to) {
    if (!known.has(from?.slug) || !known.has(to?.slug)) return;

    edges.set(`${from.slug} ${to.slug}`, [from.slug, to.slug]);
  }

  for (const { snapshot } of paths) {
    const byId = new Map(snapshot.nodes.map((node) => [node.id, node]));

    for (const { from_node_id, to_node_id } of snapshot.drawn_edges)
      add(byId.get(from_node_id), byId.get(to_node_id));
  }

  for (const { nodes, edges: arrows } of walkthroughs) {
    const byId = new Map(nodes.map((node) => [node.id, node]));

    for (const { from_id, to_id } of arrows)
      add(byId.get(from_id), byId.get(to_id));
  }

  return [...edges.values()].sort(comparePairs);
}

// Each guide of `asking` asks for its near guides as the Home window asks:
// every other guide counts as connected. `removedOf(slug)` gives the pairs
// that a guide must not get. A guide can have more stored links than it asks
// for, because other guides choose it too.
async function automaticLinks(asking, removedOf = () => undefined) {
  const links = new Map();

  for (const guide of asking) {
    const others = new Set(guides.map(({ slug }) => slug));
    others.delete(guide.slug);

    const result = await nearLinks(guides, others, {
      removed: removedOf(guide.slug),
    });

    if (result.state !== "ready")
      throw new Error(`No near links for ${guide.slug}: ${result.state}.`);

    for (const link of result.links) links.set(pairKey(link.a, link.b), link);
  }

  return [...links.values()].sort(
    (x, y) => compare(x.a, y.a) || compare(x.b, y.b),
  );
}

/**
 * Gives every guide one place. The centre guide is at 0, 0 with the other
 * Bluelearn guides around it. Each other category takes a sector around the
 * centre, in the order of `categories`, as wide as its share of the guides.
 *
 * Inside its region, a guide grows away from the centre after its deepest
 * prerequisite of the same region. A guide without an edge joins a group of
 * its subject, or sits beside its strongest near guide of its category, or
 * stays free in its sector.
 */
function placeWorld(guides, edges, near, centre) {
  // Only a source that chose its centre from no guides at all has none.
  if (!centre) return { guides: [], groups: [] };
  if (!guides.some(({ slug }) => slug === centre))
    throw new Error(`The centre guide ${centre} is not in the catalogue.`);

  const categoryBySlug = new Map(
    guides.map((guide) => [guide.slug, categoryOf(guide)]),
  );
  const regionBySlug = new Map(categoryBySlug).set(centre, "bluelearn");
  const before = readingOrder(edges);
  const linked = new Set(edges.flat());
  // The centre has a place of its own, so it never folds into a group.
  const lonely = guides.filter(
    ({ slug }) => !linked.has(slug) && slug !== centre,
  );
  const groups = formGroups(lonely, categoryBySlug);
  const groupOf = new Map(
    groups.flatMap((group) => group.members.map((slug) => [slug, group])),
  );
  const loose = lonely
    .map(({ slug }) => slug)
    .filter((slug) => !groupOf.has(slug));
  const anchors = nearAnchors(loose, near, regionBySlug);
  const nodes = new Map();
  const depth = new Map();

  function measure(slug) {
    if (!depth.has(slug))
      depth.set(
        slug,
        Math.max(-1, ...(before.get(slug) ?? []).map(measure)) + 1,
      );

    return depth.get(slug);
  }

  for (const group of groups)
    nodes.set(group.id, makeNode(group.id, group.category, "group"));

  for (const { slug } of guides) {
    if (groupOf.has(slug)) continue;

    const kind = linked.has(slug)
      ? "tree"
      : anchors.has(slug)
        ? "leaf"
        : "free";
    nodes.set(slug, makeNode(slug, regionBySlug.get(slug), kind));
  }

  const nodeOf = (slug) => nodes.get(groupOf.get(slug)?.id ?? slug);
  const centreNode = nodes.get(centre);

  centreNode.level = 0;

  for (const node of nodes.values()) {
    if (node === centreNode || node.kind !== "tree") continue;

    node.level = measure(node.id) + 1;
    node.before = (before.get(node.id) ?? []).map(nodeOf);
  }

  for (const node of nodes.values()) {
    if (!node.before.length) continue;

    const [deepest] = node.before
      .filter((prerequisite) => prerequisite.region === node.region)
      .sort((a, b) => b.level - a.level || compare(a.id, b.id));

    if (deepest) adopt(deepest, node);
  }

  for (const [slug, anchor] of anchors) adopt(nodeOf(anchor), nodes.get(slug));

  for (const node of nodes.values()) levelOf(node);
  for (const node of nodes.values()) weigh(node);

  const sectors = sectorAngles(guides, categoryBySlug, centre);
  const all = [...nodes.values()];

  spread(
    all.filter(
      (node) =>
        node.region === "bluelearn" &&
        node !== centreNode &&
        (!node.parent || node.parent === centreNode),
    ),
    -Math.PI / 2,
    (3 * Math.PI) / 2,
  );

  for (const [region, { start, end }] of sectors)
    spread(
      all.filter((node) => node.region === region && !node.parent),
      start,
      end,
    );

  grow(all, sectors);

  const placeOf = ({ cell: [i, j] }) => ({
    x: Math.round(i * cell.x * 100) / 100,
    y: Math.round(j * cell.y * 100) / 100,
  });

  return {
    guides: guides.map(({ slug }) => {
      const group = groupOf.get(slug);

      return group
        ? {
            slug,
            x: null,
            y: null,
            category: categoryBySlug.get(slug),
            group: group.id,
          }
        : {
            slug,
            ...placeOf(nodes.get(slug)),
            category: categoryBySlug.get(slug),
            group: null,
          };
    }),
    groups: groups
      .map((group) => ({
        id: group.id,
        title: group.title,
        category: group.category,
        ...placeOf(nodes.get(group.id)),
        members: group.members,
      }))
      .sort((a, b) => compare(a.id, b.id)),
  };
}

function makeNode(id, region, kind) {
  return {
    id,
    region,
    kind,
    level: null,
    parent: null,
    children: [],
    before: [],
    weight: 0,
    angle: 0,
    cell: null,
  };
}

function adopt(parent, child) {
  child.parent = parent;
  parent.children.push(child);
}

// Nodes are placed level by level. A guide joined by prerequisites is one
// level after its deepest prerequisite. A group or a free card is on the
// first level, and a near guide one level after the card it sits beside.
function levelOf(node) {
  node.level ??= node.parent ? levelOf(node.parent) + 1 : 1;

  return node.level;
}

function weigh(node) {
  node.weight ||= Math.max(
    1,
    node.children.reduce((sum, child) => sum + weigh(child), 0),
  );

  return node.weight;
}

// The prerequisites of each guide, without an edge that closes a cycle: two
// paths can put the same guides in different orders.
function readingOrder(edges) {
  const after = new Map();
  const before = new Map();

  for (const [from, to] of edges) {
    if (reaches(after, to, from)) continue;

    append(after, from, to);
    append(before, to, from);
  }

  return before;
}

// For each guide with an edge, every guide that the edges put before it or
// after it, at any distance.
function readingLines(edges) {
  const after = new Map();
  const before = new Map();

  for (const [from, to] of edges) {
    append(after, from, to);
    append(before, to, from);
  }

  function reached(next, start) {
    const stack = [start];
    const seen = new Set();

    while (stack.length) {
      for (const slug of next.get(stack.pop()) ?? []) {
        if (seen.has(slug)) continue;

        seen.add(slug);
        stack.push(slug);
      }
    }

    return seen;
  }

  return new Map(
    [...new Set(edges.flat())].map((slug) => [
      slug,
      reached(after, slug).union(reached(before, slug)),
    ]),
  );
}

function reaches(after, start, goal) {
  const stack = [start];
  const seen = new Set(stack);

  while (stack.length) {
    const slug = stack.pop();

    if (slug === goal) return true;

    for (const next of after.get(slug) ?? []) {
      if (seen.has(next)) continue;

      seen.add(next);
      stack.push(next);
    }
  }

  return false;
}

// Guides without an edge that share a subject form one group in their own
// category. The subject with the most such guides goes first.
function formGroups(lonely, categoryBySlug) {
  const open = new Set(lonely.map(({ slug }) => slug));
  const groups = [];

  for (;;) {
    const shared = new Map();

    for (const guide of lonely) {
      if (!open.has(guide.slug)) continue;

      const category = categoryBySlug.get(guide.slug);

      for (const { slug, name } of guide.tags) {
        const id = `group:${category}:${slug}`;

        if (!shared.has(id))
          shared.set(id, { id, title: name, category, members: [] });

        shared.get(id).members.push(guide.slug);
      }
    }

    const [largest] = [...shared.values()].sort(
      (a, b) => b.members.length - a.members.length || compare(a.id, b.id),
    );

    if (!largest || largest.members.length < 2) return groups;

    for (const slug of largest.members) open.delete(slug);
    groups.push(largest);
  }
}

// The strongest near guide of the same region for each loose guide. Where
// guides choose each other in a circle, the first slug of the circle stays
// free and the others sit beside it.
function nearAnchors(loose, near, regionBySlug) {
  const anchors = new Map();

  for (const slug of loose) {
    let best;

    for (const { a, b, score } of near) {
      const other = a === slug ? b : b === slug ? a : null;

      if (!other || regionBySlug.get(other) !== regionBySlug.get(slug))
        continue;

      if (!best || score > best.score) best = { other, score };
    }

    if (best) anchors.set(slug, best.other);
  }

  for (const slug of loose) {
    const chain = [];
    let step = slug;

    while (anchors.has(step) && !chain.includes(step)) {
      chain.push(step);
      step = anchors.get(step);
    }

    if (chain.includes(step))
      anchors.delete(chain.slice(chain.indexOf(step)).sort(compare)[0]);
  }

  return anchors;
}

// Each category except Bluelearn, clockwise from the top, as wide as its
// share of the guides outside the centre.
function sectorAngles(guides, categoryBySlug, centre) {
  const counts = new Map();

  for (const { slug } of guides) {
    const category = categoryBySlug.get(slug);

    if (slug === centre || category === "bluelearn") continue;

    counts.set(category, (counts.get(category) ?? 0) + 1);
  }

  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const sectors = new Map();
  let start = -Math.PI / 2;

  for (const { id } of categories) {
    const count = counts.get(id);

    if (!count) continue;

    const end = start + (2 * Math.PI * count) / total;
    sectors.set(id, { start, end });
    start = end;
  }

  return sectors;
}

// Each tree takes a slice of the angle as wide as its number of outer cards.
// The largest tree stands in the middle and the others alternate around it.
function spread(nodes, start, end) {
  const total = nodes.reduce((sum, { weight }) => sum + weight, 0);
  const ordered = [];
  let at = start;

  [...nodes]
    .sort((a, b) => b.weight - a.weight || compare(a.id, b.id))
    .forEach((node, i) => (i % 2 ? ordered.unshift(node) : ordered.push(node)));

  for (const node of ordered) {
    const width = ((end - start) * node.weight) / total;
    node.angle = at + width / 2;
    spread(node.children, at, at + width);
    at += width;
  }
}

// Places the centre first, then the trees, the groups, the near guides and
// the free cards. Each node takes the free cell nearest to its place: one
// cell further out than the node it grows from, beside the guide it is near
// to, or just outside the Bluelearn cards in its direction. A node of a
// sector stays in its sector, and a guide stays further out than each of its
// prerequisites.
function grow(nodes, sectors) {
  const regions = ["bluelearn", ...sectors.keys()];
  const middle = nodes.filter(({ region }) => region === "bluelearn");
  const taken = new Set();

  nodes.sort(
    (a, b) =>
      phase(a) - phase(b) ||
      a.level - b.level ||
      regions.indexOf(a.region) - regions.indexOf(b.region) ||
      a.angle - b.angle ||
      compare(a.id, b.id),
  );

  for (const node of nodes) {
    const sector = sectors.get(node.region);
    const [x, y] = targetOf(node, middle);
    // A Bluelearn guide is placed before a prerequisite in a sector.
    const placed = node.before.filter(({ cell }) => cell);
    const minimum = Math.max(-1, ...placed.map(radiusOf));

    node.cell = nearestCell(x, y, (candidate) => {
      if (taken.has(candidate.join())) return false;
      if (sector && !within(candidate, sector.start, sector.end)) return false;

      return radiusOf({ cell: candidate }) > minimum;
    });
    taken.add(node.cell.join());
  }
}

function phase(node) {
  if (node.region === "bluelearn") return 0;
  if (node.kind === "tree") return 1;
  if (node.kind === "group") return 2;
  if (node.kind === "leaf") return 4;

  return node.children.length ? 3 : 5;
}

// A child stands one cell further out than its parent, turned as far from
// the direction of the parent as its slice is from the slice of the parent.
// A near guide aims at the card it is near to, so a free cell next to that
// card is nearer than any other cell. A node without a parent stands one
// cell beyond the last Bluelearn card on its ray.
function targetOf(node, middle) {
  const { parent } = node;

  if (node.level === 0) return [0, 0];

  if (!parent) {
    const ray = polar(1, node.angle);
    const reach = middle
      .filter(({ cell }) => cell)
      .map(({ cell }) => positionOf(cell))
      .filter(([x, y]) => Math.abs(x * ray[1] - y * ray[0]) < cell.x)
      .map(([x, y]) => x * ray[0] + y * ray[1]);

    return polar(Math.max(0, ...reach) + cell.x, node.angle);
  }

  const [x, y] = positionOf(parent.cell);
  const turn = x || y ? Math.atan2(y, x) - parent.angle : 0;
  const step = node.kind === "tree" ? cell.x : cell.x / 4;

  return polar(Math.hypot(x, y) + step, node.angle + turn);
}

function polar(radius, angle) {
  return [radius * Math.cos(angle), radius * Math.sin(angle)];
}

function positionOf([i, j]) {
  return [i * cell.x, j * cell.y];
}

function radiusOf({ cell }) {
  return Math.hypot(...positionOf(cell));
}

// Angles run clockwise from the top, from -π/2 to 3π/2, as the sectors do.
function within(candidate, start, end) {
  const [x, y] = positionOf(candidate);
  const angle = Math.atan2(y, x);
  const turned = angle < -Math.PI / 2 ? angle + 2 * Math.PI : angle;

  return turned >= start && turned < end;
}

// Every cell nearer than `reach` cells is inside the square around the
// target, so the first free cell of that circle is the nearest free cell.
function nearestCell(x, y, free) {
  const ci = Math.round(x / cell.x);
  const cj = Math.round(y / cell.y);

  for (let reach = 2; ; reach *= 2) {
    const candidates = [];

    for (let i = ci - reach; i <= ci + reach; i++) {
      for (let j = cj - reach; j <= cj + reach; j++) {
        const gap = Math.hypot(i * cell.x - x, j * cell.y - y);

        if (gap <= reach * cell.y) candidates.push({ i, j, gap });
      }
    }

    candidates.sort((a, b) => a.gap - b.gap || a.i - b.i || a.j - b.j);

    const found = candidates.find(({ i, j }) => free([i, j]));

    if (found) return [found.i, found.j];
  }
}

function append(map, key, value) {
  if (!map.has(key)) map.set(key, []);

  map.get(key).push(value);
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function comparePairs([a1, b1], [a2, b2]) {
  return compare(a1, a2) || compare(b1, b2);
}
