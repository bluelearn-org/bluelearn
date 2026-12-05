import { describe, it, expect } from "vitest";
import app from "../src/index";
import { admin, auth, env, insert, jsonAuth, makeUser } from "./helpers";
import {
  createGuideReviewCase,
  createPanelMember,
  createReviewCase,
  createReviewPanel,
} from "./factories/reviews";
import { getUsername, grantRole, suspendProfile } from "./factories/identity";
import {
  createGuideBase,
  createGuide,
  createGuideRevision,
  createPublishedGuide,
} from "./factories/guides";
import { createSubject, tagGuideRevision } from "./factories/subjects";
import { expectToMatchSpec } from "./openapi";

describe("GET /me", () => {
  it("401s without a token", async () => {
    const res = await app.request("/me", {}, env);
    expect(res.status).toBe(401);
    await expectToMatchSpec(res, "GET", "/me");
  });

  it("returns the caller's profile and roles", async () => {
    const { token, userId } = await makeUser();
    await grantRole(userId, "verifier");

    const res = await app.request("/me", auth(token), env);

    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "GET", "/me");
    const body = (await res.json()) as {
      profile: { id: string };
      roles: string[];
    };
    expect(body.profile.id).toBe(userId);
    expect(body.roles).toContain("verifier");
  });
});

describe("GET /me/drafts", () => {
  it("401s without a token", async () => {
    const res = await app.request("/me/drafts", {}, env);
    expect(res.status).toBe(401);
    await expectToMatchSpec(res, "GET", "/me/drafts");
  });

  it("lists the caller's drafts but not another author's", async () => {
    const { token, userId } = await makeUser();
    const other = await makeUser();

    const base = await createGuideBase();
    const guide = await createGuide(base.id, { author_id: userId });
    const mine = await createGuideRevision(guide.id, {
      author_id: userId,
      status: "draft",
      title: "My Draft",
    });
    const otherGuide = await createGuide(base.id, { author_id: other.userId });
    const theirs = await createGuideRevision(otherGuide.id, {
      author_id: other.userId,
      status: "draft",
    });

    const res = await app.request("/me/drafts", auth(token), env);

    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "GET", "/me/drafts");
    const body = (await res.json()) as {
      guide_drafts: Array<{ revision_id: string; title: string }>;
    };
    const ids = body.guide_drafts.map((d) => d.revision_id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(theirs.id);
  });
});

describe("GET /profiles/{username} activity", () => {
  it("names the guide base so an edit draft links to its variant", async () => {
    const { token, userId } = await makeUser();
    const username = await getUsername(userId);
    const { base, guide } = await createPublishedGuide({
      authorId: userId,
      variantSlug: "original",
    });
    const draft = await createGuideRevision(guide.id, {
      status: "draft",
      author_id: userId,
    });

    const res = await app.request(`/profiles/${username}`, auth(token), env);

    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "GET", "/profiles/{username}");
    const { activity: rows } = (await res.json()) as {
      activity: Array<{
        revision_id: string | null;
        base_slug: string | null;
        target_slug: string | null;
      }>;
    };
    const row = rows.find((r) => r.revision_id === draft.id);
    expect(row?.base_slug).toBe(base.slug);
    expect(row?.target_slug).toBe("original");
  });

  it("preserves older publications and the statuses of unpublished revisions", async () => {
    const { token, userId } = await makeUser();
    const username = await getUsername(userId);
    const { guide, revision: older } = await createPublishedGuide({
      authorId: userId,
    });
    const newer = await createGuideRevision(guide.id, {
      author_id: userId,
      approved_at: new Date().toISOString(),
    });
    await admin
      .from("guides")
      .update({ current_revision_id: newer.id })
      .eq("id", guide.id)
      .throwOnError();

    const pending = await createGuideRevision(guide.id, { author_id: userId });
    const pendingCase = await createReviewCase(userId, {
      case_type: "guide_edit",
      status: "pending",
    });
    await createGuideReviewCase(pendingCase.id, pending.id);
    const rejected = await createGuideRevision(guide.id, { author_id: userId });
    const rejectedCase = await createReviewCase(userId, {
      case_type: "guide_edit",
      status: "rejected",
    });
    await createGuideReviewCase(rejectedCase.id, rejected.id);
    const submitted = await createGuideRevision(guide.id, {
      author_id: userId,
    });
    const draft = await createGuideRevision(guide.id, {
      author_id: userId,
      status: "draft",
    });

    const res = await app.request(`/profiles/${username}`, auth(token), env);

    expect(res.status).toBe(200);
    const { activity } = (await res.json()) as { activity: unknown };
    expect(activity).toEqual(
      expect.arrayContaining(
        [
          [older.id, "published", null],
          [newer.id, "published", null],
          [pending.id, "pending", pendingCase.id],
          [rejected.id, "rejected", rejectedCase.id],
          [submitted.id, "submitted", null],
          [draft.id, "draft", null],
        ].map(([revision_id, status, review_case_id]) =>
          expect.objectContaining({ revision_id, status, review_case_id })
        )
      )
    );
  });

  it("names the guide base on a review the caller voted on", async () => {
    const reviewer = await makeUser();
    const username = await getUsername(reviewer.userId);
    const author = await makeUser();
    const { base, revision } = await createPublishedGuide({
      authorId: author.userId,
    });

    const reviewCase = await createReviewCase(author.userId, {
      case_type: "guide_publish",
      status: "approved",
    });
    const panel = await createReviewPanel(reviewCase.id, {
      target_seat_count: 1,
    });
    const seat = await createPanelMember(panel.id, reviewer.userId);
    await insert("review_decisions", {
      panel_member_id: seat.id,
      decision: "approved",
    });
    await createGuideReviewCase(reviewCase.id, revision.id);

    const res = await app.request(
      `/profiles/${username}`,
      auth(reviewer.token),
      env
    );

    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "GET", "/profiles/{username}");
    const { activity: rows } = (await res.json()) as {
      activity: Array<{
        content_kind: string;
        base_slug: string | null;
      }>;
    };
    const row = rows.find((r) => r.content_kind === "review");
    expect(row?.base_slug).toBe(base.slug);
  });
});

