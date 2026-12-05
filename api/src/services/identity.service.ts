import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  DeleteDraftsInput,
  SubjectReference,
  UpdateProfileInput,
} from "@bluelearn/schemas";
import type { Database } from "../database.types";
import { ServiceError } from "../lib/service-error";

type DB = SupabaseClient<Database>;

async function listFollowedSubjects(supabase: DB, userId: string) {
  const subjects: SubjectReference[] = [];
  // Page through PostgREST's row limit so a large follow list isn't truncated.
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("subject_follows")
      .select("subject_id, subjects!inner(slug, name)")
      .eq("user_id", userId)
      .eq("subjects.status", "published")
      .not("subjects.slug", "is", null)
      .order("subject_id")
      .range(from, from + pageSize - 1);
    if (error) {
      console.error(error);
      throw new ServiceError("Failed to load followed subjects", 500);
    }
    for (const row of data) {
      if (row.subjects.slug !== null)
        subjects.push({ slug: row.subjects.slug, name: row.subjects.name });
    }
    if (data.length < pageSize) break;
  }
  return subjects.sort(
    (a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug)
  );
}

export async function deleteMyDrafts(supabase: DB, input: DeleteDraftsInput) {
  const { error } = await supabase.rpc("delete_own_drafts", {
    p_guide_revision_ids: input.guide_revision_ids,
    p_objective_revision_ids: input.objective_revision_ids,
  });
  if (!error) return;
  if (error.code === "P0002") {
    throw new ServiceError(
      "One or more drafts are no longer available. Refresh your profile and try again. No drafts were deleted.",
      404
    );
  }
  if (error.code === "23503") {
    throw new ServiceError(
      "One or more drafts are linked to review history and cannot be deleted. No drafts were deleted.",
      409
    );
  }
  console.error(error);
  throw new ServiceError(
    "Unable to confirm draft deletion. Refresh your profile before trying again.",
    500
  );
}

type GuideDraft = {
  revision_id: string;
  guide_id: string;
  title: string;
  guide_slug: string | null;
  created_at: string;
  updated_at: string;
};

type ObjectiveDraft = {
  revision_id: string;
  objective_id: string;
  title: string;
  objective_slug: string | null;
  created_at: string;
  updated_at: string;
};

export async function fetchRoles(supabase: DB, userId: string) {
  const { data } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  return data?.map((r) => r.role) ?? [];
}

// Public badges. user_roles RLS hides other users' roles, so this reads with the
// service client (RLS bypass) and excludes admin in code.
async function fetchPublicBadges(service: DB, userId: string) {
  const { data } = await service
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .neq("role", "admin");
  return data?.map((r) => r.role) ?? [];
}

// Escape LIKE metacharacters so a username containing `_` is matched literally
// rather than as a wildcard.
const escapeLike = (value: string) => value.replace(/[%_\\]/g, "\\$&");

// Map profile ids to their @username. Listing cards show the original
// author/curator, so callers pass creator ids and read the handle back.
export async function loadUsernames(supabase: DB, ids: Array<string | null>) {
  const map = new Map<string, string>();
  const unique = [...new Set(ids.filter((id): id is string => id !== null))];
  if (unique.length === 0) return map;

  const { data, error } = await supabase
    .from("profiles")
    .select("id, username")
    .in("id", unique);

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load authors", 500);
  }
  for (const p of data ?? []) map.set(p.id, p.username);
  return map;
}

// The caller's own profile row and roles.
export async function getMyIdentity(supabase: DB, userId: string) {
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .single();

  if (error || !profile) throw new ServiceError("Profile not found", 404);

  const roles = await fetchRoles(supabase, userId);
  return { profile, roles };
}

