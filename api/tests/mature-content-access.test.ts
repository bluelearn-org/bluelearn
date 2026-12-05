import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../src/database.types";
import app from "../src/index";
import {
  createGuide,
  createGuideBase,
  createGuideRevision,
  createPublishedGuide,
} from "./factories/guides";
import { grantRole } from "./factories/identity";
import {
  createGuideReviewCase,
  createPanelMember,
  createReviewCase,
  createReviewPanel,
} from "./factories/reviews";
import { createSubject, tagGuideRevision } from "./factories/subjects";
import {
  admin,
  auth,
  env,
  insert,
  jsonAuth,
  makeUser,
  userClient,
} from "./helpers";

type User = Awaited<ReturnType<typeof makeUser>>;
const anon = createClient<Database>(
  env.SUPABASE_URL,
  env.SUPABASE_PUBLISHABLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
);
const PASSAGE = "A passage only adults may read.";
const BODY = ["# Mature guide", "", PASSAGE].join("\n");
const baseIds: string[] = [];
const subjectIds: string[] = [];
const userIds: string[] = [];
const caseIds: string[] = [];
const panelIds: string[] = [];
const memberIds: string[] = [];

async function testUser() {
  const user = await makeUser();
  userIds.push(user.userId);
  return user;
}

async function seedEditCase(
  author: User,
  panelist: User,
  liveWarningId?: string
) {
  const guide = await createPublishedGuide({ authorId: author.userId });
  baseIds.push(guide.base.id);
  if (liveWarningId) {
    await insert("guide_disclaimers", {
      guide_id: guide.guide.id,
      disclaimer_id: liveWarningId,
    });
  }
  const revision = await createGuideRevision(guide.guide.id, {
    author_id: author.userId,
    body: BODY,
  });
  const reviewCase = await createReviewCase(author.userId, {
    case_type: "guide_edit",
    status: "in_review",
  });
  caseIds.push(reviewCase.id);
  await createGuideReviewCase(reviewCase.id, revision.id);
  const panel = await createReviewPanel(reviewCase.id, {
    target_seat_count: 1,
  });
  panelIds.push(panel.id);
  const member = await createPanelMember(panel.id, panelist.userId);
  memberIds.push(member.id);
  return { guide, revision, reviewCase, panel, member };
}

function postComment(casePath: string, token: string, revisionId: string) {
  const start = BODY.indexOf(PASSAGE);

  return app.request(
    `${casePath}/threads`,
    jsonAuth(token, "POST", {
      anchor: {
        revision_id: revisionId,
        kind: "block",
        start_block: 1,
        start_offset: 0,
        end_block: 1,
        end_offset: PASSAGE.length,
        quote: PASSAGE,
        source_start: start,
        source_end: start + PASSAGE.length,
      },
      body: "Is this accurate?",
    }),
    env
  );
}

