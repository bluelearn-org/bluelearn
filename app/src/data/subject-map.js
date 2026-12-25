import { number, readMap } from "./graph.js";

/**
 * Shows a subject as a tree in the shape that `studyModel` returns for a
 * `tree: true` study. Each path that contains a guide of the subject is one
 * folded group of all its guides, in reading order. The subject guides that
 * are in no path go in one last group.
 *
 * `paths` holds one `/objectives/:slug` response (`{ objective, snapshot }`)
 * for each path of the catalogue. The path tags do not find every path that
 * contains a guide of the subject.
 */
export function subjectMap(subject, guides, paths) {
  const ofSubject = (guide) =>
    guide.tags.some((tag) => tag.slug === subject.slug);
  const groups = [];
  const inPath = new Set();

  for (const { objective, snapshot } of [...paths].sort(byCreation)) {
    const route = readMap(snapshot, guides).items.filter((item) => item.guide);

    if (!route.some(({ guide }) => ofSubject(guide))) continue;

    groups.push({
      id: `path:${objective.slug}`,
      title: objective.title,
      path: objective,
      steps: route,
    });
    for (const step of route) inPath.add(step.slug);
  }

  const loose = guides
    .filter((guide) => ofSubject(guide) && !inPath.has(guide.slug))
    .sort(byTitle);

  if (loose.length)
    groups.push({
      id: `guides:${subject.slug}`,
      title: "Individual guides",
      steps: loose.map((guide) => ({ guide })),
    });

  const items = [];
  const edges = [];

  function add(fields, parent) {
    const index = items.length;
    const item = {
      ...fields,
      index,
      number: number(index + 1),
      before: [],
      after: [],
      orders: [],
      parent,
    };

    items.push(item);

    return item;
  }

  const reach = Math.ceil(groups.length / 2);
  const root = add({
    id: `subject:${subject.slug}`,
    title: subject.name,
    members: [],
    // Higher than the row is wide, so the links to folded groups run down
    // from the root and join above the row.
    position: { x: 0, y: -1.2 * reach },
    guideCount: guides.filter(ofSubject).length,
  });

  groups.forEach(({ id, title, path, steps }, slot) => {
    // Each group has its own column, so an open group never covers another.
    const side = slot % 2 ? -1 : 1;
    const group = add({
      id,
      title,
      path,
      folded: true,
      position: { x: side * (Math.floor(slot / 2) + 1), y: 0 },
      guideCount: steps.length,
    });

    group.members = steps.map(({ guide, id: node }) =>
      add(
        {
          id: `${id}/${node ?? guide.slug}`,
          node,
          title: guide.title,
          slug: guide.slug,
          guide,
        },
        group,
      ),
    );
    edges.push({ from: root, to: group });
    root.after.push(group);
    group.before.push(root);
  });

  return {
    columns: [],
    items,
    edges,
    orders: new Map(),
    byId: new Map(items.map((item) => [item.id, item])),
  };
}

function byCreation(a, b) {
  return (
    Date.parse(a.objective.created_at) - Date.parse(b.objective.created_at) ||
    a.objective.slug.localeCompare(b.objective.slug)
  );
}

function byTitle(a, b) {
  return a.title.localeCompare(b.title, "en") || a.slug.localeCompare(b.slug);
}