describe("PATCH /me", () => {
  it("updates the caller's profile", async () => {
    const { token } = await makeUser();

    const res = await app.request(
      "/me",
      jsonAuth(token, "PATCH", { display_name: "Tony" }),
      env
    );

    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "PATCH", "/me");
    const body = (await res.json()) as {
      profile: { display_name: string | null };
    };
    expect(body.profile.display_name).toBe("Tony");
  });

  it("409s when the username is already taken", async () => {
    const { userId: takenId } = await makeUser();
    const taken = await getUsername(takenId);
    const { token } = await makeUser();

    const res = await app.request(
      "/me",
      jsonAuth(token, "PATCH", { username: taken }),
      env
    );

    expect(res.status).toBe(409);
    await expectToMatchSpec(res, "PATCH", "/me");
  });
});

describe("GET /profiles/{username}", () => {
  it("returns a public profile without internal fields", async () => {
    const { userId } = await makeUser();
    await grantRole(userId, "verifier");
    const username = await getUsername(userId);

    const res = await app.request(`/profiles/${username}`, {}, env);

    expect(res.status).toBe(200);
    await expectToMatchSpec(res, "GET", "/profiles/{username}");
    const body = (await res.json()) as {
      profile: { username: string };
      roles: string[];
    };
    expect(body.profile.username).toBe(username);
    expect(body.roles).toContain("verifier");
  });

  it("hides suspended profiles", async () => {
    const { userId } = await makeUser();
    const username = await getUsername(userId);
    await suspendProfile(userId);

    const res = await app.request(`/profiles/${username}`, {}, env);

    expect(res.status).toBe(404);
    await expectToMatchSpec(res, "GET", "/profiles/{username}");
  });

  it("includes subject tags on guide revision activity rows", async () => {
    const { token, userId } = await makeUser();
    const username = await getUsername(userId);
    const subject = await createSubject();
    const { revision } = await createPublishedGuide({ authorId: userId });
    await tagGuideRevision(revision.id, subject.id);

    const res = await app.request(`/profiles/${username}`, auth(token), env);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      activity: Array<{
        revision_id: string | null;
        subjects: Array<{ slug: string; name: string }>;
      }>;
    };
    const row = body.activity.find((r) => r.revision_id === revision.id);
    expect(row).toBeDefined();
    expect(row?.subjects).toEqual(
      expect.arrayContaining([{ slug: subject.slug, name: subject.name }])
    );
  });

  it("returns an empty subjects array for untagged guide revisions", async () => {
    const { token, userId } = await makeUser();
    const username = await getUsername(userId);
    const { revision } = await createPublishedGuide({ authorId: userId });

    const res = await app.request(`/profiles/${username}`, auth(token), env);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      activity: Array<{
        revision_id: string | null;
        subjects: Array<{ slug: string; name: string }>;
      }>;
    };
    const row = body.activity.find((r) => r.revision_id === revision.id);
    expect(row).toBeDefined();
    expect(row?.subjects).toEqual([]);
  });
});
