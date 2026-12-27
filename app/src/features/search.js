import { navigate } from "astro:transitions/client";
import { href } from "../../shared.js";
import { watchMedia } from "../../previews.js";
import { get } from "../data/api.js";
import { suggestionList } from "../components/suggestions.js";
import { highlight, rank, searchFields, withMeaning } from "./search-index.js";

export { rank } from "./search-index.js";

export function guideLink({
  slug,
  variant,
  path,
  node,
  view,
  focus,
  route,
  local,
  edition,
  subject,
  by,
}) {
  if (edition) return href("community", "", { edition });

  return href("guide", slug, {
    variant,
    path,
    node,
    view,
    focus,
    route,
    local,
    subject,
    by,
  });
}

export function subjectLink(subject) {
  return href("explore", "", { subject: subject.slug });
}

export function search(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const q = form.get("q").trim();
  const [type, knowledge_type] = String(form.get("scope") || "").split(":");
  event.currentTarget.closest("dialog")?.close();
  navigate(href("explore", "", { q, type, knowledge_type }));
}

function count(n, noun) {
  return n == null ? "" : `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function details(kind, item, subjects) {
  const {
    slug,
    author,
    curator,
    duration_minutes: minutes,
    claim_count: claims,
  } = item;
  const duration = minutes ? `${minutes} min` : "";

  switch (kind) {
    case "guide":
      return {
        url: guideLink(item),
        facts: [
          author && `@${author}`,
          item.variant && !item.local && "Alternate",
          subjects[0],
          duration,
        ],
      };
    case "path":
      return {
        url: href("map", slug, {
          node: item.node,
          view: item.view,
          focus: item.focus,
          route: item.route,
          variant: item.variant,
          planet: item.planet,
          island: item.island,
        }),
        facts: [
          (curator || author) && `@${curator || author}`,
          count(item.guides_total, "guide"),
          duration,
        ],
        steps: item.featured_sub_objective?.map((step) => step.title),
      };
    case "subject":
      return {
        title: item.name,
        url: subjectLink(item),
        facts: [
          count(item.guides_total, "guide"),
          count(item.objectives_total, "path"),
        ],
        steps: [...(item.guides || []), ...(item.paths || [])].map(
          (work) => work.title,
        ),
      };
    case "person":
      return {
        title: item.display_name || item.username,
        url: href("teacher", item.username),
        portrait: item.username,
        facts: [
          `@${item.username}`,
          count(item.guides?.length, "guide"),
          count(item.paths?.length, "path"),
        ],
        steps: [...(item.guides || []), ...(item.paths || [])].map(
          (work) => work.title,
        ),
      };
    case "request":
      return {
        url: href("requests", "", { request: item.id }),
        facts: [
          subjects[0],
          claims === 0 ? "Unclaimed" : count(claims, "claim"),
        ],
        steps: [
          item.guide_title,
          item.objective_title,
          ...(item.objectives || []).map((work) => work.title),
        ].filter(Boolean),
      };
  }
}

export function candidate(kind, item, overrides = {}) {
  const tags = overrides.tags ?? item.tags ?? item.subjects ?? [];
  const subjects = tags.map((tag) => tag.name);
  const info = details(kind, item, subjects);
  const { steps = [], portrait, url } = info;
  const title = overrides.title ?? info.title ?? item.title;
  const summary = item.summary?.replace(/\s+/g, " ").trim();
  const passage =
    (kind === "path" || kind === "person") && steps.length
      ? steps.slice(0, 2).join(kind === "path" ? " → " : " · ")
      : summary;
  const detail =
    passage?.length > 145
      ? `${passage.slice(0, 142).replace(/\s+\S*$/, "")}…`
      : passage || "";
  const fields = searchFields({
    title: [title],
    credit: [item.author, item.curator, item.username],
    subject: subjects,
    step: steps,
    excerpt: [summary],
    // The slug of an edition is an id. A short search would match its digits.
    label: [
      !item.edition && item.slug,
      item.knowledge_type,
      ...(overrides.extra || []),
    ],
  });

  return {
    key: `${kind}:${url}`,
    kind,
    item,
    title,
    url,
    portrait,
    fields,
    meta: info.facts.filter(Boolean).join(" · "),
    detail,
    ...overrides,
  };
}

export function catalogueCandidates({
  guides = [],
  objectives = [],
  subjects = [],
  requests = [],
}) {
  const people = new Map();
  const entries = [];

  function credit(name, shelf, item) {
    if (!name) return;
    if (!people.has(name))
      people.set(name, { username: name, guides: [], paths: [] });

    people.get(name)[shelf].push(item);
  }

  const bySubject = new Map();

  for (const subject of subjects) {
    bySubject.set(subject.slug, { ...subject, guides: [] });
  }
  for (const guide of guides) {
    entries.push(candidate("guide", guide));
    credit(guide.author, "guides", guide);

    for (const tag of guide.tags) bySubject.get(tag.slug)?.guides.push(guide);
  }
  for (const path of objectives) {
    entries.push(candidate("path", path));
    credit(path.curator, "paths", path);
  }
  for (const subject of bySubject.values())
    entries.push(candidate("subject", subject));
  for (const person of people.values())
    entries.push(candidate("person", person));
  for (const request of requests) {
    if (request.status === "open") entries.push(candidate("request", request));
  }

  return entries;
}

function distinguishSubjects(candidates) {
  const names = new Set();
  const duplicates = new Set();

  for (const { kind, title } of candidates) {
    if (kind !== "subject") continue;
    if (names.has(title)) duplicates.add(title);

    names.add(title);
  }

  if (!duplicates.size) return candidates;

  return candidates.map((hit) => {
    if (
      hit.kind !== "subject" ||
      !duplicates.has(hit.title) ||
      hit.meta.includes(hit.item.slug)
    )
      return hit;

    return {
      ...hit,
      meta: [hit.item.slug, hit.meta].filter(Boolean).join(" · "),
    };
  });
}

function watchPeople(list, input, signal) {
  const names = new Map();

  function showNames() {
    for (const label of list.querySelectorAll("[data-person-name]")) {
      const name = names.get(label.dataset.personName);

      if (name) label.innerHTML = highlight(name, input.value);
    }
  }

  const observe = watchMedia({
    root: list,
    signal,
    async get(path) {
      const data = await get(path, signal);
      const profile = data.profile;

      if (profile?.display_name && !signal.aborted) {
        names.set(profile.username, profile.display_name);
        showNames();
      }

      return data;
    },
  });

  return () => {
    showNames();
    observe();
  };
}

export function bindSearch({
  input,
  signal: parent,
  source,
  onResults,
  onInput,
  limit,
  semantic = true,
  ...options
}) {
  const lifetime = new AbortController();
  const signal = AbortSignal.any([parent, lifetime.signal]);
  const control = suggestionList({ ...options, input, signal, highlight });
  const maximum = limit ?? (options.inline ? Infinity : 8);
  let portraits;
  let pending;
  let timer;

  function cancel() {
    clearTimeout(timer);
    pending?.abort();
  }

  function render(hits, q) {
    onResults?.(hits, q);

    if (signal.aborted) return;

    const rows = hits.length > maximum ? hits.slice(0, maximum) : hits;
    control.render(rows, q);

    if (rows.some((row) => row.portrait)) {
      portraits ??= watchPeople(control.list, input, signal);
      portraits();
    }
  }

  function refresh() {
    if (signal.aborted) return;

    cancel();
    const q = input.value.trim();
    const candidates = distinguishSubjects(source());
    const hits = rank(candidates, q);
    render(hits, q);

    if (!semantic || signal.aborted || !candidates.length) return;
    if (q.length < 4 || q.startsWith("@") || !/\p{L}{3}/u.test(q)) return;

    const current = new AbortController();
    pending = current;
    timer = setTimeout(async () => {
      let scores;

      try {
        const { searchScores } = await import("./topic-embeddings.js");
        scores = await searchScores(q, candidates, current.signal);
      } catch (error) {
        if (!current.signal.aborted)
          console.warn("Semantic search unavailable", error);
        return;
      }

      if (current.signal.aborted || input.value.trim() !== q) return;

      const refined = withMeaning(hits, candidates, scores);

      if (refined !== hits) render(refined, q);
    }, 180);
  }

  input.addEventListener(
    "input",
    () => {
      onInput?.(input.value.trim());
      refresh();
    },
    { signal },
  );
  signal.addEventListener("abort", cancel, { once: true });
  refresh();

  return { refresh, close: control.close, destroy: () => lifetime.abort() };
}
