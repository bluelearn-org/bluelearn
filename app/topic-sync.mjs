import { StaticModel } from "mini-semantic-search";
import { topicModel } from "./src/features/topic-model.js";

let model;

export async function syncTopics(pool, catalogue, origin) {
  // A missing page must never look like a deletion.
  const [guides, subjects] = await Promise.all([
    fetchTopics(origin, "guides", "title"),
    fetchTopics(origin, "subjects", "name"),
  ]);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(`
      CREATE EXTENSION IF NOT EXISTS vector;
      CREATE TABLE IF NOT EXISTS topic_vectors (
        catalogue text, model text, kind text, slug text,
        label text NOT NULL, summary text,
        plain vector(256) NOT NULL, full_embedding vector(256),
        PRIMARY KEY (catalogue, model, kind, slug)
      )`);

    let updated = 0;
    let removed = 0;

    for (const [kind, topics] of Object.entries({ guides, subjects })) {
      const scope = [catalogue, topicModel, kind];
      const { rows } = await client.query(
        `SELECT slug, label, summary FROM topic_vectors
         WHERE catalogue = $1 AND model = $2 AND kind = $3`,
        scope,
      );
      const stale = [];

      for (const { slug, label, summary } of rows) {
        const topic = topics.get(slug);

        if (!topic) stale.push(slug);
        else if (topic.label === label && topic.summary === summary)
          topics.delete(slug);
      }

      if (stale.length) {
        const result = await client.query(
          `DELETE FROM topic_vectors
           WHERE catalogue = $1 AND model = $2 AND kind = $3 AND slug = ANY($4::text[])`,
          [...scope, stale],
        );
        removed += result.rowCount;
      }

      if (!topics.size) continue;

      model ??= await StaticModel.load();
      const changes = [];

      for (const { slug, label, summary } of topics.values()) {
        changes.push({
          slug,
          label,
          summary,
          plain: `[${model.embed(label)}]`,
          full_embedding: summary
            ? `[${model.embed(`${label} ${summary}`)}]`
            : null,
        });
      }

      const result = await client.query(
        `INSERT INTO topic_vectors (catalogue, model, kind, slug, label, summary, plain, full_embedding)
         SELECT $1, $2, $3, slug, label, summary, plain, full_embedding
         FROM jsonb_populate_recordset(NULL::topic_vectors, $4)
         ON CONFLICT (catalogue, model, kind, slug) DO UPDATE SET
           label = excluded.label, summary = excluded.summary,
           plain = excluded.plain, full_embedding = excluded.full_embedding`,
        [...scope, JSON.stringify(changes)],
      );
      updated += result.rowCount;
    }

    await client.query("COMMIT");
    return { updated, removed };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function fetchTopics(origin, kind, field) {
  const topics = new Map();
  const sort = kind === "guides" ? "&sort=newest" : "";
  let total;

  for (let page = 1; ; page++) {
    const response = await fetch(
      `${origin}/${kind}?page=${page}&limit=100${sort}`,
      {
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      },
    );

    if (!response.ok)
      throw new Error(`${kind} page ${page}: HTTP ${response.status}`);

    const data = await response.json();
    const items = data[kind];
    total ??= data.total;

    if (
      !Number.isSafeInteger(total) ||
      total < 0 ||
      data.total !== total ||
      !Array.isArray(items) ||
      items.length > 100 ||
      topics.size + items.length > total ||
      (!items.length && topics.size < total)
    )
      throw new Error(`Incomplete or inconsistent ${kind} page ${page}`);

    for (const item of items) {
      const { slug, [field]: label, summary = null } = item;

      if (
        typeof slug !== "string" ||
        !slug.trim() ||
        typeof label !== "string" ||
        !label.trim() ||
        (summary !== null && typeof summary !== "string") ||
        (kind === "guides" && item.status !== "published") ||
        ("visibility" in item && item.visibility !== "public") ||
        ("is_public" in item && item.is_public !== true)
      )
        throw new Error(`Invalid public ${kind} record on page ${page}`);

      if (topics.has(slug))
        throw new Error(`Duplicate ${kind} slug on page ${page}`);

      topics.set(slug, { slug, label, summary });
    }

    if (topics.size === total) return topics;
  }
}
