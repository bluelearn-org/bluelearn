import { categories, categoryOf } from "../data/categories.js";
import { placeCompanions } from "./companions.js";
import { partition } from "./islands.js";
import { computeLevels, planetRanks } from "./levels.js";
import { DEFAULT_PREFS } from "./prefs.js";

export function buildGravityModel(worldJson, liveGuides = [], prefs = DEFAULT_PREFS) {
  const useBelt = prefs.belt ?? DEFAULT_PREFS.belt;
  const domains = new Map();

  for (const category of categories) {
    domains.set(category.id, {
      ...category,
      guides: [],
      edges: [],
      nearLinks: [],
      bridges: [],
      isSun: false,
      orbitRing: 0,
    });
  }

  // The snapshot owns membership and order. A catalogue refresh can change
  // the text of a card without removing a guide from an existing reading path.
  const live = new Map(liveGuides.map((guide) => [guide.slug, guide]));
  const groups = groupedSubjects(worldJson.groups);
  const guideBySlug = new Map();
  const guides = worldJson.guides.map((entry, index) => {
    const { slug } = entry;
    const current = live.get(slug);
    const subjects = current?.subjects ?? current?.tags ?? subjectsOf(entry, groups);
    const categoryId = domains.has(entry.category) ? entry.category : categoryOf({ tags: subjects });
    const guide = {
      slug,
      variant: entry.variant,
      edition: entry.edition,
      index,
      title: current?.title ?? entry.title ?? slug.replaceAll("-", " "),
      summary: current?.summary ?? entry.summary ?? "",
      author: current?.author ?? entry.author ?? "",
      readTime: current?.read_minutes ?? current?.duration_minutes ?? entry.minutes ?? 0,
      subjects,
      categoryId,
      bodyId: categoryId,
      inBelt: false,
      depth: 0,
      level: 0,
      levelLabel: "Standalone",
      prereqs: [],
      leadsTo: [],
      near: [],
    };
    guideBySlug.set(slug, guide);
    domains.get(categoryId).guides.push(guide);

    return guide;
  });

  const links = connect(worldJson, guideBySlug, domains);
  let requestCount = 0;

  if (prefs.requests ?? DEFAULT_PREFS.requests) {
    for (const request of worldJson.requests ?? []) {
      const target = guideBySlug.get(request.guide_slug);
      const slug = `request:${request.id}`;

      if (request.status !== "open" || !target || guideBySlug.has(slug)) continue;

      const body = domains.get(target.categoryId);
      const node = {
        slug, requestId: request.id, title: request.title, summary: request.summary,
        author: "", readTime: 0, index: guides.length + requestCount,
        categoryId: body.id, bodyId: body.id, subjects: request.subjects,
        prereqs: [], leadsTo: [target.slug], near: [], level: 0, depth: 0,
      };

      guideBySlug.set(slug, node);
      body.guides.push(node);
      body.edges.push({ from: slug, to: target.slug, request: true });
      target.prereqs.push(slug);
      requestCount++;
    }
  }

  computeLevels(guideBySlug, prefs.calculation ?? DEFAULT_PREFS.calculation);

  // A missing guide has no published syllabus. Draw its invitation on the
  // approach to the guide that needs it, not on a planet-wide Level 1 bus.
  for (const node of guideBySlug.values()) {
    if (node.requestId) node.level = guideBySlug.get(node.leadsTo[0]).level - 1;
  }
  const bodyById = new Map();

  for (const body of domains.values()) {
    if (!body.guides.length) continue;

    const small = body.guides.length < 4 && body.edges.length < 2;

    if (useBelt && (body.id === "general" || small) && !body.guides.some(g => g.requestId)) {
      for (const guide of body.guides) guide.bodyId = null;
      continue;
    }

    bodyById.set(body.id, body);
  }

  const bridges = [];

  for (const bridge of links) {
    const a = bodyById.get(bridge.fromId);
    const b = bodyById.get(bridge.toId);

    if (!a || !b) continue;

    bridges.push(bridge);
    a.bridges.push(portal(b, bridge.weight));
    b.bridges.push(portal(a, bridge.weight));
  }

  // Pick the sun before removing strays: it keeps all its guides, so its
  // relative mass cannot decrease when the other bodies shed theirs.
  let sun = bodyById.get("bluelearn") ?? null;

  for (const body of bodyById.values()) {
    const bridgeWeight = body.bridges.reduce((sum, link) => sum + link.count, 0);
    body.mass = body.guides.length + body.edges.length * 2 + bridgeWeight * 1.5;

    if (!sun || (sun.id !== "bluelearn" && body.mass > sun.mass)) sun = body;
  }

  if (sun) sun.isSun = true;

  // The three adjacency lists include cross-domain links, even links to
  // dissolved domains. Removing a true stray can never invalidate an edge.
  if (useBelt) {
    for (const body of bodyById.values()) {
      if (body.isSun) continue;

      body.guides = body.guides.filter((guide) => {
        if (guide.prereqs.length || guide.leadsTo.length || guide.near.length) return true;

        guide.bodyId = null;
        body.mass--;
        return false;
      });

      if (!body.guides.length) bodyById.delete(body.id);
    }
  }

  const belt = [];
  const beltBySlug = new Map();

  for (const guide of guides) {
    if (guide.bodyId !== null) continue;

    guide.inBelt = true;
    const home = domains.get(guide.categoryId);
    const neighbour = [...guide.near, ...guide.prereqs, ...guide.leadsTo]
      .find((slug) => guideBySlug.get(slug).bodyId !== null);
    const item = {
      slug: guide.slug,
      title: guide.title,
      author: guide.author,
      readTime: guide.readTime,
      summary: guide.summary,
      hue: home.hue,
      subject: guide.subjects[0]?.name ?? home.title,
      homeCategoryId: home.id,
      nearestBodyId: guideBySlug.get(neighbour)?.bodyId ?? bodyById.get(home.id)?.id ?? null,
      guide,
    };
    belt.push(item);
    beltBySlug.set(guide.slug, item);
  }

  const planets = [...bodyById.values()]
    .filter((body) => !body.isSun)
    .sort((a, b) => b.mass - a.mass);
  const inner = Math.min(4, Math.ceil(planets.length / 2));
  const allBodies = sun ? [sun, ...planets] : planets;

  for (const [i, body] of planets.entries()) body.orbitRing = i < inner ? 1 : 2;
  for (const body of allBodies) describe(body, guideBySlug);

  // The belt still owns these guides. A planet only displays a reference:
  // its count, mass and private-map copy must not include the guide twice.
  for (const { nearestBodyId, guide } of belt)
    bodyById.get(nearestBodyId)?.companions.push(guide);

  for (const body of allBodies) {
    placeCompanions(body, guideBySlug);
    body.islands = partition(body);
  }

  return {
    sun, planets, allBodies, bodyById, belt, beltBySlug, guides, guideBySlug, bridges,
    totalGuides: guides.length, requestCount,
  };
}

