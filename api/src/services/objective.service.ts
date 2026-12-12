import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CreateObjectiveInput,
  FeaturedNode,
  ObjectiveListItem,
  Pagination,
} from "@bluelearn/schemas";
import type { Database } from "../database.types";
import { ServiceError } from "../lib/service-error";
import { readingMinutes } from "../lib/reading";
import {
  getRevisionSnapshot,
  loadRevisionTags,
  replaceRevisionTags,
  requireCurator,
  requireSubjectHandles,
  resolveNewSubjects,
} from "./objective-revision.service";
import { selectInBatches } from "../lib/batch";
import { loadUsernames } from "./identity.service";

type DB = SupabaseClient<Database>;

// The row shape buildObjectiveListItems needs.
type ObjectiveCardRow = {
  id: string;
  slug: string | null;
  created_by: string | null;
  created_at: string;
  current_revision_id: string | null;
  current: { title: string | null; summary: string | null } | null;
};

// This embed walks objectives -> current revision through the live pointer FK.
const CURRENT_META = `
  current:objective_revisions!objectives_current_revision_id_fkey(
    title,
    summary
  )
`;

export const PUBLISHED_OBJECTIVE_SELECT =
  `id, slug, created_by, created_at, current_revision_id, ${CURRENT_META}` as const;

// Resolve a objective slug to its id + live revision, or 404. RLS hides drafts, so an
// unseen objective reads as missing. A published objective always carries a slug and a
// current_revision_id, so this only resolves live objectives.
async function resolveObjective(supabase: DB, rawSlug: string) {
  const { data, error } = await supabase
    .from("objectives")
    .select("id, current_revision_id")
    .eq("slug", rawSlug.toLowerCase())
    .maybeSingle();

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load objective", 500);
  }
  if (!data) throw new ServiceError("Objective not found", 404);
  return data;
}

type ObjectiveCardData = Pick<
  ObjectiveListItem,
  "guides_total" | "duration_minutes" | "featured_sub_objective"
>;
type CardNode = {
  id: string;
  slug: string | null;
  title: string | null;
  is_featured: boolean;
};
type NodeOrder = {
  target_node_id: string;
  node_id: string;
  position: number;
};

function buildFeaturedSubObjective(
  nodes: CardNode[],
  orders: NodeOrder[]
): FeaturedNode[] {
  const featured = nodes.find((n) => n.is_featured);
  if (!featured) return [];

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const prereqs = orders
    .filter(
      (o) => o.target_node_id === featured.id && o.node_id !== featured.id
    )
    .sort((a, b) => a.position - b.position)
    .map((o) => byId.get(o.node_id));

  return [...prereqs, featured].map((node, i) => ({
    position: i + 1,
    slug: node?.slug ?? null,
    title: node?.title ?? null,
  }));
}

async function loadGuideBaseMeta(supabase: DB, baseIds: string[]) {
  const map = new Map<string, { slug: string | null; title: string | null }>();
  if (baseIds.length === 0) return map;

  const { data, error } = await selectInBatches(baseIds, (batch) =>
    supabase
      .from("guide_bases")
      .select(
        `id, slug,
         canonical:guides!guide_bases_canonical_guide_id_fkey(
           current:guide_revisions!guides_current_revision_id_fkey(title)
         )`
      )
      .in("id", batch)
  );

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load objective guides", 500);
  }
  for (const b of data ?? [])
    map.set(b.id, {
      slug: b.slug,
      title: b.canonical?.current?.title ?? null,
    });
  return map;
}

async function loadGuideWordCounts(supabase: DB, guideIds: string[]) {
  const map = new Map<string, number>();
  if (guideIds.length === 0) return map;

  const { data, error } = await selectInBatches(guideIds, (batch) =>
    supabase
      .from("guides")
      .select(
        "id, current:guide_revisions!guides_current_revision_id_fkey(word_count)"
      )
      .in("id", batch)
  );

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load objective guides", 500);
  }
  for (const g of data ?? []) map.set(g.id, g.current?.word_count ?? 0);
  return map;
}

