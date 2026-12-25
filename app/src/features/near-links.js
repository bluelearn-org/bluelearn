// Two guides of one subject are near at any score, so a guide is not left
// alone inside its own subject. Guides of different subjects are near only
// from this score.
// enough: tuned on little data: 161 public guides and 88 connections people
// made, 17 December 2026, with Potion base 8M on titles and summaries. This
// score found the most real connections at limits 3, 5 and 10. Measure it
// again when the model, the embedded text or the subject tags change, or when
// the catalogue is several times larger.
export const CROSS_SUBJECT_FLOOR = 0.6;

// The browser scores one bounded batch: the guides of one view. A pair is an
// unconnected guide and one other guide.
// enough: 1.7 µs for each pair on a desktop, so the bound costs about 50 ms.
// A phone was not measured. Lower the bound when a phone shows the links late.
// Links for the whole catalogue must come from the server.
export const NEAR_BATCH_PAIRS = 30_000;

const records = new WeakMap();

export function pairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// A guide without a connection a person made gets links to its nearest guides,
// mostly of its own subjects. An automatic link means "near" and never orders
// the guides it joins. The result is a suggestion: this file stores nothing.
export async function nearLinks(guides, connected, options = {}) {
  const {
    removed = new Set(),
    limit = 3,
    signal = new AbortController().signal,
  } = options;

  signal.throwIfAborted();

  const lonely = guides.filter((guide) => !connected.has(guide.slug));
  const size = lonely.length * (guides.length - 1);

  if (size > NEAR_BATCH_PAIRS) return { state: "too-large", links: [] };
  if (!size) return { state: "ready", links: [] };

  const candidates = guides.map(record);
  const nearest = new Map();

  try {
    const { searchScores } = await import("./topic-embeddings.js");

    for (const guide of lonely) {
      const text = record(guide).title;
      nearest.set(guide.slug, await searchScores(text, candidates, signal));
    }
  } catch (error) {
    signal.throwIfAborted();

    // The model answered before, so this error is not a failure to load.
    if (nearest.size) throw error;

    return { state: "unavailable", links: [] };
  }

  const subjects = new Map(
    guides.map((guide) => [guide.slug, guide.tags.map(({ slug }) => slug)]),
  );
  const pairs = new Map();

  for (const [slug, scores] of nearest) {
    for (const [other, score] of scores) {
      if (other === slug) continue;
      if (score < CROSS_SUBJECT_FLOOR && !shareSubject(subjects, slug, other))
        continue;

      const key = pairKey(slug, other);

      if (removed.has(key) || pairs.has(key)) continue;

      const [a, b] = slug < other ? [slug, other] : [other, slug];
      pairs.set(key, { a, b, score, origin: "automatic" });
    }
  }

  // The best pairs take places first. Then no unconnected guide gets more than
  // `limit` links, also when other unconnected guides choose it.
  const links = [];
  const counts = new Map();
  const ranked = [...pairs.values()].sort(
    (x, y) => y.score - x.score || order(x.a, y.a) || order(x.b, y.b),
  );

  for (const link of ranked) {
    const ends = [link.a, link.b].filter((slug) => nearest.has(slug));

    if (ends.some((slug) => (counts.get(slug) ?? 0) >= limit)) continue;

    for (const slug of ends) counts.set(slug, (counts.get(slug) ?? 0) + 1);
    links.push(link);
  }

  return { state: "ready", links };
}

function shareSubject(subjects, a, b) {
  const others = subjects.get(b);

  return subjects.get(a).some((slug) => others.includes(slug));
}

// The catalogue search embeds a guide's title with its summary. One text per
// guide gives each pair one score, whichever guide asks.
function record(guide) {
  const title = guide.summary ? `${guide.title} ${guide.summary}` : guide.title;
  let entry = records.get(guide);

  if (entry?.title !== title) {
    entry = { slug: guide.slug, title };
    records.set(guide, entry);
  }

  return entry;
}

function order(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
