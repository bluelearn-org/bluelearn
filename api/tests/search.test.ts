import { describe, expect, it } from "vitest";
import {
  guideListItemSchema,
  objectiveListItemSchema,
  searchResponseSchema,
  type SearchCollectionResult,
} from "@bluelearn/schemas";
import app from "../src/index";
import { admin, auth, clientIp, env, makeUser } from "./helpers";
import {
  createGuide,
  createGuideBase,
  createGuideRevision,
  createPublishedGuide,
} from "./factories/guides";
import {
  createObjective,
  createObjectiveRevision,
  createPublishedObjective,
} from "./factories/objectives";
import { createSubject, tagGuideRevision } from "./factories/subjects";
import { expectToMatchSpec } from "./openapi";

function searchRequest(params: Record<string, string>, token?: string) {
  const ip = clientIp();
  return app.request(
    `/search?${new URLSearchParams(params)}`,
    token ? auth(token, ip) : { headers: { "CF-Connecting-IP": ip } },
    env
  );
}

async function search(params: Record<string, string>, token?: string) {
  const res = await searchRequest(params, token);
  expect(res.status).toBe(200);
  return searchResponseSchema.parse(await res.json()).results;
}

function slugs(result: SearchCollectionResult) {
  return result.hits.map(({ document }) => document.slug);
}

function searchTerm() {
  return `search${crypto.randomUUID().replaceAll("-", "")}`;
}