// Repack occupied rows locally, without changing global prerequisite levels,
// the planet's companion positions or any links shown in a guide preview.
export function projectIsland(body, island, model) {
  const guides = island.guides.map(guide => ({ ...guide }));
  const local = new Map(guides.map(guide => [guide.slug, guide]));
  const surface = {
    id: body.id, title: island.title, hue: body.hue, guides,
    edges: island.edges, nearLinks: island.nearLinks, bridges: [],
  };

  describe(surface, local);
  for (const guide of island.belt) surface.companions.push({ ...guide });

  placeCompanions(surface, model.guideBySlug);

  return surface;
}

// Older snapshots carry a subject only on groups, not on each member.
function groupedSubjects(groups = []) {
  const subjects = new Map();

  for (const { id, title, members } of groups) {
    const subject = { slug: id.split(":").at(-1), name: title };

    for (const slug of members) subjects.set(slug, subject);
  }

  return subjects;
}

function subjectsOf(entry, groups) {
  if (entry.subjects) return entry.subjects;
  if (entry.subject)
    return [{ slug: entry.subject, name: entry.subjectName ?? entry.subject.replaceAll("-", " ") }];

  const subject = groups.get(entry.slug);

  return subject ? [subject] : [];
}

function connect(snapshot, guideBySlug, domains) {
  const bridges = new Map();

  function cross(a, b, kind) {
    // Aggregate both directions into one chord, retaining the direction of each pair.
    let fromId = a.categoryId;
    let toId = b.categoryId;

    if (fromId > toId) [fromId, toId] = [toId, fromId];

    const key = `${fromId} ${toId}`;
    let bridge = bridges.get(key);

    if (!bridge) {
      bridge = { fromId, toId, weight: 0, strong: false, pairs: [] };
      bridges.set(key, bridge);
    }

    bridge.pairs.push({ from: a.slug, to: b.slug, kind });
    bridge.weight++;
    bridge.strong ||= kind === "prereq" || bridge.weight >= 3;
  }

  for (const [from, to] of snapshot.edges) {
    const a = guideBySlug.get(from);
    const b = guideBySlug.get(to);
    a.leadsTo.push(to);
    b.prereqs.push(from);

    if (a.categoryId === b.categoryId) domains.get(a.categoryId).edges.push({ from, to });
    else cross(a, b, "prereq");
  }

  for (const [from, to, score] of snapshot.near.toSorted((a, b) => b[2] - a[2])) {
    const a = guideBySlug.get(from);
    const b = guideBySlug.get(to);
    a.near.push(to);
    b.near.push(from);

    if (a.categoryId === b.categoryId) domains.get(a.categoryId).nearLinks.push({ a: from, b: to, score });
    else cross(a, b, "near");
  }

  return [...bridges.values()].sort((a, b) => b.weight - a.weight);
}

function portal({ id, title, hue }, count) {
  return { targetId: id, title, hue, count };
}

function describe(body, guideBySlug) {
  const { tiers, standaloneSlugs } = planetRanks(body.guides, body.edges);
  body.tierCounts = tiers.map(({ level, label, name, slugs }) => ({ level, label, name, count: slugs.length }));
  body.linkedGuides = [];
  body.ranks = tiers.map(tier => tier.slots);
  body.companions = standaloneSlugs.map((slug) => guideBySlug.get(slug));

  for (const [index, tier] of tiers.entries()) {
    for (const slug of tier.slugs) {
      const guide = guideBySlug.get(slug);
      guide.depth = index + 1;
      guide.levelLabel = tier.label;
      body.linkedGuides.push(guide);
    }
  }

  const degree = (guide) => guide.prereqs.length + guide.leadsTo.length;
  body.landmarks = body.guides.toSorted((a, b) =>
    degree(b) - degree(a) || a.depth - b.depth || b.near.length - a.near.length || a.index - b.index,
  ).slice(0, 2);
}
