import { StaticModel, similarity } from "mini-semantic-search";
import modelUrl from "mini-semantic-search/models/potion-base-8M.bin?url";
import { topicModel } from "./topic-model.js";

let model;
const vectors = new WeakMap();

async function fetchModel(signal) {
  const response = await fetch(modelUrl, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    mode: "same-origin",
    cache: "force-cache",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });

  if (!response.ok) throw new Error(`Topic model: HTTP ${response.status}`);

  const bytes = new Uint8Array(await response.arrayBuffer());

  signal.throwIfAborted();

  return StaticModel.fromBytes(bytes);
}

async function embedQuery(text, signal) {
  signal.throwIfAborted();

  model ??= await fetchModel(signal);

  signal.throwIfAborted();

  return model.embed(text);
}

// Typed searches can include private shelves and restricted subsets. Only Check
// can use the optional catalogue-wide nearest-neighbour service.
export async function searchScores(text, candidates, signal) {
  const query = await embedQuery(text, signal);

  return score(query, candidates, signal);
}

export async function semanticScores(
  text,
  guides,
  subjects,
  signal,
  { localOnly },
) {
  const query = await embedQuery(text, signal);

  if (!localOnly && import.meta.env.BLUEPRINT_VECTOR_LOOKUP) {
    const response = await fetch("/api/topic-matches", {
      method: "POST",
      credentials: "omit",
      mode: "same-origin",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: topicModel, vector: Array.from(query) }),
    });

    if (!response.ok) throw new Error(`Topic lookup: HTTP ${response.status}`);

    const scores = await response.json();

    return {
      guides: new Map(scores.guides),
      subjects: new Map(scores.subjects),
    };
  }

  return {
    guides: await score(query, guides, signal),
    subjects: await score(query, subjects, signal),
  };
}

async function score(query, records, signal) {
  const scores = new Map();
  let deadline = performance.now() + 8;

  for (const record of records) {
    if (performance.now() >= deadline) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      signal.throwIfAborted();
      deadline = performance.now() + 8;
    }

    if (record.kind === "person") continue;

    const item = record.item ?? record;
    const label = record.title ?? item.name;
    let pair = vectors.get(item);

    if (pair?.label !== label) {
      pair = {
        label,
        plain: model.embed(label),
        full: item.summary && model.embed(`${label} ${item.summary}`),
      };
      vectors.set(item, pair);
    }

    const plain = similarity(query, pair.plain);
    const best = pair.full
      ? Math.max(plain, similarity(query, pair.full))
      : plain;
    scores.set(record.key ?? item.slug, best);
  }

  signal.throwIfAborted();

  return scores;
}