describe("mature content access rules", () => {
  let author: User;
  let stranger: User;
  let panelist: User;
  let warningId: string;

  beforeAll(async () => {
    [author, stranger, panelist] = await Promise.all([
      testUser(),
      testUser(),
      testUser(),
    ]);
    await insert("account_details", {
      user_id: panelist.userId,
      date_of_birth: "1990-01-01",
    });
    const { data } = await admin
      .from("disclaimers")
      .select("id")
      .eq("slug", "mature")
      .single()
      .throwOnError();
    warningId = data!.id;
  });

  afterAll(async () => {
    if (caseIds.length) {
      await admin
        .from("review_suggestions")
        .delete()
        .in("case_id", caseIds)
        .throwOnError();
      await admin
        .from("review_threads")
        .delete()
        .in("case_id", caseIds)
        .throwOnError();
    }
    if (memberIds.length) {
      await admin
        .from("review_decisions")
        .delete()
        .in("panel_member_id", memberIds)
        .throwOnError();
      await admin
        .from("panel_members")
        .delete()
        .in("id", memberIds)
        .throwOnError();
    }
    if (panelIds.length)
      await admin
        .from("review_panels")
        .delete()
        .in("id", panelIds)
        .throwOnError();
    if (caseIds.length)
      await admin
        .from("review_cases")
        .delete()
        .in("id", caseIds)
        .throwOnError();
    if (baseIds.length)
      await admin.from("guide_bases").delete().in("id", baseIds).throwOnError();
    if (subjectIds.length)
      await admin.from("subjects").delete().in("id", subjectIds).throwOnError();
    await admin.from("profiles").delete().in("id", userIds).throwOnError();
    for (const id of userIds) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) throw error;
    }
  });

  it("counts the same mature guide it lists for a signed-out reader", async () => {
    const subject = await createSubject();
    subjectIds.push(subject.id);
    const { base, guide, revision } = await createPublishedGuide({
      authorId: author.userId,
      body: BODY,
    });
    baseIds.push(base.id);
    await tagGuideRevision(revision.id, subject.id);
    await insert("guide_disclaimers", {
      guide_id: guide.id,
      disclaimer_id: warningId,
    });

    const listed = await app.request(
      `/subjects/${subject.slug}/guides`,
      {},
      env
    );
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({
      guides: [{ id: base.id }],
      total: 1,
    });

    const grouped = await app.request("/subjects/grouped", {}, env);
    expect(grouped.status).toBe(200);
    const { groups } = (await grouped.json()) as {
      groups: { subjects: { id: string; guides_total: number }[] }[];
    };
    const subjects = groups.flatMap((group) => group.subjects);
    expect(subjects.find(({ id }) => id === subject.id)).toMatchObject({
      guides_total: 1,
    });
  });

  it("withholds a submitted revision that proposes the mature warning before the warning is live", async () => {
    const guide = await createPublishedGuide({ authorId: author.userId });
    baseIds.push(guide.base.id);
    const proposal = await createGuideRevision(guide.guide.id, {
      author_id: author.userId,
      body: "Body of the proposed mature edit",
    });
    await insert("guide_revision_disclaimers", {
      guide_revision_id: proposal.id,
      disclaimer_id: warningId,
    });

    const { data } = await anon
      .from("guide_revisions")
      .select("id, body")
      .eq("id", proposal.id)
      .throwOnError();
    expect(data).toEqual([]);

    const adult = await userClient(panelist.token)
      .from("guide_revisions")
      .select("id, body")
      .eq("id", proposal.id)
      .single()
      .throwOnError();
    expect(adult.data).toEqual({ id: proposal.id, body: proposal.body });
  });

  it("allows a moderator, but not a stranger or author, to add a live mature warning", async () => {
    const guide = await createPublishedGuide({ authorId: author.userId });
    baseIds.push(guide.base.id);

    const warning = { guide_id: guide.guide.id, disclaimer_id: warningId };
    for (const user of [stranger, author]) {
      const added = await userClient(user.token)
        .from("guide_disclaimers")
        .insert(warning);
      expect(added.error?.code).toBe("42501");
    }

    const moderator = await testUser();
    await grantRole(moderator.userId, "moderator");
    const added = await userClient(moderator.token)
      .from("guide_disclaimers")
      .insert(warning)
      .select("guide_id, disclaimer_id")
      .single()
      .throwOnError();
    expect(added.data).toEqual(warning);
  });

  it("keeps passages of a mature revision out of a closed case's annotations for a signed-out reader", async () => {
    const { revision, reviewCase } = await seedEditCase(
      author,
      panelist,
      warningId
    );
    const casePath = `/reviews/cases/${reviewCase.id}`;
    const commented = await postComment(casePath, panelist.token, revision.id);
    expect(commented.status, await commented.clone().text()).toBe(201);

    const closed = await app.request(
      `${casePath}/decisions`,
      jsonAuth(panelist.token, "POST", { decision: "approved" }),
      env
    );
    expect(closed.status, await closed.text()).toBe(200);

    const denied = await app.request(`${casePath}/annotations`, {}, env);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({
      error: "You cannot view this revision",
    });

    const read = await app.request(
      `${casePath}/annotations`,
      auth(panelist.token),
      env
    );
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      case_status: "approved",
      threads: [{ anchor: { quote: PASSAGE, source_text: PASSAGE } }],
    });
  });

  it("refuses to close a decided panel for a signed-in user who holds no seat on it", async () => {
    const { reviewCase } = await seedEditCase(author, panelist);
    await userClient(panelist.token)
      .rpc("cast_review_decision", {
        p_case_id: reviewCase.id,
        p_decision: "approved",
      })
      .throwOnError();

    const closed = await userClient(stranger.token).rpc("close_review_panel", {
      p_case_id: reviewCase.id,
    });
    expect(closed.error).toMatchObject({
      code: "42501",
      message: "Only panel members can close this review panel",
    });

    const { data } = await admin
      .from("review_cases")
      .select("status")
      .eq("id", reviewCase.id)
      .single()
      .throwOnError();
    expect(data?.status).toBe("in_review");

    await userClient(panelist.token)
      .rpc("close_review_panel", { p_case_id: reviewCase.id })
      .throwOnError();
    const approved = await admin
      .from("review_cases")
      .select("status")
      .eq("id", reviewCase.id)
      .single()
      .throwOnError();
    expect(approved.data?.status).toBe("approved");
  });

  it("deletes a caller's own mature draft without deleting other revisions", async () => {
    const drafts = await Promise.all(
      [author, stranger].map(async (owner) => {
        const base = await createGuideBase({ status: "draft" });
        baseIds.push(base.id);
        const guide = await createGuide(base.id, { author_id: owner.userId });
        return createGuideRevision(guide.id, {
          author_id: owner.userId,
          status: "draft",
        });
      })
    );
    const [mine, theirs] = drafts;
    await insert("guide_revision_disclaimers", {
      guide_revision_id: mine.id,
      disclaimer_id: warningId,
    });
    const submitted = await createGuideRevision(mine.guide_id, {
      author_id: author.userId,
    });
    const ids = [mine.id, theirs.id, submitted.id];

    const removed = await userClient(author.token)
      .from("guide_revisions")
      .delete()
      .in("id", ids)
      .select("id")
      .throwOnError();
    expect(removed.data).toEqual([{ id: mine.id }]);

    const { data } = await admin
      .from("guide_revisions")
      .select("id")
      .in("id", ids)
      .throwOnError();
    expect(data?.map(({ id }) => id).sort()).toEqual(
      [theirs.id, submitted.id].sort()
    );
  });

  it("lets a panelist with no birth date read and comment on their own mature case, but not read another", async () => {
    const reviewer = await testUser();
    const { guide, revision, reviewCase } = await seedEditCase(
      author,
      reviewer,
      warningId
    );
    const other = await seedEditCase(author, stranger, warningId);
    const casePath = `/reviews/cases/${reviewCase.id}`;
    const visible = await userClient(reviewer.token)
      .from("guide_revisions")
      .select("id, body")
      .in("id", [guide.revision.id, revision.id, other.revision.id])
      .throwOnError();
    expect(visible.data).toEqual([{ id: revision.id, body: BODY }]);

    const denied = await app.request(casePath, auth(stranger.token), env);
    expect(denied.status).toBe(403);

    const review = await app.request(casePath, auth(reviewer.token), env);
    expect(review.status).toBe(200);
    expect(await review.json()).toMatchObject({
      viewer_role: "panelist",
      revision: { id: revision.id, body: BODY },
    });

    const commented = await postComment(casePath, reviewer.token, revision.id);
    expect(commented.status, await commented.clone().text()).toBe(201);
    expect(await commented.json()).toMatchObject({
      thread: {
        anchor: { source_text: PASSAGE },
        anchor_status: "current",
      },
    });
  });

  it("refuses direct changes to a verifier's seat but completes it through a vote", async () => {
    const reviewer = await testUser();
    await grantRole(reviewer.userId, "verifier");
    const { reviewCase, member } = await seedEditCase(author, reviewer);
    const { panel } = await seedEditCase(author, stranger);

    const db = userClient(reviewer.token);
    for (const change of [
      { panel_id: panel.id },
      { member_id: stranger.userId },
      { status: "completed" as const },
    ]) {
      const updated = await db
        .from("panel_members")
        .update(change)
        .eq("id", member.id);
      expect(updated.error?.code).toBe("42501");
    }

    const voted = await app.request(
      `/reviews/cases/${reviewCase.id}/decisions`,
      jsonAuth(reviewer.token, "POST", { decision: "approved" }),
      env
    );
    expect(voted.status, await voted.text()).toBe(200);
    const { data } = await admin
      .from("panel_members")
      .select("panel_id, member_id, status")
      .eq("id", member.id)
      .single()
      .throwOnError();
    expect(data).toEqual({
      panel_id: member.panel_id,
      member_id: reviewer.userId,
      status: "completed",
    });
  });

  it.each(["expired", "replaced"] as const)(
    "withholds a mature revision from a panelist whose seat was %s",
    async (ended) => {
      const reviewer = await testUser();
      if (ended === "expired") await grantRole(reviewer.userId, "verifier");
      const { revision, member, reviewCase } = await seedEditCase(
        author,
        reviewer,
        warningId
      );
      const db = userClient(reviewer.token);
      const readRevision = () =>
        db
          .from("guide_revisions")
          .select("id, body")
          .eq("id", revision.id)
          .throwOnError();

      expect((await readRevision()).data).toEqual([
        { id: revision.id, body: BODY },
      ]);

      const endedSeat =
        ended === "expired"
          ? { expires_at: "2000-01-01T00:00:00Z" }
          : { status: "replaced" as const };
      await admin
        .from("panel_members")
        .update(endedSeat)
        .eq("id", member.id)
        .throwOnError();

      if (ended === "expired") {
        const revived = await db
          .from("panel_members")
          .update({ expires_at: null })
          .eq("id", member.id);
        expect(revived.error?.code).toBe("42501");
      }
      expect((await readRevision()).data).toEqual([]);

      const vote = await app.request(
        `/reviews/cases/${reviewCase.id}/decisions`,
        jsonAuth(reviewer.token, "POST", { decision: "approved" }),
        env
      );
      expect(vote.status).toBe(403);
    }
  );

  it("lets only the reply owner edit and delete it after the seat expires", async ({
    onTestFinished,
  }) => {
    const reviewer = await testUser();
    const { revision, reviewCase, member } = await seedEditCase(
      author,
      reviewer,
      warningId
    );
    const casePath = `/reviews/cases/${reviewCase.id}`;
    const thread = await postComment(casePath, reviewer.token, revision.id);
    expect(thread.status, await thread.clone().text()).toBe(201);
    const {
      thread: { id: threadId },
    } = (await thread.json()) as {
      thread: { id: string };
    };
    onTestFinished(async () => {
      await admin
        .from("review_thread_replies")
        .delete()
        .eq("thread_id", threadId)
        .throwOnError();
    });

    const repliesPath = `${casePath}/threads/${threadId}/replies`;
    const created = await app.request(
      repliesPath,
      jsonAuth(reviewer.token, "POST", { body: "My first reply" }),
      env
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const {
      reply: { id: replyId },
    } = (await created.json()) as {
      reply: { id: string };
    };

    await admin
      .from("panel_members")
      .update({ expires_at: "2000-01-01T00:00:00Z" })
      .eq("id", member.id)
      .throwOnError();
    const annotations = await app.request(
      `${casePath}/annotations`,
      auth(reviewer.token),
      env
    );
    expect(annotations.status).toBe(403);

    const path = `${repliesPath}/${replyId}`;
    for (const other of [author, stranger]) {
      const edit = await app.request(
        path,
        jsonAuth(other.token, "PATCH", { body: "Not mine" }),
        env
      );
      expect(edit.status).toBe(403);
      const remove = await app.request(
        path,
        { ...auth(other.token), method: "DELETE" },
        env
      );
      expect(remove.status).toBe(403);
    }

    const edited = await app.request(
      path,
      jsonAuth(reviewer.token, "PATCH", { body: "My revised reply" }),
      env
    );
    expect(edited.status, await edited.clone().text()).toBe(200);
    expect(await edited.json()).toMatchObject({
      reply: { id: replyId, body: "My revised reply" },
    });

    const deleted = await app.request(
      path,
      { ...auth(reviewer.token), method: "DELETE" },
      env
    );
    expect(deleted.status, await deleted.clone().text()).toBe(200);
    expect(await deleted.json()).toMatchObject({
      reply: { id: replyId, body: "", deleted_at: expect.any(String) },
    });
  });

  it("copies the live mature text into a new draft for its author with no birth date", async () => {
    const title = "Live mature guide";
    const summary = "A published introduction";
    const guide = await createPublishedGuide({
      authorId: author.userId,
      title,
      summary,
      body: BODY,
    });
    baseIds.push(guide.base.id);
    await insert("guide_disclaimers", {
      guide_id: guide.guide.id,
      disclaimer_id: warningId,
    });
    const path = `/variants/${guide.guide.id}/revisions`;

    const denied = await app.request(
      path,
      { ...auth(stranger.token), method: "POST" },
      env
    );
    expect(denied.status).toBe(404);
    expect(await denied.json()).toEqual({
      error: "Published revision not found",
    });

    const started = await app.request(
      path,
      { ...auth(author.token), method: "POST" },
      env
    );
    expect(started.status, await started.clone().text()).toBe(201);
    const { revision_id: draftId } = (await started.json()) as {
      revision_id: string;
    };
    const draft = await app.request(
      `/guide-revisions/${draftId}`,
      auth(author.token),
      env
    );
    expect(draft.status).toBe(200);
    expect(await draft.json()).toMatchObject({
      revision: { id: draftId, status: "draft", title, summary, body: BODY },
      disclaimers: ["mature"],
    });

    const drafts = await admin
      .from("guide_revisions")
      .select("id")
      .eq("guide_id", guide.guide.id)
      .eq("status", "draft")
      .throwOnError();
    expect(drafts.data).toEqual([{ id: draftId }]);
  });

  it.each(["revisions", "rollback"] as const)(
    "carries the source revision's own mature warning through /variants/:id/%s",
    async (action) => {
      const { base, guide, revision } = await createPublishedGuide({
        authorId: author.userId,
        body: "Current text",
      });
      baseIds.push(base.id);
      const source =
        action === "revisions"
          ? revision
          : await createGuideRevision(guide.id, {
              author_id: author.userId,
              body: "Older text",
              approved_at: "2026-01-01T00:00:00Z",
            });
      await insert("guide_revision_disclaimers", {
        guide_revision_id: source.id,
        disclaimer_id: warningId,
      });

      const path = `/variants/${guide.id}/${action}`;
      const request = (token: string) =>
        app.request(
          path,
          action === "revisions"
            ? { ...auth(token), method: "POST" }
            : jsonAuth(token, "POST", { revision_id: source.id }),
          env
        );
      expect((await request(stranger.token)).status).toBe(404);
      const copied = await request(author.token);
      expect(copied.status, await copied.clone().text()).toBe(201);
      const { revision_id: draftId } = (await copied.json()) as {
        revision_id: string;
      };

      const draft = await app.request(
        `/guide-revisions/${draftId}`,
        auth(author.token),
        env
      );
      expect(draft.status).toBe(200);
      expect(await draft.json()).toMatchObject({
        revision: { id: draftId, status: "draft", body: source.body },
        disclaimers: ["mature"],
      });
    }
  );
});