// Per-objective card figures (guide tally, reading duration, featured
// sub-objective).
async function loadObjectiveCards(supabase: DB, revisionIds: string[]) {
  const cards = new Map<string, ObjectiveCardData>();
  if (revisionIds.length === 0) return cards;

  const [nodesRes, ordersRes] = await Promise.all([
    selectInBatches(revisionIds, (batch) =>
      supabase
        .from("objective_revision_nodes")
        .select(
          "revision_id, id, guide_base_id, guide_id, title, is_featured, is_included"
        )
        .in("revision_id", batch)
    ),
    selectInBatches(revisionIds, (batch) =>
      supabase
        .from("objective_revision_node_orders")
        .select("revision_id, target_node_id, node_id, position")
        .in("revision_id", batch)
    ),
  ]);

  if (nodesRes.error) {
    console.error(nodesRes.error);
    throw new ServiceError("Failed to load objective nodes", 500);
  }
  if (ordersRes.error) {
    console.error(ordersRes.error);
    throw new ServiceError("Failed to load objective node orders", 500);
  }

  const nodeRows = nodesRes.data ?? [];
  const allBaseIds = [
    ...new Set(
      nodeRows
        .filter(
          (n): n is typeof n & { guide_base_id: string } =>
            n.guide_base_id !== null
        )
        .map((n) => n.guide_base_id)
    ),
  ];
  const guideIds = [
    ...new Set(
      nodeRows
        .filter(
          (n): n is typeof n & { guide_id: string } =>
            n.is_included && n.guide_id !== null
        )
        .map((n) => n.guide_id)
    ),
  ];

  const [baseMeta, wordsByGuide] = await Promise.all([
    loadGuideBaseMeta(supabase, allBaseIds),
    loadGuideWordCounts(supabase, guideIds),
  ]);

  for (const revisionId of revisionIds) {
    const revisionNodes = nodeRows.filter((n) => n.revision_id === revisionId);
    const nodes: CardNode[] = revisionNodes.map((n) => ({
      id: n.id,
      slug: n.guide_base_id
        ? (baseMeta.get(n.guide_base_id)?.slug ?? null)
        : null,
      title: n.guide_base_id
        ? (baseMeta.get(n.guide_base_id)?.title ?? null)
        : n.title,
      is_featured: n.is_featured,
    }));
    const orders = (ordersRes.data ?? []).filter(
      (o) => o.revision_id === revisionId
    );
    const words = revisionNodes
      .filter((n) => n.is_included)
      .reduce(
        (sum, n) =>
          sum + (n.guide_id ? (wordsByGuide.get(n.guide_id) ?? 0) : 0),
        0
      );

    cards.set(revisionId, {
      guides_total: revisionNodes.filter((n) => n.is_included).length,
      duration_minutes: readingMinutes(words),
      featured_sub_objective: buildFeaturedSubObjective(nodes, orders),
    });
  }

  return cards;
}

// Assemble card list items from objectives rows.
export async function buildObjectiveListItems(
  supabase: DB,
  rows: ObjectiveCardRow[]
): Promise<ObjectiveListItem[]> {
  const [cards, usernames] = await Promise.all([
    loadObjectiveCards(
      supabase,
      rows
        .map((r) => r.current_revision_id)
        .filter((id): id is string => id !== null)
    ),
    loadUsernames(
      supabase,
      rows.map((r) => r.created_by)
    ),
  ]);

  return rows.map((row) => {
    const card = row.current_revision_id
      ? cards.get(row.current_revision_id)
      : undefined;
    return {
      id: row.id,
      slug: row.slug,
      title: row.current?.title ?? null,
      summary: row.current?.summary ?? null,
      curator: row.created_by ? (usernames.get(row.created_by) ?? null) : null,
      created_at: row.created_at,
      guides_total: card?.guides_total ?? 0,
      duration_minutes: card?.duration_minutes ?? 0,
      featured_sub_objective: card?.featured_sub_objective ?? [],
    };
  });
}

// List published objectives as cards, newest first. RLS hides drafts from
// non-authors. Slug-less rows are excluded in the query rather than by the
// caller so total stays in step with the rows on the page.
export async function listPublishedObjectives(
  supabase: DB,
  { page, limit }: Pagination = { page: 1, limit: 20 }
): Promise<{ data: ObjectiveListItem[]; total: number }> {
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  const { data, count, error } = await supabase
    .from("objectives")
    .select(PUBLISHED_OBJECTIVE_SELECT, { count: "exact" })
    .eq("status", "published")
    .not("slug", "is", null)
    .order("created_at", { ascending: false })
    .range(from, to);

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load objectives", 500);
  }

  return {
    data: await buildObjectiveListItems(supabase, data ?? []),
    total: count ?? 0,
  };
}

// create_objective is SECURITY INVOKER, so RLS still applies. The draft starts
// empty until the first graph save places its nodes.
export async function createObjective(
  supabase: DB,
  userId: string,
  input: CreateObjectiveInput
) {
  requireSubjectHandles(input.newSubjects);

  const { data: revision_id, error } = await supabase.rpc("create_objective", {
    p_targets: [],
    p_title: input.title ?? undefined,
    p_summary: input.summary ?? undefined,
  });

  if (error) {
    // RLS restricts objective creation to curators; a denied insert surfaces as 42501.
    if (error.code === "42501")
      throw new ServiceError("Not permitted to create a objective", 403);
    console.error(error);
    throw new ServiceError("Failed to create objective", 500);
  }

  const proposedIds = await resolveNewSubjects(
    supabase,
    userId,
    revision_id,
    input.newSubjects
  );

  const tagIds = [...input.tags, ...proposedIds];
  if (tagIds.length > 0) {
    await replaceRevisionTags(supabase, revision_id, tagIds);
  }

  return { revision_id };
}