// The caller's own draft revisions. Guide drafts and objective drafts are returned
// as separate lists, each ordered most-recently-edited first.
export async function getMyDrafts(
  supabase: DB,
  userId: string
): Promise<{ guide_drafts: GuideDraft[]; objective_drafts: ObjectiveDraft[] }> {
  const [guides, objectives] = await Promise.all([
    supabase
      .from("guide_revisions")
      .select(
        // Two FKs relate revisions to guides (authorship + live pointer);
        // drafts hang off the authorship one.
        "id, guide_id, title, created_at, updated_at, guides!guide_revisions_guide_id_fkey(slug)"
      )
      .eq("author_id", userId)
      .eq("status", "draft")
      .order("updated_at", { ascending: false }),
    supabase
      .from("objective_revisions")
      .select(
        "id, objective_id, title, created_at, updated_at, objectives!objective_revisions_objective_id_fkey(slug)"
      )
      .eq("author_id", userId)
      .eq("status", "draft")
      .order("updated_at", { ascending: false }),
  ]);

  if (guides.error) {
    console.error(guides.error);
    throw new ServiceError("Failed to load drafts", 500);
  }
  if (objectives.error) {
    console.error(objectives.error);
    throw new ServiceError("Failed to load drafts", 500);
  }

  return {
    guide_drafts: guides.data.map((r) => ({
      revision_id: r.id,
      guide_id: r.guide_id,
      title: r.title ?? "Untitled",
      guide_slug: r.guides?.slug ?? null,
      created_at: r.created_at,
      updated_at: r.updated_at,
    })),
    objective_drafts: objectives.data.map((r) => ({
      revision_id: r.id,
      objective_id: r.objective_id,
      title: r.title ?? "Untitled",
      objective_slug: r.objectives?.slug ?? null,
      created_at: r.created_at,
      updated_at: r.updated_at,
    })),
  };
}

// Apply the caller's profile edits and return the updated row and roles.
export async function updateMyProfile(
  supabase: DB,
  userId: string,
  updates: UpdateProfileInput
) {
  const { data: profile, error } = await supabase
    .from("profiles")
    .update(updates)
    .eq("id", userId)
    .select()
    .single();

  if (error) {
    // unique_violation: username (or its case-insensitive form) is taken.
    if (error.code === "23505")
      throw new ServiceError("Username already taken", 409);
    console.error(error);
    throw new ServiceError("Failed to update profile", 500);
  }

  const roles = await fetchRoles(supabase, userId);
  return { profile, roles };
}

// Deletes profile row first then delete the auth user.
export async function deleteMyAccount(service: DB, userId: string) {
  const { error: profileError } = await service
    .from("profiles")
    .delete()
    .eq("id", userId);

  if (profileError) {
    console.error(profileError);
    throw new ServiceError("Failed to delete account", 500);
  }

  const { error: authError } = await service.auth.admin.deleteUser(userId);

  if (authError) {
    console.error(authError);
    throw new ServiceError("Failed to delete account", 500);
  }
}

const PUBLIC_ACTIVITY_STATUSES = new Set<ProfileActivityRow["status"]>([
  "published",
  "approved",
]);

export async function getProfilePage(
  supabase: DB,
  service: DB,
  username: string,
  callerId: string | null
) {
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, username, display_name, bio, created_at")
    .ilike("username", escapeLike(username))
    .eq("is_suspended", false)
    .maybeSingle();

  if (error) {
    console.error(error);
    throw new ServiceError("Failed to load profile", 500);
  }
  if (!profile) throw new ServiceError("Profile not found", 404);

  const isOwner = callerId === profile.id;
  const [roles, stats, activity, followedSubjects] = await Promise.all([
    isOwner
      ? fetchRoles(supabase, profile.id)
      : fetchPublicBadges(service, profile.id),
    getProfileStats(supabase, profile.id),
    getProfileActivity(supabase, profile.id),
    isOwner ? listFollowedSubjects(supabase, profile.id) : undefined,
  ]);

  return {
    profile,
    roles,
    stats,
    activity: isOwner
      ? activity
      : activity.filter((row) => PUBLIC_ACTIVITY_STATUSES.has(row.status)),
    is_owner: isOwner,
    ...(isOwner ? { followed_subjects: followedSubjects } : {}),
  };
}

export type ProfileStats = {
  upvotes: number;
  downvotes: number;
  contributions: number;
  reviews: number;
};

