export const number = (n) => String(n).padStart(2, "0");

export function readMap(snapshot, guides) {
  const bySlug = new Map(guides.map((guide) => [guide.slug, guide]));
  const byId = new Map(
    snapshot.nodes.map((item) => [
      item.id,
      {
        ...item,
        // A path can choose another teacher than the default of the topic.
        guide: item.choice ?? bySlug.get(item.slug),
        before: [],
        after: [],
        orders: [],
      },
    ]),
  );
  const edges = snapshot.drawn_edges.map(({ from_node_id, to_node_id }) => {
    const from = byId.get(from_node_id);
    const to = byId.get(to_node_id);
    from.after.push(to);
    to.before.push(from);
    return { from, to };
  });

  // Some reading orders include the target guide; others list only its prerequisites.
  const orders = new Map();
  for (const row of snapshot.orders) {
    const goal = byId.get(row.target_node_id);
    if (!orders.has(goal)) orders.set(goal, []);
    orders.get(goal).push(row);
  }
  for (const [goal, rows] of orders) {
    const path = rows
      .sort((a, b) => a.position - b.position)
      .map((row) => byId.get(row.node_id));
    if (!path.includes(goal)) path.push(goal);
    orders.set(goal, path);
    path.forEach((item, i) => item.orders.push({ goal, path, i }));
  }

  // Keep the published sequence. For unnumbered entries, place prerequisites first for vertical reading.
  const items = [];
  const seen = new Set();
  function place(item) {
    if (seen.has(item)) return;
    seen.add(item);
    item.before.forEach(place);
    item.index = items.length;
    item.number = number(items.length + 1);
    items.push(item);
  }
  for (const path of orders.values()) path.forEach(place);
  byId.forEach(place);
  return { items, byId, edges, orders };
}

// Puts the guides near a lone guide on both sides of it. A near link has no
// direction, so a near guide gets no number and the link stays out of `edges`.
export function addNear(model, links, guides) {
  const [lone] = model.items;
  const bySlug = new Map(guides.map((guide) => [guide.slug, guide]));
  const near = links.map(({ a, b }, i) => {
    const guide = bySlug.get(a === lone.slug ? b : a);
    const item = {
      ...guide,
      guide,
      index: i + 1,
      near: true,
      before: [],
      after: [],
      orders: [],
    };

    return { from: lone, to: item };
  });
  const items = [lone, ...near.map(({ to }) => to)];

  return {
    ...model,
    items,
    byId: new Map(items.map((item) => [item.id, item])),
    near,
  };
}

// Reads GET /guides/:slug/walkthrough: the prerequisites and follow-ups of one
// guide. A generated walkthrough has no published reading order.
export function readWalkthrough({ nodes, edges }, guides) {
  return readMap(
    {
      nodes,
      drawn_edges: edges.map(({ from_id, to_id }) => ({
        from_node_id: from_id,
        to_node_id: to_id,
      })),
      orders: [],
    },
    guides,
  );
}
