import { esc } from "../../shared.js";
import {
  literal,
  matchesPhrase,
  nearWord,
  normalizeTopic,
  words,
} from "./topic-fuzzy.js";

const tokens = /[\p{L}\p{N}\p{M}+#]+/gu;

export function searchFields(fields) {
  const index = [];

  for (const [reason, values] of Object.entries(fields)) {
    for (const value of values) {
      if (!value) continue;

      const text = normalizeTopic(value);

      if (text) index.push({ reason, value, text, words: text.split(" ") });
    }
  }

  return index;
}

export function highlight(text, query) {
  const terms = normalizeTopic(query).split(" ");

  if (!terms[0]) return esc(text);

  let html = "";
  let start = 0;

  for (const match of text.matchAll(tokens)) {
    const word = normalizeTopic(match[0]);

    if (!terms.some((term) => literal(word, term) || nearWord(word, term)))
      continue;

    html +=
      esc(text.slice(start, match.index)) + `<mark>${esc(match[0])}</mark>`;
    start = match.index + match[0].length;
  }

  return html + esc(text.slice(start));
}

function excerpt(text, terms) {
  if (text.length <= 150) return text;

  let at = 0;

  for (const match of text.matchAll(tokens)) {
    const word = normalizeTopic(match[0]);

    if (terms.some((term) => literal(word, term) || nearWord(word, term))) {
      at = match.index;
      break;
    }
  }

  const start = at > 60 ? text.lastIndexOf(" ", at - 45) + 1 : 0;
  const end = text.indexOf(" ", start + 125);

  return (
    (start ? "…" : "") +
    (end < 0 ? text.slice(start) : text.slice(start, end) + "…")
  );
}

function evidence(fields, phrase, terms) {
  const title = fields[0];

  if (title?.text === phrase) return { score: 100, reason: "title" };
  if (title?.words[0] === phrase) return { score: 95, reason: "title" };

  let score = 90;
  let matched;
  let typo = false;

  for (const term of terms) {
    let field = fields.find((field) =>
      field.words.some((word) => literal(word, term)),
    );

    if (!field && !typo && term.length >= 5) {
      field = fields.find((field) =>
        field.words.some((word) => nearWord(word, term)),
      );
      typo = true;
    }

    if (!field) return;

    const weight =
      field === title
        ? 90
        : field.reason === "credit" || field.reason === "subject"
          ? 65
          : 50;

    if (weight <= score) {
      matched = field;
      score = weight;
    }
  }

  if (score === 90 && !title.text.startsWith(phrase)) score = 80;

  if (typo) {
    const wholeName =
      title.words.length === terms.length && matchesPhrase(title.text, phrase);
    score = wholeName ? 48 : score - 45;
  }

  return { score, reason: typo ? "spelling" : matched.reason, matched };
}

export function rank(candidates, query) {
  const phrase = normalizeTopic(query);

  if (!query.trim()) return candidates;
  if (!phrase) return [];

  const terms = phrase.split(" ");
  const hits = [];

  for (const candidate of candidates) {
    const match = evidence(candidate.fields, phrase, terms);

    if (!match) continue;

    const { score, reason, matched } = match;
    let detail = candidate.detail;

    if (
      matched &&
      matched.reason !== "title" &&
      !candidate.meta.includes(matched.value)
    ) {
      detail = excerpt(matched.value, terms);
    }

    hits.push({ ...candidate, score, reason, detail });
  }

  return hits.sort((a, b) => b.score - a.score);
}

export function closestSubject(scores) {
  let best = 0;
  let runnerUp = 0;
  let subject;

  for (const [key, score] of scores) {
    if (score > best) {
      runnerUp = best;
      best = score;
      subject = key;
    } else if (score > runnerUp) runnerUp = score;
  }

  // A weak lead over several equally plausible topics is not a recommendation.
  if (best >= 0.42 || (best >= 0.35 && best - runnerUp >= 0.07)) return subject;
}

export function withMeaning(hits, candidates, scores) {
  const seen = new Set(hits.map((hit) => hit.key));
  const subjects = new Map();
  const related = [];

  for (const { key, kind } of candidates) {
    if (kind === "subject") subjects.set(key, scores.get(key));
  }

  const closest = closestSubject(subjects);

  for (const candidate of candidates) {
    const score = scores.get(candidate.key);

    if (seen.has(candidate.key)) continue;
    if (candidate.key !== closest && !(score >= 0.46)) continue;

    related.push({ ...candidate, score, reason: "meaning" });
  }

  if (!related.length) return hits;

  related.sort((a, b) => b.score - a.score);

  return hits.concat(related.slice(0, 4));
}

export function relatedWorks(works, { primary, more, origin, titlesOnly }) {
  const fuzzy = [...primary].filter((word) => word.length >= 5);
  const matches = [];

  for (const work of works) {
    if (work === origin) continue;

    const terms = workTerms(work, titlesOnly);
    let score = 0;

    for (const term of terms) {
      if (primary.has(term)) score += 5;
      else if (fuzzy.some((word) => nearWord(term, word))) score += 3;
      else if (more.has(term)) score++;
    }

    if (titlesOnly && score < 2) continue;
    if (
      origin &&
      origin.tags.some((t) => work.tags.some((tag) => tag.slug === t.slug))
    )
      score += 2;
    if (score) matches.push({ work, score });
  }

  matches.sort((a, b) => b.score - a.score);

  return matches;
}

const termsByWork = new WeakMap();

function workTerms(work, titlesOnly) {
  let terms = termsByWork.get(work);

  if (!terms) {
    terms = { title: words(work.title) };
    termsByWork.set(work, terms);
  }

  if (titlesOnly) return terms.title;

  terms.all ??= words(
    [work.title, ...work.tags.map((tag) => tag.name)].join(" "),
  );

  return terms.all;
}
