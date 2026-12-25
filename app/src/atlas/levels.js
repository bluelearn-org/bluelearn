const tierNames = ["Foundations", "Core", "Applied", "Advanced", "Mastery"];

export function tierLabel(level) {
  return `Level ${level}`;
}

// Rank across planet boundaries before projecting onto occupied local rows.
export function computeLevels(guideBySlug, mode) {
  const ancestors = new Map();

  for (const { from, to } of readingOrder(guideBySlug)) {
    const parent = guideBySlug.get(from);
    const child = guideBySlug.get(to);
    parent.level ||= 1;

    if (mode === "depth") {
      child.level = Math.max(child.level, parent.level + 1);
      continue;
    }

    // enough: distinct ancestor sets fit these catalogues; switch to packed
    // bitsets if long chains make quadratic storage a constraint.
    if (!ancestors.has(to)) ancestors.set(to, new Set());

    const required = ancestors.get(to);
    required.add(from);
    for (const slug of ancestors.get(from) ?? []) required.add(slug);
    child.level = required.size + 1;
  }
}

export function planetRanks(guides, prereqEdges) {
  const nodes = new Map();
  const occupied = [...new Set(guides.map(g => g.level).filter(Boolean))].sort((a, b) => a - b);
  const indices = new Map(occupied.map((level, i) => [level, i]));

  for (const { slug, title, level } of guides)
    nodes.set(slug, { slug, title, level: indices.get(level), parents: [], children: [] });
  const rows = [];
  const independent = [];

  // A long link competes for a position in each intervening rank, just like
  // a card. The slot is not a guide and never enters counts or reading order.
  for (const edge of prereqEdges) {
    let parent = nodes.get(edge.from);
    let child = nodes.get(edge.to);

    if (parent.level > child.level) [parent, child] = [child, parent];

    for (let level = parent.level + 1; level < child.level; level++) {
      const slot = { via: edge, level, parents: [parent], children: [] };
      (rows[level] ??= []).push(slot);
      parent.children.push(slot);
      parent = slot;
    }

    parent.children.push(child);
    child.parents.push(parent);
  }

  for (const node of nodes.values()) {
    if (node.level !== undefined)
      (rows[node.level] ??= []).push(node);
    else independent.push(node);
  }

  orderRanks(rows);

  const tiers = rows.map((row, index) => ({
    level: occupied[index],
    name: tierNames[Math.min(index, tierNames.length - 1)],
    label: tierLabel(occupied[index]),
    slugs: row.filter(node => !node.via).map(node => node.slug),
    slots: row.map(({ slug, via, parents, children }) => ({
      slug, via,
      parents: parents.map(node => node.index),
      children: children.map(node => node.index),
    })),
  }));
  const standaloneSlugs = independent.sort(byTitle).map((node) => node.slug);

  return { tiers, standaloneSlugs };
}

// Drop only edges back to an active ancestor. On return from visit(to), all
// edges out of `to` are recorded, so reversing puts parents before children.
function readingOrder(nodes) {
  const active = new Set();
  const done = new Set();
  const forward = [];

  function visit(from) {
    if (done.has(from)) return;

    active.add(from);

    for (const to of nodes.get(from).leadsTo.toSorted()) {
      if (active.has(to)) continue;

      visit(to);
      forward.push({ from, to });
    }

    active.delete(from);
    done.add(from);
  }

  for (const slug of [...nodes.keys()].sort()) visit(slug);

  return forward.reverse();
}

// Alternate from leaves and roots, keeping the best complete ordering rather
// than trading a crossing above a rank for two below it.
function orderRanks(rows) {
  let best = Infinity;
  let saved;

  for (let pass = 0; pass < 6; pass++) {
    const towardsRoot = pass % 2 === 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[towardsRoot ? rows.length - 1 - i : i];
      orderRow(row, towardsRoot ? "children" : "parents");
    }

    untangle(rows);
    let crossings = 0;

    for (const row of rows) {
      for (const [i, node] of row.entries()) {
        node.position = (i + 0.5) / row.length;

        for (let j = 0; j < i; j++)
          for (const left of row[j].parents)
            for (const right of node.parents)
              if (left.index > right.index) crossings++;
      }
    }

    if (!crossings) return;
    if (crossings >= best) continue;

    best = crossings;
    saved = rows.map(row => row.slice());
  }

  for (const [i, row] of saved.entries()) {
    rows[i] = row;
    for (const [index, node] of row.entries()) node.index = index;
  }
}

function orderRow(row, direction) {
  for (const node of row) {
    const neighbours = node[direction];
    const sum = neighbours.reduce((total, other) => total + other.position, 0);

    node.centre = neighbours.length ? sum / neighbours.length : Infinity;
  }

  // Stable ties keep the order learned on the other side of the rank.
  row.sort((a, b) => a.centre - b.centre);

  // Positions in [0, 1] are comparable even when a link skips a narrower row.
  for (const [i, node] of row.entries()) node.position = (i + 0.5) / row.length;
}

// Moving one slot past another only changes the crossings between those two
// sets of neighbours. Each accepted move strictly reduces the global count.
// enough: local insertion sweeps for tens of siblings; use a layered solver
// if hundreds of guides share one depth or coordinated moves become necessary.
function untangle(rows) {
  for (const row of rows)
    for (const [index, node] of row.entries()) node.index = index;

  let changed;

  do {
    changed = false;

    for (const row of rows) {
      for (let i = 0; i < row.length; i++) {
        const node = row[i];
        let best = i;
        let gain = 0;

        for (const step of [-1, 1]) {
          let saved = 0;

          for (let j = i + step; j >= 0 && j < row.length; j += step) {
            const other = row[j];
            saved += step * (inversions(node.parents, other.parents) +
              inversions(node.children, other.children));

            if (saved > gain) {
              gain = saved;
              best = j;
            }
          }
        }

        if (best === i) continue;

        row.splice(i, 1);
        row.splice(best, 0, node);
        changed = true;
      }

      for (const [index, node] of row.entries()) node.index = index;
    }
  } while (changed);
}

function inversions(a, b) {
  let delta = 0;

  for (const left of a)
    for (const right of b) delta += Math.sign(left.index - right.index);

  return delta;
}

function byTitle(a, b) {
  return a.title.localeCompare(b.title, "en") || a.slug.localeCompare(b.slug, "en");
}
