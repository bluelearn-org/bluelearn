// A neighbour suggests a place on the page, not a prerequisite or a grade.
// Never feed these placements back into ranking, gravity or recommendations.
export function placeCompanions(body, guideBySlug) {
  const ranked = body.linkedGuides;
  const local = new Map(ranked.map(guide => [guide.slug, guide]));
  const load = body.ranks.map(() => 0);
  const votes = new Map();

  // Combine evidence by depth. Near links arrive strongest first, so a tie
  // keeps the closest neighbour and each winning rank has a concrete anchor.
  for (const { a, b, score } of body.nearLinks) {
    const source = local.get(a);
    const target = local.get(b);

    if (Boolean(source) === Boolean(target)) continue;

    const slug = source ? b : a;
    const peer = source ?? target;

    if (!votes.has(slug)) votes.set(slug, new Map());

    const depths = votes.get(slug);

    if (!depths.has(peer.depth)) depths.set(peer.depth, { peer, total: 0 });

    depths.get(peer.depth).total += score;
  }

  for (const guide of body.companions) {
    let winner;

    for (const vote of votes.get(guide.slug)?.values() ?? [])
      if (!winner || vote.total > winner.total) winner = vote;

    const anchor = winner?.peer ?? nearest(guide, local, guideBySlug);
    // Without a match, share the margins evenly rather than pretending the
    // guide is foundational. An entirely unranked planet has no tiers.
    const depth = anchor?.depth ?? (load.length ? load.indexOf(Math.min(...load)) + 1 : 0);

    if (depth) load[depth - 1]++;
    guide.placement = { depth, anchor: anchor?.slug };
  }
}

function nearest(guide, local, guideBySlug) {
  // A belt reference can have a direct neighbour in another category.
  for (const slug of guide.near)
    if (local.has(slug)) return local.get(slug);

  for (const slug of guide.near) {
    const neighbour = guideBySlug.get(slug);

    if (neighbour.categoryId !== guide.categoryId) continue;

    for (const next of neighbour.near)
      if (local.has(next)) return local.get(next);
  }

  const words = new Set(terms(guide.slug));
  let best;
  let score = 0;

  for (const candidate of local.values()) {
    const shared = candidate.subjects.some(subject => guide.subjects.some(other => other.slug === subject.slug));
    let weight = shared ? 1 : 0;

    for (const word of terms(candidate.slug))
      if (words.has(word)) weight++;

    if (weight > score) {
      best = candidate;
      score = weight;
    }
  }

  return best;
}

function terms(slug) {
  return slug.split("-").filter(word => word.length > 3 && !/^(what|with|from|into|that|this|your|using|introduction|guide)$/.test(word));
}

// Insert in a free gap next to the closest guide, or extend the nearer end.
// Real guides and through-lanes keep their original coordinates.
export function addCompanions(rows, companions, mode, pitch) {
  if (!companions.length || mode === "hide") return;
  if (!rows.length) rows.push([]);

  for (const guide of companions) {
    const { depth, anchor } = guide.placement;
    const row = rows[mode === "base" || !depth ? 0 : depth - 1];
    const target = row.find(node => node.guide?.slug === anchor)?.position ?? 0;
    let at = row.length;
    let position = row.length ? row.at(-1).position + pitch : 0;

    for (let i = 0; i < row.length; i++) {
      const high = row[i].position - pitch;
      const low = i ? row[i - 1].position + pitch : -Infinity;

      if (low > high) continue;

      const candidate = Math.max(low, Math.min(high, target));

      if (Math.abs(candidate - target) < Math.abs(position - target)) {
        position = candidate;
        at = i;
      }
    }

    row.splice(at, 0, { guide, position });
  }
}
