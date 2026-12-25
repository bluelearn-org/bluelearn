import { matchesPhrase, normalizeTopic } from "./topic-fuzzy.js";
import { closestSubject } from "./search-index.js";

const guideLimit = 8;
const suggestionLimit = 3;

// Keep the threshold fixed even if fewer than eight guides match.
let minimumVote = 0;
for (let rank = 0; rank < guideLimit; rank++) minimumVote += 0.25 / (rank + 1);

function guideVotes(related, guides, scores) {
  let neighbours = related;

  if (scores) {
    const semantic = guides.filter(
      (guide) => scores.guides.get(guide.slug) >= 0.46,
    );
    const candidates = new Set([...related, ...semantic]);
    neighbours = [...candidates].sort(
      (a, b) =>
        (scores.guides.get(b.slug) ?? -1) - (scores.guides.get(a.slug) ?? -1),
    );
  }

  const votes = new Map();
  const limit = Math.min(guideLimit, neighbours.length);

  for (let rank = 0; rank < limit; rank++) {
    const guide = neighbours[rank];
    const seen = new Set();

    for (const { slug } of guide.tags) {
      if (seen.has(slug)) continue;

      seen.add(slug);
      const vote = votes.get(slug) ?? { guides: 0, score: 0 };
      vote.guides++;
      vote.score += 1 / (rank + 1);
      votes.set(slug, vote);
    }
  }

  return votes;
}

export function suggestions(
  subjects,
  guides,
  related,
  text,
  ambiguous,
  scores,
) {
  const votes = guideVotes(related, guides, scores);
  const closest = scores && closestSubject(scores.subjects);
  const normalized = normalizeTopic(text);
  const single =
    related.length === 1 &&
    related[0].tags.length === 1 &&
    normalized.length >= 5 &&
    matchesPhrase(normalizeTopic(related[0].title), normalized)
      ? related[0].tags[0].slug
      : null;
  const matches = [];

  for (const { slug, name } of subjects) {
    const term = normalizeTopic(name);
    const named = !ambiguous.has(term) && matchesPhrase(normalized, term);
    const semantic = closest === slug && !ambiguous.has(term);
    const vote = votes.get(slug);

    const supported = vote?.guides >= 2 && vote.score >= minimumVote;

    if (!named && !semantic && !supported && slug !== single) continue;

    matches.push({
      tag: { slug, name },
      named,
      semantic,
      score: vote?.score ?? 0,
    });
  }

  matches.sort(
    (a, b) =>
      Number(b.named) - Number(a.named) ||
      Number(b.semantic) - Number(a.semantic) ||
      b.score - a.score,
  );
  const top = matches.slice(0, suggestionLimit);
  let reason = "No clear matches. Subjects are optional.";

  if (top.some((match) => match.semantic && !match.named))
    reason = "Suggested from the meaning of your text.";
  else if (top.some((match) => !match.named))
    reason = "Suggested from your wording and related guides.";
  else if (top.length) reason = "Suggested from your wording.";

  return { tags: top.map(({ tag }) => tag), reason };
}
