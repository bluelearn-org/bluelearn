// Only order edges enter the parent index. A public island may contain
// conflicting prerequisites from several paths; visit each card once.
export function readingOrder(parents, through) {
  const order = new Set();
  const visited = new Set();

  function visit(id) {
    if (visited.has(id)) return;

    visited.add(id);
    parents.get(id).forEach(visit);
    order.add(id);
  }

  if (through === undefined) {
    for (const id of parents.keys()) visit(id);
  } else visit(through);

  return order;
}

export function indexBoard({ nodes, links }) {
  const index = new Map();
  const before = new Map();
  const after = new Map();

  for (const node of nodes) {
    index.set(node.id, node);
    before.set(node.id, []);
    after.set(node.id, new Set());
  }

  for (const { from, to, kind } of links) {
    if (kind === "related") continue;

    before.get(to).push(from);
    after.get(from).add(to);
  }

  return { index, before, after };
}

export function neighborsOf(board, index, id) {
  const neighbors = [];

  for (const [edgeId, link] of board.links.entries()) {
    const outgoing = link.from === id;

    if (!outgoing && link.to !== id) continue;

    const node = index.get(outgoing ? link.to : link.from);
    neighbors.push({ edgeId, link, node, outgoing });
  }

  return neighbors;
}

export function lantern(trail, before, after) {
  const here = trail.at(-1);
  const choices = after.get(here);
  const light = new Map();
  const previous = new Map();

  for (const next of choices) {
    for (const branch of after.get(next)) light.set(branch, "branch");
  }

  // An exit can also be a neighbour, or lead back into the walked route.
  for (const [i, step] of trail.entries()) {
    previous.set(step, trail[i - 1]);
    for (const exit of after.get(step)) light.set(exit, "quiet");
    light.set(step, "trail");
  }

  for (const id of before.get(here)) light.set(id, "near");
  for (const id of choices) light.set(id, "near");
  light.set(here, "near");

  function wire(from, to) {
    if (previous.get(to) === from) return "trail";
    if (from === here || to === here) return "near";
    if (!light.has(from) || !light.has(to) || light.get(from) === "branch")
      return;
    if (light.get(to) === "branch")
      return choices.has(from) ? "branch" : undefined;

    return "quiet";
  }

  return { light, wire };
}

export function guideCount(start, index, after) {
  // A shared guide at a merge is one stop, however many ways lead there.
  const reached = new Set([start]);
  let count = 0;

  for (const id of reached) {
    if (index.get(id).kind === "guide") count++;

    for (const next of after.get(id)) reached.add(next);
  }

  return `${count} ${count === 1 ? "guide" : "guides"}`;
}

// Removes each island whose last card is among the given cards.
export function dropVacatedIslands(next, ids, index) {
  const vacated = new Set();

  for (const id of ids) {
    const { islandId } = index.get(id);

    if (islandId) vacated.add(islandId);
  }

  if (!vacated.size) return next;

  for (const node of next.nodes) vacated.delete(node.islandId);

  if (!vacated.size) return next;

  const islands = next.islands.filter(({ id }) => !vacated.has(id));

  return { ...next, islands };
}