export async function getProfileStats(
  supabase: DB,
  userId: string
): Promise<ProfileStats> {
  const fail = (error: unknown): never => {
    console.error(error);
    throw new ServiceError("Failed to load profile stats", 500);
  };

  const guides = await supabase
    .from("guides")
    .select("id")
    .eq("author_id", userId);
  if (guides.error) fail(guides.error);
  const guideIds = (guides.data ?? []).map((g) => g.id);

  let upvotes = 0;
  let downvotes = 0;
  if (guideIds.length > 0) {
    const tallies = await supabase
      .from("guide_vote_tallies")
      .select("upvotes, downvotes")
      .in("guide_id", guideIds);
    if (tallies.error) fail(tallies.error);
    for (const t of tallies.data ?? []) {
      upvotes += t.upvotes ?? 0;
      downvotes += t.downvotes ?? 0;
    }
  }

  // Only revisions that went live count: approved for guides, published for
  // objectives. Drafts and anything still awaiting review are left out.
  const [guideRevs, objectiveRevs] = await Promise.all([
    supabase
      .from("guide_revisions")
      .select("id", { count: "exact", head: true })
      .eq("author_id", userId)
      .not("approved_at", "is", null),
    supabase
      .from("objective_revisions")
      .select("id", { count: "exact", head: true })
      .eq("author_id", userId)
      .eq("status", "published"),
  ]);
  if (guideRevs.error) fail(guideRevs.error);
  if (objectiveRevs.error) fail(objectiveRevs.error);
  const contributions = (guideRevs.count ?? 0) + (objectiveRevs.count ?? 0);

  const seats = await supabase
    .from("panel_members")
    .select("id")
    .eq("member_id", userId);
  if (seats.error) fail(seats.error);
  const seatIds = (seats.data ?? []).map((s) => s.id);

  let reviews = 0;
  if (seatIds.length > 0) {
    const decisions = await supabase
      .from("review_decisions")
      .select("id", { count: "exact", head: true })
      .in("panel_member_id", seatIds);
    if (decisions.error) fail(decisions.error);
    reviews = decisions.count ?? 0;
  }

  return { upvotes, downvotes, contributions, reviews };
}

export type ProfileActivityRow = {
  content_kind: "guide" | "objective" | "review";
  is_variant: boolean;
  is_creation: boolean;
  title: string;
  change_summary: string | null;
  created_at: string;
  status:
    | "draft"
    | "submitted"
    | "pending"
    | "in_review"
    | "approved"
    | "rejected"
    | "published";
  target_slug: string | null;
  base_slug: string | null;
  review_case_id: string | null;
  revision_id: string | null;
  subjects: Array<{ slug: string; name: string }>;
};

// Earliest revision id per parent, so a row can be tagged as the "creation"
// (first revision of a guide/objective) rather than a later edit.
function findEarliestRevisionByParent<
  T extends { id: string; created_at: string },
>(rows: T[], parentOf: (row: T) => string): Map<string, string> {
  const earliest = new Map<string, string>();
  const seenAt = new Map<string, string>();
  for (const row of rows) {
    const parent = parentOf(row);
    const at = seenAt.get(parent);
    if (at === undefined || row.created_at < at) {
      seenAt.set(parent, row.created_at);
      earliest.set(parent, row.id);
    }
  }
  return earliest;
}

// A panelist's own row only links out once the panel has finished. Authors can
// open their case at any point, since the review page admits them while it runs.
const RESOLVED_CASE_STATUSES = new Set<string>(["approved", "rejected"]);

