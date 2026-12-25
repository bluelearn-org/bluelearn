import { number } from "./graph.js";

/**
 * Reads the stored snapshot of the world into the shape that `studyModel`
 * returns for a `tree` study. The snapshot is the record of positions and of
 * the text on each card, so the world needs no guide list.
 *
 * The items run from the centre of the world outwards. The guides of a group
 * follow the group, which starts folded. `near` holds `{ from, to, score }`
 * items for the automatic links, strongest first. A near link has no
 * direction, so it stays out of
 * `edges`, `before` and `after`.
 */
export function worldModel(snapshot) {
  const bySlug = new Map(snapshot.guides.map((entry) => [entry.slug, entry]));
  const places = [];

  for (const entry of snapshot.guides) {
    if (entry.group) continue;

    places.push({
      ...guideCard(entry),
      position: { x: entry.x, y: entry.y },
    });
  }

  for (const { id, title, category, x, y, members } of snapshot.groups) {
    places.push({
      id,
      title,
      category,
      position: { x, y },
      folded: true,
      members,
    });
  }

  places.sort(fromCentre);

  const items = [];

  function add(fields, parent) {
    const item = {
      ...fields,
      index: items.length,
      number: number(items.length + 1),
      before: [],
      after: [],
      orders: [],
      parent,
    };

    items.push(item);

    return item;
  }

  for (const place of places) {
    const item = add(place);

    if (!place.members) continue;

    item.members = place.members.map((slug) =>
      add(guideCard(bySlug.get(slug)), item),
    );
  }

  const byId = new Map(items.map((item) => [item.id, item]));
  // A link to a guide inside a group joins the group, which holds the place.
  const placeOf = (id) => {
    const item = byId.get(id);

    return item?.parent ?? item;
  };
  const links = new Map();

  for (const [a, b] of snapshot.edges) {
    const from = placeOf(a);
    const to = placeOf(b);

    if (from === to) continue;

    links.set(`${from.index} ${to.index}`, { from, to });
  }

  const edges = [...links.values()].sort(
    (x, y) => x.from.index - y.from.index || x.to.index - y.to.index,
  );

  for (const { from, to } of edges) {
    from.after.push(to);
    to.before.push(from);
  }

  // A branch counts each guide it reaches once, also where two paths meet.
  for (const item of items) {
    if (!item.position) continue;

    const reach = new Set([item]);

    for (const step of reach) {
      for (const next of step.after) reach.add(next);
    }

    item.guideCount = 0;

    for (const step of reach) item.guideCount += step.members?.length ?? 1;
  }

  const near = [];

  for (const [a, b, score] of snapshot.near)
    near.push({ from: byId.get(a), to: byId.get(b), score });

  // The strongest link comes first.
  near.sort(
    (x, y) =>
      y.score - x.score ||
      x.from.index - y.from.index ||
      x.to.index - y.to.index,
  );

  return { columns: [], items, edges, orders: new Map(), byId, near };
}

// The fields that the stage and the side panel read from a guide item.
// enough: the title and the summary are as old as the snapshot. A guide that
// is renamed or removed later shows its old card until the next run of
// scripts/world-snapshot.mjs. Read the text from the catalogue when the world
// must follow each change at once.
function guideCard({ slug, title, summary, author, minutes, category }) {
  return {
    id: slug,
    title,
    slug,
    guide: { slug, title, summary, author, duration_minutes: minutes },
    category,
  };
}

function fromCentre(a, b) {
  const distance = (place) => Math.hypot(place.position.x, place.position.y);
  const angle = (place) => Math.atan2(place.position.y, place.position.x);

  return (
    distance(a) - distance(b) || angle(a) - angle(b) || a.id.localeCompare(b.id)
  );
}
