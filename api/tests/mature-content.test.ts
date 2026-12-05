import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../src/database.types";
import app from "../src/index";
import { replaceDisclaimers } from "../src/services/disclaimer.service";
import { resolveRevisionBase } from "../src/services/guide-revision.service";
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
import { admin, auth, env, insert, jsonAuth, makeUser, userClient } from "./helpers";

type User = Awaited<ReturnType<typeof makeUser>>;
const anon = createClient<Database>(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const title = "Published mature guide";
const body = "Body of the mature guide";
const baseIds: string[] = [];
const userIds: string[] = [];
const caseIds: string[] = [];
const panelIds: string[] = [];
const memberIds: string[] = [];

async function testUser() {
  const user = await makeUser();
  userIds.push(user.userId);
  return user;
}

async function publishedGuide(author: User, warningId?: string) {
  const guide = await createPublishedGuide({ title, body, authorId: author.userId });
  baseIds.push(guide.base.id);
  if (warningId) {
    await insert("guide_disclaimers", {
      guide_id: guide.guide.id,
      disclaimer_id: warningId,
    });
  }
  return guide;
}

describe("mature content with Postgres", () => {
  let author: User;
  let minor: User;
  let adult: User;
  let moderator: User;
  let warningId: string;
  let published: Awaited<ReturnType<typeof publishedGuide>>;
  let previous: Awaited<ReturnType<typeof createGuideRevision>>;
  let lockedDraft: Awaited<ReturnType<typeof createGuideRevision>>;

  beforeAll(async () => {
    [author, minor, adult, moderator] = await Promise.all([
      testUser(), testUser(), testUser(), testUser(),
    ]);
    await grantRole(moderator.userId, "moderator");
    for (const [user, date] of [
      [minor, new Date().toISOString().slice(0, 10)],
      [adult, "2000-01-01"],
    ] as const) {
      const response = await app.request(
        "/me/date-of-birth",
        jsonAuth(user.token, "PATCH", { date_of_birth: date }),
        env
      );
      expect(response.status).toBe(200);
    }

    const { data } = await admin.from("disclaimers").select("id").eq("slug", "mature")
      .single().throwOnError();
    warningId = data!.id;
    published = await publishedGuide(author, warningId);
    previous = await createGuideRevision(published.guide.id, {
      body: "Previous mature body",
      author_id: author.userId,
      approved_at: "2026-01-01T00:00:00Z",
    });
    lockedDraft = await createGuideRevision(published.guide.id, {
      body: "Draft edit of a published mature guide",
      author_id: author.userId,
      status: "draft",
    });
  });

  afterAll(async () => {
    if (memberIds.length) {
      await admin.from("review_decisions").delete().in("panel_member_id", memberIds).throwOnError();
      await admin.from("panel_members").delete().in("id", memberIds).throwOnError();
    }
    if (panelIds.length) await admin.from("review_panels").delete().in("id", panelIds).throwOnError();
    if (caseIds.length) await admin.from("review_cases").delete().in("id", caseIds).throwOnError();
    if (baseIds.length) await admin.from("guide_bases").delete().in("id", baseIds).throwOnError();
    if (userIds.length) await admin.from("profiles").delete().in("id", userIds).throwOnError();
    for (const id of userIds) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) throw error;
    }
  });

  it.each([
    ["anonymous", "sign_in_required"],
    ["author without a birth date", "date_of_birth_required"],
    ["minor", "underage"],
    ["adult", "confirmation_required"],
  ] as const)("enforces revision access for %s", async (seat, access) => {
    const user = { anonymous: undefined, "author without a birth date": author, minor, adult }[seat];
    const db = user ? userClient(user.token) : anon;
    const { data } = await db.from("guide_revisions").select("id, body")
      .eq("id", published.revision.id).throwOnError();
    expect(data).toEqual(seat === "adult" ? [{ id: published.revision.id, body }] : []);

    const guidePath = "/guides/" + published.base.slug;
    const init = user ? auth(user.token) : {};

    for (const confirmed of [false, true]) {
      const content_access = confirmed && seat === "adult" ? "allowed" : access;
      const current = { title, body: content_access === "allowed" ? body : null };
      const query = confirmed ? "?mature=confirmed" : "";
      for (const [path, expected] of [
        [guidePath, { ...current, content_access }],
        [guidePath + "/main", { variant: { current, content_access } }],
      ] as const) {
        const response = await app.request(path + query, init, env);
        expect(response.status).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("private, no-store");
        expect(await response.json()).toMatchObject(expected);
      }
    }
  });

  it("keeps the published card visible without exposing the revision body", async () => {
    const { data } = await anon.from("published_guides").select("*")
      .eq("id", published.base.id).single().throwOnError();
    expect(data).toMatchObject({
      guide_id: published.guide.id,
      revision_id: published.revision.id,
      title,
    });
    expect(Object.keys(data!).sort()).toEqual([
      "author_id", "base_slug", "created_at", "guide_id", "guide_slug", "id",
      "is_official", "knowledge_type", "revision_id", "status", "subject_ids",
      "summary", "title", "word_count",
    ]);

    const variant = await createGuide(published.base.id, { status: "published", slug: "ordinary" });
    const revision = await createGuideRevision(variant.id, {
      title: "Ordinary variant", body: "Body of the ordinary variant",
      approved_at: new Date().toISOString(),
    });
    await admin.from("guides").update({ current_revision_id: revision.id })
      .eq("id", variant.id).throwOnError();
    const read = await app.request("/guides/" + published.base.slug + "/ordinary", {}, env);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      variant: { content_access: "allowed", current: { body: revision.body } },
    });
  });

  it("lets an author without a birth date edit a mature proposal, but not a draft of a live mature guide", async () => {
    const base = await createGuideBase({ status: "draft" });
    baseIds.push(base.id);
    const guide = await createGuide(base.id, { author_id: author.userId });
    const draft = await createGuideRevision(guide.id, {
      author_id: author.userId, status: "draft", body: "Proposed mature body",
    });
    await insert("guide_revision_disclaimers", {
      guide_revision_id: draft.id, disclaimer_id: warningId,
    });

    const open = await app.request("/guide-revisions/" + draft.id, auth(author.token), env);
    expect(open.status).toBe(200);
    expect(await open.json()).toMatchObject({
      revision: { id: draft.id, body: draft.body }, disclaimers: ["mature"],
    });
    const saved = await app.request("/guide-revisions/" + draft.id,
      jsonAuth(author.token, "PATCH", { body: "Revised proposed mature body" }), env);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      revision: { id: draft.id, body: "Revised proposed mature body" },
    });

    const drafts = await app.request("/me/drafts", auth(author.token), env);
    expect(drafts.status).toBe(200);
    const { guide_drafts } = await drafts.json() as { guide_drafts: { revision_id: string }[] };
    const ids = guide_drafts.map((item) => item.revision_id);
    expect(ids).toContain(draft.id);
    expect(ids).not.toContain(lockedDraft.id);
  });

  it("returns 404 from revision readers for a locked-out author", async () => {
    const token = author.token;
    const revisionPath = "/guide-revisions/" + published.revision.id;
    const draftPath = "/guide-revisions/" + lockedDraft.id;
    const form = new FormData();
    form.set("revision_id", lockedDraft.id);
    form.set("file", new File(["image"], "figure.png", { type: "image/png" }));
    for (const [path, init] of [
      [draftPath, auth(token)],
      [draftPath, jsonAuth(token, "PATCH", { title: "Edited title" })],
      [draftPath, jsonAuth(token, "PATCH", { disclaimers: ["mature"] })],
      [draftPath + "/submit", { ...auth(token), method: "POST" }],
      [revisionPath + "/diff/" + previous.id, auth(token)],
      [revisionPath + "/diff/prev", auth(token)],
      ["/media/upload", { ...auth(token), method: "POST", body: form }],
      ["/variants/" + published.guide.id + "/rollback",
        jsonAuth(token, "POST", { revision_id: previous.id })],
    ] as const) {
      const result = await app.request(path, init, env);
      const method = "method" in init ? init.method : "GET";
      expect(result.status, method + " " + path + ": " + await result.text()).toBe(404);
    }
    await expect(resolveRevisionBase(userClient(token), lockedDraft.id)).rejects.toMatchObject({ status: 404 });

    const control = await app.request(revisionPath + "/diff/prev", auth(adult.token), env);
    expect(control.status).toBe(200);
  });

  it("allows only the moderator to remove a live mature warning", async () => {
    const guide = await publishedGuide(author, warningId);
    const key = { guide_id: guide.guide.id, disclaimer_id: warningId };
    const authorDb = userClient(author.token);
    await replaceDisclaimers(authorDb, guide.guide.id, ["mature", "medical"]);
    const denied = await authorDb.from("guide_disclaimers").delete().match(key);
    expect(denied.error).toMatchObject({ code: "42501", message: "Only moderators can remove a published mature disclaimer" });
    const removed = await userClient(moderator.token).from("guide_disclaimers")
      .delete().match(key).select("guide_id, disclaimer_id").single().throwOnError();
    expect(removed.data).toEqual(key);
    const visible = await anon.from("guide_revisions").select("body").eq("id", guide.revision.id)
      .single().throwOnError();
    expect(visible.data).toEqual({ body });
  });

  it.each([true, false])("closes an ordinary panel only if its approved edit keeps the mature warning (%s)", async (keepWarning) => {
    const guide = await publishedGuide(author, warningId);
    const next = await createGuideRevision(guide.guide.id, { author_id: author.userId });
    if (!keepWarning) {
      await admin.from("guide_revision_disclaimers").delete()
        .match({ guide_revision_id: next.id, disclaimer_id: warningId }).throwOnError();
    }
    const review = await createReviewCase(author.userId, { case_type: "guide_edit", status: "in_review" });
    caseIds.push(review.id);
    await createGuideReviewCase(review.id, next.id);
    const panel = await createReviewPanel(review.id, { target_seat_count: 1 });
    panelIds.push(panel.id);
    const member = await createPanelMember(panel.id, adult.userId);
    memberIds.push(member.id);
    const reviewer = userClient(adult.token);
    await reviewer.rpc("cast_review_decision", { p_case_id: review.id, p_decision: "approved" }).throwOnError();
    const closed = await reviewer.rpc("close_review_panel", { p_case_id: review.id });
    if (keepWarning) expect(closed.error).toBeNull();
    else expect(closed.error).toMatchObject({ code: "42501", message: "Only moderators can remove a published mature disclaimer" });

    const { data: live } = await admin.from("guides").select("current_revision_id")
      .eq("id", guide.guide.id).single().throwOnError();
    expect(live?.current_revision_id).toBe(keepWarning ? next.id : guide.revision.id);
    const { data: state } = await admin.from("review_cases").select("status")
      .eq("id", review.id).single().throwOnError();
    expect(state?.status).toBe(keepWarning ? "approved" : "in_review");

    const { data: vote } = await admin.from("review_decisions").select("decision")
      .eq("panel_member_id", member.id).single().throwOnError();
    expect(vote).toEqual({ decision: "approved" });

    const { data: warning } = await anon.from("guide_disclaimers").select("disclaimer_id")
      .eq("guide_id", guide.guide.id).single().throwOnError();
    expect(warning).toEqual({ disclaimer_id: warningId });
  });
});