// A member's activity, which includes guide and objective revisions they
// authored and review cases they voted on.
export async function getProfileActivity(
  supabase: DB,
  userId: string
): Promise<ProfileActivityRow[]> {
  const fail = (error: unknown): never => {
    console.error(error);
    throw new ServiceError("Failed to load activity", 500);
  };

  const rows: ProfileActivityRow[] = [];

  // Guide contributions.
  const guideRevs = await supabase
    .from("guide_revisions")
    .select(
      "id, title, change_summary, created_at, status, guide_id, approved_at"
    )
    .eq("author_id", userId);
  if (guideRevs.error) fail(guideRevs.error);
  const myGuideRevs = guideRevs.data ?? [];

  if (myGuideRevs.length > 0) {
    const guideIds = [...new Set(myGuideRevs.map((r) => r.guide_id))];
    const revIds = myGuideRevs.map((r) => r.id);

    const [guides, allRevs, links] = await Promise.all([
      supabase
        .from("guides")
        .select("id, slug, guide_base_id")
        .in("id", guideIds),
      supabase
        .from("guide_revisions")
        .select("id, guide_id, created_at, revised_from_revision_id")
        .in("guide_id", guideIds),
      supabase
        .from("guide_review_cases")
        .select("guide_revision_id, case_id")
        .in("guide_revision_id", revIds),
    ]);
    if (guides.error) fail(guides.error);
    if (allRevs.error) fail(allRevs.error);
    if (links.error) fail(links.error);

    const baseIds = [
      ...new Set((guides.data ?? []).map((g) => g.guide_base_id)),
    ];
    const bases = await supabase
      .from("guide_bases")
      .select("id, slug, canonical_guide_id")
      .in("id", baseIds);
    if (bases.error) fail(bases.error);

    const caseIds = (links.data ?? []).map((l) => l.case_id);
    const cases =
      caseIds.length > 0
        ? await supabase
            .from("review_cases")
            .select("id, status")
            .in("id", caseIds)
        : { data: [], error: null };
    if (cases.error) fail(cases.error);

    const guideById = new Map((guides.data ?? []).map((g) => [g.id, g]));
    const canonicalByBase = new Map(
      (bases.data ?? []).map((b) => [b.id, b.canonical_guide_id])
    );
    const slugByBase = new Map((bases.data ?? []).map((b) => [b.id, b.slug]));
    const caseByRev = new Map(
      (links.data ?? []).map((l) => [l.guide_revision_id, l.case_id])
    );
    const statusByCase = new Map(
      (cases.data ?? []).map((c) => [c.id, c.status])
    );
    const firstRev = findEarliestRevisionByParent(
      allRevs.data ?? [],
      (r) => r.guide_id
    );
    const revisedFrom = new Map(
      (allRevs.data ?? []).map((r) => [r.id, r.revised_from_revision_id])
    );

    // A rejected attempt gets forked into a fresh revision, so walk back to the
    // one it grew out of (retrying a creation should still be shown as a
    // creation).
    const isCreation = (revId: string, guideId: string) => {
      const seen = new Set<string>();
      let cur: string | null = revId;
      while (cur && !seen.has(cur)) {
        if (firstRev.get(guideId) === cur) return true;
        seen.add(cur);
        cur = revisedFrom.get(cur) ?? null;
      }
      return false;
    };

    for (const rev of myGuideRevs) {
      const guide = guideById.get(rev.guide_id);
      const caseId = caseByRev.get(rev.id) ?? null;
      const caseStatus = caseId ? statusByCase.get(caseId) : undefined;
      // Applying reviewer edits creates an approved revision without its own
      // case. Its approval timestamp survives later publications.
      const status =
        rev.status === "draft"
          ? "draft"
          : caseStatus === "approved" ||
              (!caseStatus && rev.approved_at !== null)
            ? "published"
            : (caseStatus ?? "submitted");

      // It's a variant when its guide base has a canonical guide that isn't itself.
      const canonical = guide ? canonicalByBase.get(guide.guide_base_id) : null;
      rows.push({
        content_kind: "guide",
        is_variant: canonical != null && canonical !== guide?.id,
        is_creation: isCreation(rev.id, rev.guide_id),
        title: rev.title ?? "Untitled",
        change_summary: rev.change_summary,
        created_at: rev.created_at,
        status,
        target_slug: guide?.slug ?? null,
        base_slug: guide ? (slugByBase.get(guide.guide_base_id) ?? null) : null,
        review_case_id: caseId,
        revision_id: rev.id,
        subjects: [],
      });
    }
  }

  const objectiveRevs = await supabase
    .from("objective_revisions")
    .select("id, title, change_summary, created_at, status, objective_id")
    .eq("author_id", userId);
  if (objectiveRevs.error) fail(objectiveRevs.error);
  const myObjectiveRevs = objectiveRevs.data ?? [];

  if (myObjectiveRevs.length > 0) {
    const objectiveIds = [
      ...new Set(myObjectiveRevs.map((r) => r.objective_id)),
    ];
    const [objectives, allRevs] = await Promise.all([
      supabase.from("objectives").select("id, slug").in("id", objectiveIds),
      supabase
        .from("objective_revisions")
        .select("id, objective_id, created_at")
        .in("objective_id", objectiveIds),
    ]);
    if (objectives.error) fail(objectives.error);
    if (allRevs.error) fail(allRevs.error);

    const slugById = new Map(
      (objectives.data ?? []).map((o) => [o.id, o.slug])
    );
    const firstRev = findEarliestRevisionByParent(
      allRevs.data ?? [],
      (r) => r.objective_id
    );

    for (const rev of myObjectiveRevs) {
      rows.push({
        content_kind: "objective",
        is_variant: false,
        is_creation: firstRev.get(rev.objective_id) === rev.id,
        title: rev.title ?? "Untitled",
        change_summary: rev.change_summary,
        created_at: rev.created_at,
        status: rev.status,
        target_slug: slugById.get(rev.objective_id) ?? null,
        base_slug: null,
        review_case_id: null,
        revision_id: rev.id,
        subjects: [],
      });
    }
  }

  // Review cases the caller voted on.
  const seats = await supabase
    .from("panel_members")
    .select("id, panel_id")
    .eq("member_id", userId);
  if (seats.error) fail(seats.error);
  const mySeats = seats.data ?? [];

  if (mySeats.length > 0) {
    const seatIds = mySeats.map((s) => s.id);
    const decisions = await supabase
      .from("review_decisions")
      .select("panel_member_id, created_at")
      .in("panel_member_id", seatIds);
    if (decisions.error) fail(decisions.error);
    const myDecisions = decisions.data ?? [];

    if (myDecisions.length > 0) {
      const panelBySeat = new Map(mySeats.map((s) => [s.id, s.panel_id]));
      const votedSeatIds = myDecisions.map((d) => d.panel_member_id);
      const panelIds = [
        ...new Set(
          votedSeatIds
            .map((id) => panelBySeat.get(id))
            .filter((id): id is string => id != null)
        ),
      ];

      const panels = await supabase
        .from("review_panels")
        .select("id, case_id")
        .in("id", panelIds);
      if (panels.error) fail(panels.error);
      const caseByPanel = new Map(
        (panels.data ?? []).map((p) => [p.id, p.case_id])
      );
      const caseIds = [...new Set([...caseByPanel.values()])];

      const [cases, links] = await Promise.all([
        supabase.from("review_cases").select("id, status").in("id", caseIds),
        supabase
          .from("guide_review_cases")
          .select("case_id, guide_revision_id")
          .in("case_id", caseIds),
      ]);
      if (cases.error) fail(cases.error);
      if (links.error) fail(links.error);

      const revByCase = new Map(
        (links.data ?? []).map((l) => [l.case_id, l.guide_revision_id])
      );
      const revIds = [...new Set([...revByCase.values()])];
      const revs = await supabase
        .from("guide_revisions")
        .select("id, title, change_summary, guide_id")
        .in("id", revIds);
      if (revs.error) fail(revs.error);
      const guideIds = [...new Set((revs.data ?? []).map((r) => r.guide_id))];
      const guides = await supabase
        .from("guides")
        // Explicit fkey: guide_bases.canonical_guide_id points back at guides,
        // so a bare embed is ambiguous.
        .select("id, slug, guide_bases!guides_guide_base_id_fkey(slug)")
        .in("id", guideIds);
      if (guides.error) fail(guides.error);

      const statusByCase = new Map(
        (cases.data ?? []).map((c) => [c.id, c.status])
      );
      const revById = new Map((revs.data ?? []).map((r) => [r.id, r]));
      const slugByGuide = new Map(
        (guides.data ?? []).map((g) => [g.id, g.slug])
      );
      const baseSlugByGuide = new Map(
        (guides.data ?? []).map((g) => [g.id, g.guide_bases.slug])
      );

      for (const decision of myDecisions) {
        const panelId = panelBySeat.get(decision.panel_member_id);
        const caseId = panelId ? caseByPanel.get(panelId) : undefined;
        if (!caseId) continue;
        const rev = revByCase.get(caseId);
        const revData = rev ? revById.get(rev) : undefined;
        const caseStatus = statusByCase.get(caseId) ?? "pending";
        rows.push({
          content_kind: "review",
          is_variant: false,
          is_creation: false,
          title: revData?.title ?? "Untitled",
          change_summary: revData?.change_summary ?? null,
          created_at: decision.created_at,
          status: caseStatus,
          target_slug: revData
            ? (slugByGuide.get(revData.guide_id) ?? null)
            : null,
          base_slug: revData
            ? (baseSlugByGuide.get(revData.guide_id) ?? null)
            : null,
          review_case_id: RESOLVED_CASE_STATUSES.has(caseStatus)
            ? caseId
            : null,
          revision_id: rev ?? null,
          subjects: [],
        });
      }
    }
  }

  // Batch-fetch subject tags for all guide revision rows in one query.
  const guideRevisionIds = rows
    .filter((r) => r.content_kind === "guide" && r.revision_id !== null)
    .map((r) => r.revision_id as string);

  if (guideRevisionIds.length > 0) {
    const { data: tagData, error: tagError } = await supabase
      .from("guide_revision_subjects")
      .select("guide_revision_id, subjects(slug, name)")
      .in("guide_revision_id", guideRevisionIds);

    if (tagError) fail(tagError);

    // Build a map from revision_id -> subject list, then hydrate the rows.
    const subjectsByRev = new Map<
      string,
      Array<{ slug: string; name: string }>
    >();
    for (const tag of tagData ?? []) {
      const subj = tag.subjects;
      if (!subj || typeof subj !== "object" || Array.isArray(subj)) continue;
      const { slug, name } = subj as { slug: string | null; name: string };
      if (slug === null) continue;
      const list = subjectsByRev.get(tag.guide_revision_id) ?? [];
      list.push({ slug, name });
      subjectsByRev.set(tag.guide_revision_id, list);
    }

    for (const row of rows) {
      if (row.content_kind === "guide" && row.revision_id !== null) {
        row.subjects = subjectsByRev.get(row.revision_id) ?? [];
      }
    }
  }

  rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return rows;
}
