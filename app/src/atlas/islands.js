import { categoryOfSubject } from "../data/categories.js";

// A subject can have many spellings (and several database slugs). These
// shelves name places, not new tags or prerequisites. First match wins.
const regions = {
  computing: [
    ["networks", "Networks & security", /network|cybersecurity|tailscale|devops/],
    ["machines", "Hardware & robotics", /robotics|arduino|embedded-systems|computer-engineering|gpu-programming/],
    ["ai", "AI & machine learning", /artificial-intelligence|machine-learning/],
    ["signals", "Morse code", /morse-code/],
    ["c", "C programming", /\bc-programming-language\b/],
    ["languages", "Languages", /kotlin|rust-programming|java-programming|programming-in-r|javascript|react/],
    ["code", "Programming", /programming/],
    ["cs", "Computer science", /computer-science|algorithm/],
  ],
  mathematics: [
    ["logic", "Logic & proofs", /logic|proofs/],
    ["statistics", "Statistics", /statistics|time-series|combinations/],
    ["calculus", "Calculus", /calculus|integration/],
    ["geometry", "Geometry & algebra", /geometry|linear-algebra|lines-in-theory|quadratic|metric-spaces|functions/],
    ["numbers", "Numbers", /arithmetic|numbers|numerals|notation/],
  ],
  bluelearn: [
    ["standards", "Content standards", /content-standards|regulations|verification/],
    ["writing", "Contributing", /contribute|writing/],
    ["maps", "Maps & paths", /graph|walkthrough|objective|target-guide/],
    ["basics", "Getting started", /bluelearn/],
  ],
  life: [
    ["trees", "Trees & plants", /dendrology|agriculture/],
    ["herbs", "Herbalism", /herbalism/],
    ["data", "Bioinformatics", /bioinformatics|computational-biology/],
    ["biology", "Biology", /anatomy|biology/],
  ],
  mind: [
    ["thinking", "Critical thinking", /critical-thinking/],
    ["attention", "Attention & practice", /meditation|learning|productivity/],
    ["meaning", "Ideas & meaning", /philosophy|semiotics|psychology/],
  ],
};

export function partition(body) {
  const groups = new Map();
  const home = new Map();
  const published = body.guides.filter(guide => !guide.requestId);

  if (published.length < 10) return [];

  function settle(guide, id, title) {
    if (!groups.has(id)) groups.set(id, { id, title, guides: [], count: 0 });

    const group = groups.get(id);
    group.guides.push(guide);
    home.set(guide.slug, group);

    if (!guide.requestId) group.count++;
  }

  const unplaced = [];

  for (const guide of published) {
    const tags = guide.subjects.filter(tag => categoryOfSubject(tag.slug) === body.id);
    const terms = [guide.slug, ...tags.map(tag => tag.slug)].join(" ");
    const region = regions[body.id]?.find(([, , pattern]) => pattern.test(terms));
    const tag = tags.find(tag => tag.slug !== body.id);

    if (region) settle(guide, region[0], region[1]);
    else if (tag) settle(guide, tag.slug.replace(/-\d+$/, ""), tag.name);
    else unplaced.push(guide);
  }

  // A sparsely tagged guide can still have a real neighbour. Don't invent
  // an island from each keyword of its title, or split a request from its target.
  for (const guide of unplaced) {
    const peer = [...guide.near, ...guide.prereqs, ...guide.leadsTo].find(slug => home.has(slug));
    const group = home.get(peer);

    if (group) settle(guide, group.id, group.title);
    else settle(guide, "general", `${body.title} essentials`);
  }

  if (groups.size < 2) return [];

  for (const guide of body.guides) {
    if (!guide.requestId) continue;

    const group = home.get(guide.leadsTo[0]);
    settle(guide, group.id, group.title);
  }

  for (const guide of body.companions) {
    if (!guide.inBelt) continue;

    const neighbour = guide.near.find(slug => home.has(slug));
    const group = home.get(neighbour) ?? groups.values().next().value;
    home.set(guide.slug, group);
  }

  const islands = [...groups.values()].sort((a, b) => a.id.localeCompare(b.id));

  for (const island of islands) {
    island.members = new Set(island.guides.map(guide => guide.slug));
    island.belt = body.companions.filter(guide => guide.inBelt && home.get(guide.slug) === island);
    island.edges = body.edges.filter(edge => island.members.has(edge.from) && island.members.has(edge.to));
    island.nearLinks = body.nearLinks.filter(edge => home.get(edge.a) === island && home.get(edge.b) === island);
    island.connections = new Map();
  }

  for (const { from, to } of body.edges) {
    const a = home.get(from), b = home.get(to);

    if (a === b) continue;

    a.connections.set(b.id, (a.connections.get(b.id) ?? 0) + 1);
  }

  return islands;
}

export function layoutIslands(islands, portrait = false) {
  const columns = Math.min(portrait ? 2 : 4, Math.ceil(Math.sqrt(islands.length * 1.6)), islands.length);
  const rows = Math.ceil(islands.length / columns);
  // Two columns stack more islands, so leave room for captions that wrap.
  const pitch = 272, step = portrait ? 292 : 256;
  const places = new Map();
  const boxes = [];

  for (let row = 0; row < rows; row++) {
    const count = Math.ceil((islands.length - boxes.length) / (rows - row));

    for (let i = 0; i < count; i++) {
      const island = islands[boxes.length];
      const x = (i - (count - 1) / 2) * pitch + (rows > 1 ? (row % 2 ? 34 : -34) : 0);
      const y = row * step + (i % 2 ? 18 : -18);
      const box = { x: x - 126, y, w: 252, h: 210, island };
      places.set(island.id, box);
      boxes.push(box);
    }
  }

  const width = columns * pitch + 80;
  const bounds = { x: -width / 2, y: -54, width, height: rows * step + (portrait ? 44 : 28) };

  return { places, boxes, bounds };
}
