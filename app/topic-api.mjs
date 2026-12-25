import { topicModel } from "./src/features/topic-model.js";

const maxBytes = 8192;
const matches = `
  SELECT kinds.kind, hit.slug, hit.score
  FROM (VALUES ('guides'), ('subjects')) AS kinds(kind)
  CROSS JOIN LATERAL (
    SELECT slug, greatest(
      1 - (plain <=> $3::vector),
      1 - (full_embedding <=> $3::vector)
    ) AS score
    FROM topic_vectors
    WHERE catalogue = $1 AND model = $2 AND kind = kinds.kind
    ORDER BY score DESC, slug
    LIMIT 8
  ) AS hit
  ORDER BY kinds.kind, hit.score DESC, hit.slug`;

function validQuery(body) {
  if (body?.model !== topicModel || Object.keys(body).length !== 2)
    return false;

  const { vector } = body;
  return (
    Array.isArray(vector) &&
    vector.length === 256 &&
    vector.every(Number.isFinite) &&
    Math.abs(Math.hypot(...vector) - 1) < 1e-5
  );
}

export async function lookupTopics(req, res, pool, catalogue) {
  res.setHeader("Cache-Control", "no-store");

  function reject(status) {
    req.resume();
    res.writeHead(status).end();
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return reject(405);
  }
  if (!/^application\/json\s*(?:;|$)/i.test(req.headers["content-type"])) {
    return reject(415);
  }
  if (Number(req.headers["content-length"]) > maxBytes) return reject(413);

  let body;
  try {
    let bytes = 0;
    let json = "";
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length;
      if (bytes > maxBytes) return reject(413);
      json += chunk.toString("utf8");
    }
    body = JSON.parse(json);
  } catch {
    return reject(400);
  }
  if (!validQuery(body)) return reject(400);

  let result;
  try {
    result = await pool.query(matches, [
      catalogue,
      topicModel,
      JSON.stringify(body.vector),
    ]);
  } catch {
    return reject(503);
  }
  if (!result.rows.length) return reject(503);

  const topics = { guides: [], subjects: [] };
  for (const { kind, slug, score } of result.rows) {
    if (!Number.isFinite(score)) return reject(503);
    topics[kind].push([slug, score]);
  }
  res
    .writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify(topics));
}