// Start a new draft revision on a live objective, seeded from its published
// title and summary. Nodes, curation and tags are not copied: the editor
// prefills from the live revision and its first save rebuilds them through
// updateObjectiveRevision.
export async function createObjectiveRevision(
  supabase: DB,
  authorId: string,
  rawSlug: string
) {
  await requireCurator(supabase, authorId);

  const objective = await resolveObjective(supabase, rawSlug);

  if (!objective.current_revision_id) {
    throw new ServiceError(
      "Objective has no published revision to revise",
      409
    );
  }

  const { data: source, error: sourceError } = await supabase
    .from("objective_revisions")
    .select("title, summary")
    .eq("id", objective.current_revision_id)
    .maybeSingle();

  if (sourceError) {
    console.error(sourceError);
    throw new ServiceError("Failed to load objective", 500);
  }

  const { data, error } = await supabase
    .from("objective_revisions")
    .insert({
      objective_id: objective.id,
      based_on_revision_id: objective.current_revision_id,
      title: source?.title ?? null,
      summary: source?.summary ?? null,
      author_id: authorId,
      status: "draft",
    })
    .select("id")
    .single();

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to create revision", 500);
  }

  return { revision_id: data.id };
}

// Resolve a objective by slug. Includes every node (included or skipped) and both the
// frozen projected edges and the live raw edges. Same { metadata, snapshot } shape
// the revision endpoint returns, keyed on the objective instead of a revision.
export async function getObjectiveBySlug(supabase: DB, rawSlug: string) {
  const slug = rawSlug.toLowerCase();

  const { data: row, error } = await supabase
    .from("objectives")
    .select(
      `id, slug, status, created_by, created_at, current_revision_id, ${CURRENT_META}`
    )
    .eq("slug", slug)
    .maybeSingle();

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load objective", 500);
  }
  if (!row || !row.current_revision_id)
    throw new ServiceError("Objective not found", 404);

  const [snapshot, usernames, subjects, cards] = await Promise.all([
    getRevisionSnapshot(supabase, row.current_revision_id),
    loadUsernames(supabase, [row.created_by]),
    loadRevisionTags(supabase, row.current_revision_id),
    loadObjectiveCards(supabase, [row.current_revision_id]),
  ]);
  const card = cards.get(row.current_revision_id);

  const { current, created_by, ...base } = row;
  const curator = created_by ? (usernames.get(created_by) ?? null) : null;
  const objective = {
    ...base,
    title: current?.title ?? null,
    summary: current?.summary ?? null,
    curator,
    curator_id: curator ? created_by : null,
    guides_total: card?.guides_total ?? 0,
    duration_minutes: card?.duration_minutes ?? 0,
    tags: subjects
      .filter((s): s is typeof s & { slug: string } => s.slug !== null)
      .map((s) => ({ slug: s.slug, name: s.name })),
  };

  return { objective, snapshot };
}

// Archive the objective. Per RLS this is curator(owner)/moderator-only; a non-permitted
// caller simply matches zero rows and reads as not found.
export async function archiveObjective(supabase: DB, rawSlug: string) {
  const { data, error } = await supabase
    .from("objectives")
    .update({ status: "archived" })
    .eq("slug", rawSlug.toLowerCase())
    .select("id, slug, status");

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to archive objective", 500);
  }
  if (!data || data.length === 0) {
    throw new ServiceError("Objective not found or not permitted", 404);
  }
  return data[0];
}

// The objective's revision history, newest first. Drafts (null published_at) sort by
// creation alongside published ones.
export async function listObjectiveRevisions(
  supabase: DB,
  rawSlug: string,
  { page, limit }: Pagination = { page: 1, limit: 20 }
) {
  const { id } = await resolveObjective(supabase, rawSlug);
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  const { data, count, error } = await supabase
    .from("objective_revisions")
    .select(
      "id, title, change_summary, status, created_at, published_at, author_id",
      { count: "exact" }
    )
    .eq("objective_id", id)
    .order("created_at", { ascending: false })
    .range(from, to);

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load revisions", 500);
  }

  const usernames = await loadUsernames(
    supabase,
    (data ?? []).map((rev) => rev.author_id)
  );

  return {
    data: (data ?? []).map(({ author_id, ...rev }) => ({
      ...rev,
      author: author_id ? (usernames.get(author_id) ?? null) : null,
    })),
    total: count ?? 0,
  };
}

export async function listObjectiveContributors(supabase: DB, rawSlug: string) {
  const { id } = await resolveObjective(supabase, rawSlug);

  const { data: revisions, error: revError } = await supabase
    .from("objective_revisions")
    .select("author_id")
    .eq("objective_id", id);

  if (revError) {
    console.error(revError);
    throw new ServiceError("Failed to load objective contributors", 500);
  }

  const authorIds = [
    ...new Set(
      (revisions ?? []).map((r) => r.author_id).filter((v): v is string => !!v)
    ),
  ];
  if (authorIds.length === 0) return { contributors: [] };

  const { data: profiles, error: profError } = await supabase
    .from("profiles")
    .select("id, username, display_name")
    .in("id", authorIds)
    .eq("is_suspended", false);

  if (profError) {
    console.error(profError);
    throw new ServiceError("Failed to load contributor profiles", 500);
  }

  return {
    contributors: (profiles ?? []).map((p) => ({
      id: p.id,
      username: p.username,
      name: p.display_name ?? null,
    })),
  };
}