describe("GET /search", () => {
  it("returns published cards without exposing private guides, objectives, or draft revisions", async () => {
    const q = searchTerm();
    const privateTerm = searchTerm();
    const author = await makeUser();
    const guide = await createPublishedGuide({
      title: `Published guide ${q}`,
      authorId: author.userId,
    });
    const { objective, revision } = await createPublishedObjective(
      author.userId,
      guide,
      { title: `Published objective ${q}` }
    );
    const draftBase = await createGuideBase({ slug: null, status: "draft" });
    const draftGuide = await createGuide(draftBase.id, {
      status: "draft",
      author_id: author.userId,
    });
    const draftObjective = await createObjective(author.userId, {
      status: "draft",
    });
    await Promise.all([
      createGuideRevision(draftGuide.id, {
        title: `Private guide ${q}`,
        status: "draft",
        author_id: author.userId,
      }),
      createObjectiveRevision(draftObjective.id, {
        title: `Private objective ${q}`,
        status: "draft",
        author_id: author.userId,
      }),
      createGuideRevision(guide.guide.id, {
        title: `Unpublished guide revision ${privateTerm}`,
        status: "draft",
        author_id: author.userId,
      }),
      createObjectiveRevision(objective.id, {
        title: `Unpublished objective revision ${privateTerm}`,
        status: "draft",
        author_id: author.userId,
      }),
    ]);

    const results = await search({ q });
    expect(Object.keys(results).sort()).toEqual(["guides", "objectives"]);
    expect(results.guides.found).toBe(1);
    expect(results.objectives.found).toBe(1);
    expect(slugs(results.guides)).toEqual([guide.base.slug]);
    expect(slugs(results.objectives)).toEqual([objective.slug]);
    expect(
      guideListItemSchema.parse(results.guides.hits[0].document)
    ).toMatchObject({
      title: guide.revision.title,
      status: "published",
    });
    expect(
      objectiveListItemSchema.parse(results.objectives.hits[0].document)
    ).toMatchObject({
      title: revision.title,
      guides_total: 1,
    });

    const objectiveOnly = await search({
      q,
      collections: "objectives",
      page: "1",
      per_page: "10",
    });
    expect(Object.keys(objectiveOnly)).toEqual(["objectives"]);
    expect(slugs(objectiveOnly.objectives)).toEqual([objective.slug]);
    for (const token of [undefined, author.token]) {
      const privateResults = await search({ q: privateTerm }, token);
      expect(privateResults.guides).toMatchObject({ found: 0, hits: [] });
      expect(privateResults.objectives).toMatchObject({ found: 0, hits: [] });
    }
  });

  it("ranks an exact title first and pages through tag and summary matches", async () => {
    const q = searchTerm();
    const [titleMatch, tagMatch, summaryMatch, subject] = await Promise.all([
      createPublishedGuide({ title: q }),
      createPublishedGuide({ title: "Middle" }),
      createPublishedGuide({ title: "Alpha", summary: q }),
      createSubject({ name: q }),
    ]);
    await tagGuideRevision(tagMatch.revision.id, subject.id);
    const params = { q, collections: "guides", per_page: "2" };
    const { guides: first } = await search({ ...params, page: "1" });
    const { guides: second } = await search({ ...params, page: "2" });
    const { guides: pastEnd } = await search({ ...params, page: "3" });

    expect(first).toMatchObject({ found: 3, page: 1 });
    expect(slugs(first)).toEqual([titleMatch.base.slug, tagMatch.base.slug]);
    expect(second).toMatchObject({ found: 3, page: 2 });
    expect(slugs(second)).toEqual([summaryMatch.base.slug]);
    expect(pastEnd).toMatchObject({ found: 3, page: 3, hits: [] });
  });

  it.each([
    ["calclus", "Calculus"],
    ["lines", "Number Line"],
    ["line", "Parallel Lines"],
    ["calc", "Calculus"],
    ["vector spaces", "Introduction to Vector Spaces"],
    ["vector spa", "Introduction to Vector Spaces"],
  ])("finds a guide for %s", async (q, title) => {
    const guide = await createPublishedGuide({ title });
    const { guides } = await search({
      q,
      collections: "guides",
      per_page: "50",
    });

    expect(slugs(guides)).toContain(guide.base.slug);
  });

  it("uses fuzzy matches only when word search finds nothing", async () => {
    const topic = searchTerm();
    const similar = await createPublishedGuide({ title: `${topic} Calclus` });
    const q = `${topic} calculus`;
    const params = { q, collections: "guides" };
    const { guides: fallback } = await search(params);
    expect(slugs(fallback)).toContain(similar.base.slug);

    const match = await createPublishedGuide({
      title: "Continuous Maps",
      summary: q,
    });
    const { guides } = await search(params);
    expect(guides.found).toBe(1);
    expect(slugs(guides)).toEqual([match.base.slug]);
  });

  it("returns no hits for a nonsense query", async () => {
    const { guides, objectives } = await search({ q: "zzzzqqq" });

    expect(guides).toMatchObject({ found: 0, hits: [] });
    expect(objectives).toMatchObject({ found: 0, hits: [] });
  });

  it("applies the browse knowledge type filter to hits and their total", async () => {
    const q = searchTerm();
    const [theoretical, practical] = await Promise.all([
      createPublishedGuide({ title: `Theory ${q}` }),
      createPublishedGuide({ title: `Practice ${q}` }),
    ]);
    await admin
      .from("guide_bases")
      .update({ knowledge_type: "practical" })
      .eq("id", practical.base.id)
      .throwOnError();

    const { guides } = await search({ q, collections: "guides" });
    expect(guides.found).toBe(2);
    expect(slugs(guides)).toEqual(
      expect.arrayContaining([theoretical.base.slug, practical.base.slug])
    );

    for (const [kind, guide] of [
      ["theoretical", theoretical],
      ["practical", practical],
    ] as const) {
      const results = await search({
        q,
        collections: "guides",
        page: "1",
        per_page: "10",
        filter_by: `knowledge_type:=${kind}`,
      });
      expect(Object.keys(results)).toEqual(["guides"]);
      expect(results.guides.found).toBe(1);
      expect(results.guides.hits).toMatchObject([
        { document: { slug: guide.base.slug, knowledge_type: kind } },
      ]);
    }
  });

  it.each([
    ["blank query", { q: " " }],
    ["page zero", { page: "0" }],
    ["oversized page", { per_page: "51" }],
    ["unknown collection", { collections: "guides,profiles" }],
    ["no collection", { collections: "" }],
    ["sort parameter", { sort_by: "title:asc" }],
    ["facet parameter", { collections: "guides", facet_by: "knowledge_type" }],
    [
      "status filter",
      { collections: "guides", filter_by: "status:=published" },
    ],
    ["tag filter", { collections: "guides", filter_by: "tags.name:=React" }],
    [
      "unknown knowledge type",
      { collections: "guides", filter_by: "knowledge_type:=unknown" },
    ],
    [
      "unsupported filter operator",
      { collections: "guides", filter_by: "knowledge_type:practical" },
    ],
    [
      "guide-only filter on a mixed request",
      { filter_by: "knowledge_type:=practical" },
    ],
  ])("rejects %s with a JSON 400", async (_name, params) => {
    const res = await searchRequest({ q: "search", ...params });
    expect(res.status).toBe(400);
    await expectToMatchSpec(res, "GET", "/search");
    expect(await res.json()).toEqual({ error: expect.stringMatching(/\S/) });
  });
});
