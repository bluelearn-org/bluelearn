import { describe, it, expect, beforeEach } from "vitest";
import { admin, env, insert, jsonAuth, makeUser } from "./helpers";
import app from "../src/index";
import {
  createReviewCase,
  createReviewPanel,
  createPanelMember,
  createGuideReviewCase,
  createVerifier,
  suspendAllVerifiers,
} from "./factories/reviews";
import {
  createGuideBase,
  createGuide,
  createGuideRevision,
} from "./factories/guides";
import { createSubject, tagGuideRevision } from "./factories/subjects";

const day = 24 * 60 * 60 * 1000;

describe("Database Layer: Review Case Time Limits & Sweep", () => {
  beforeEach(async () => {
    await suspendAllVerifiers();
  });

  it("submits a review case without a time limit and assembles a panel without deadlines", async () => {
    const author = await makeUser();
    const base = await createGuideBase();
    const guide = await createGuide(base.id);
    const revision = await createGuideRevision(guide.id, {
      title: "Differential Topology",
      summary: "Advanced manifold theory",
      body: "Content goes here...",
      author_id: author.userId,
      status: "draft",
    });

    const subject = await createSubject();
    await tagGuideRevision(revision.id, subject.id);

    const { data: caseId, error } = await admin.rpc("submit_guide_revision", {
      p_revision_id: revision.id,
    });
    expect(error).toBeNull();
    expect(caseId).toBeTruthy();

    const { data: reviewCase, error: caseErr } = await admin
      .from("review_cases")
      .select("*")
      .eq("id", caseId!)
      .single();

    expect(caseErr).toBeNull();
    expect(reviewCase).toBeTruthy();
    expect(reviewCase?.time_limit).toBeNull();

    const reviewer = await createVerifier();
    const { data: panelId } = await admin
      .rpc("assemble_review_panel", { p_case_id: caseId!, p_policy_default: 3 })
      .throwOnError();
    const { data: seats } = await admin
      .from("panel_members")
      .select("member_id, expires_at")
      .eq("panel_id", panelId)
      .eq("status", "assigned")
      .throwOnError();

    expect(seats).toEqual([{ member_id: reviewer.userId, expires_at: null }]);
  });

  it("sweep_expired_review_seats prefers a fresh verifier to renewing an expired seat", async () => {
    const author = await makeUser();
    const expiredVerifier = await createVerifier();
    const replacementVerifier = await createVerifier();

    const base = await createGuideBase();
    const guide = await createGuide(base.id);
    const revision = await createGuideRevision(guide.id, {
      author_id: author.userId,
    });
    const reviewCase = await createReviewCase(author.userId, {
      status: "in_review",
      time_limit: "2 days",
    });
    const panel = await createReviewPanel(reviewCase.id, {
      target_seat_count: 1,
    });

    const now = Date.now();
    const expiredSeat = await createPanelMember(
      panel.id,
      expiredVerifier.userId,
      {
        assigned_at: new Date(now - 3 * day).toISOString(),
        expires_at: new Date(now - day).toISOString(),
        status: "assigned",
      }
    );
    await createGuideReviewCase(reviewCase.id, revision.id);

    const vote = await app.request(
      `/reviews/cases/${reviewCase.id}/decisions`,
      jsonAuth(expiredVerifier.token, "POST", { decision: "approved" }),
      env
    );

    expect(vote.status).toBe(403);
    expect(await vote.text()).toContain(
      "Your review window for this case has closed"
    );

    const { data: sweepRes, error: sweepErr } = await admin.rpc(
      "sweep_expired_review_seats"
    );
    expect(sweepErr).toBeNull();
    const sweep = sweepRes as unknown as {
      replaced_count: number;
      assigned_count: number;
      skipped: boolean;
    };
    // The RPC sweeps every eligible case, including expired seats from prior runs.
    expect(sweep?.replaced_count).toBeGreaterThanOrEqual(1);
    expect(sweep?.skipped).toBe(false);

    // Verify old seat status is replaced
    const { data: updatedOldSeat } = await admin
      .from("panel_members")
      .select("*")
      .eq("id", expiredSeat.id)
      .single();
    expect(updatedOldSeat?.status).toBe("replaced");

    // Verify new seat is assigned to the replacement verifier
    const { data: panelSeats } = await admin
      .from("panel_members")
      .select("*")
      .eq("panel_id", panel.id)
      .eq("status", "assigned");

    expect(panelSeats).toHaveLength(1);
    expect(panelSeats![0].member_id).toBe(replacementVerifier.userId);
    expect(panelSeats![0].expires_at).toBeNull();

    // Newly assigned seat should have assigned_at close to now
    const assignedTime = new Date(panelSeats![0].assigned_at).getTime();
    expect(Date.now() - assignedTime).toBeLessThan(10000);
  });

  it("sweep_expired_review_seats leaves completed seats alone after their deadline", async () => {
    const author = await makeUser();
    const panelist = await createVerifier();

    const reviewCase = await createReviewCase(author.userId, {
      status: "in_review",
      time_limit: "2 days",
    });
    const panel = await createReviewPanel(reviewCase.id, {
      target_seat_count: 1,
    });

    const now = Date.now();
    const seat = await createPanelMember(panel.id, panelist.userId, {
      assigned_at: new Date(now - 3 * day).toISOString(),
      expires_at: new Date(now - day).toISOString(),
      status: "completed",
    });

    const { data: sweepRes, error } = await admin.rpc(
      "sweep_expired_review_seats"
    );
    expect(error).toBeNull();
    expect(sweepRes).toMatchObject({ skipped: false });

    const { data: checkSeat } = await admin
      .from("panel_members")
      .select("*")
      .eq("id", seat.id)
      .single();
    expect(checkSeat?.status).toBe("completed");
    expect(checkSeat?.expires_at).toBe(seat.expires_at);
  });

  it("sweep_expired_review_seats respects an explicit deadline beyond the case time limit", async () => {
    const author = await makeUser();
    const panelist = await createVerifier();

    const reviewCase = await createReviewCase(author.userId, {
      status: "in_review",
      time_limit: "2 days",
    });
    const panel = await createReviewPanel(reviewCase.id, {
      target_seat_count: 1,
    });

    const now = Date.now();
    const seat = await createPanelMember(panel.id, panelist.userId, {
      assigned_at: new Date(now - 3 * day).toISOString(),
      expires_at: new Date(now + day).toISOString(),
      status: "assigned",
    });

    const { data: sweepRes, error } = await admin.rpc(
      "sweep_expired_review_seats"
    );
    expect(error).toBeNull();
    expect(sweepRes).toMatchObject({ skipped: false });

    const { data: checkSeat } = await admin
      .from("panel_members")
      .select("*")
      .eq("id", seat.id)
      .single();
    expect(checkSeat?.status).toBe("assigned");
    expect(checkSeat?.assigned_at).toBe(seat.assigned_at);
    expect(checkSeat?.expires_at).toBe(seat.expires_at);
  });

  it("sweep_expired_review_seats handles pool exhaustion and backfills on subsequent sweep", async () => {
    const author = await makeUser();
    const expiredVerifier = await createVerifier();

    const reviewCase = await createReviewCase(author.userId, {
      status: "in_review",
      time_limit: "2 days",
    });
    const panel = await createReviewPanel(reviewCase.id, {
      target_seat_count: 1,
    });

    const now = Date.now();
    await createPanelMember(panel.id, expiredVerifier.userId, {
      assigned_at: new Date(now - 3 * day).toISOString(),
      expires_at: new Date(now - day).toISOString(),
      status: "assigned",
    });
    await suspendAllVerifiers();

    const { data: res1, error: err1 } = await admin.rpc(
      "sweep_expired_review_seats"
    );
    expect(err1).toBeNull();
    expect(res1).toMatchObject({ skipped: false });

    const { data: waitingSeats } = await admin
      .from("panel_members")
      .select("member_id, status")
      .eq("panel_id", panel.id)
      .throwOnError();
    expect(waitingSeats).toEqual([
      { member_id: expiredVerifier.userId, status: "replaced" },
    ]);

    const newVerifier = await createVerifier();
    const { data: res2, error: err2 } = await admin.rpc(
      "sweep_expired_review_seats"
    );
    expect(err2).toBeNull();
    expect(res2).toMatchObject({ skipped: false });

    const { data: panelSeats } = await admin
      .from("panel_members")
      .select("member_id, expires_at")
      .eq("panel_id", panel.id)
      .eq("status", "assigned")
      .throwOnError();
    expect(panelSeats).toEqual([
      { member_id: newVerifier.userId, expires_at: null },
    ]);
  });

  it("renews the oldest replaced seat when only former panelists and the author are eligible verifiers", async () => {
    const author = await createVerifier();
    const oldest = await createVerifier();
    const mostRecent = await createVerifier();
    const reviewCase = await createReviewCase(author.userId, {
      status: "in_review",
      time_limit: "2 days",
    });
    const panel = await createReviewPanel(reviewCase.id, {
      target_seat_count: 1,
    });

    const now = Date.now();
    await createPanelMember(panel.id, oldest.userId, {
      assigned_at: new Date(now - 6 * day).toISOString(),
      expires_at: new Date(now - 4 * day).toISOString(),
      status: "replaced",
    });
    await createPanelMember(panel.id, mostRecent.userId, {
      assigned_at: new Date(now - 3 * day).toISOString(),
      expires_at: new Date(now - day).toISOString(),
      status: "assigned",
    });

    const { data: sweepRes, error } = await admin.rpc(
      "sweep_expired_review_seats"
    );
    expect(error).toBeNull();
    expect(sweepRes).toMatchObject({ skipped: false });

    const { data: panelSeats } = await admin
      .from("panel_members")
      .select("member_id, expires_at")
      .eq("panel_id", panel.id)
      .eq("status", "assigned")
      .throwOnError();
    expect(panelSeats).toEqual([
      { member_id: oldest.userId, expires_at: null },
    ]);
  });

  it("does not bring a replaced verifier back on a second manual reassignment", async () => {
    const author = await makeUser();
    const first = await createVerifier();
    const second = await createVerifier();
    const alternate = await createVerifier();
    const reviewCase = await createReviewCase(author.userId, {
      status: "in_review",
    });
    const panel = await createReviewPanel(reviewCase.id, {
      target_seat_count: 2,
    });
    await createPanelMember(panel.id, first.userId);
    await createPanelMember(panel.id, second.userId);

    const { data: replacement } = await admin
      .rpc("reassign_panel_member", {
        p_panel_id: panel.id,
        p_member_id: first.userId,
      })
      .throwOnError();

    expect(replacement).toBe(alternate.userId);

    const { data: unavailable } = await admin
      .rpc("reassign_panel_member", {
        p_panel_id: panel.id,
        p_member_id: second.userId,
      })
      .throwOnError();

    expect(unavailable).toBeNull();

    const { data: seats } = await admin
      .from("panel_members")
      .select("member_id, status, expires_at")
      .eq("panel_id", panel.id)
      .throwOnError();

    expect(seats).toHaveLength(3);
    expect(seats).toEqual(
      expect.arrayContaining([
        { member_id: first.userId, status: "replaced", expires_at: null },
        { member_id: second.userId, status: "assigned", expires_at: null },
        { member_id: alternate.userId, status: "assigned", expires_at: null },
      ])
    );
  });

  it.each([
    { deadline: "no deadline", timed: false },
    { deadline: "an explicit deadline", timed: true },
  ])(
    "lets a reviewer vote after three days with $deadline and preserves it on completion",
    async ({ timed }) => {
      const author = await makeUser();
      const reviewer = await makeUser();

      const base = await createGuideBase();
      const guide = await createGuide(base.id);
      const revision = await createGuideRevision(guide.id, {
        author_id: author.userId,
      });
      const reviewCase = await createReviewCase(author.userId, {
        status: "in_review",
        time_limit: "2 days",
      });
      const panel = await createReviewPanel(reviewCase.id, {
        target_seat_count: 3,
      });

      const now = Date.now();
      const expiresAt = timed ? new Date(now + day).toISOString() : undefined;
      const seat = await createPanelMember(panel.id, reviewer.userId, {
        assigned_at: new Date(now - 3 * day).toISOString(),
        expires_at: expiresAt,
        status: "assigned",
      });
      await createGuideReviewCase(reviewCase.id, revision.id);

      expect(seat.expires_at && new Date(seat.expires_at).toISOString()).toBe(
        expiresAt ?? null
      );

      const { data: sweep } = await admin
        .rpc("sweep_expired_review_seats")
        .throwOnError();

      expect(sweep).toMatchObject({ skipped: false });

      const res1 = await app.request(
        `/reviews/cases/${reviewCase.id}`,
        { headers: { Authorization: `Bearer ${reviewer.token}` } },
        env
      );
      expect(res1.status).toBe(200);
      const body1 = (await res1.json()) as {
        viewer_seat_status: string;
        viewer_expires_at: string | null;
        panel: Array<{ member_id: string; expires_at: string | null }>;
      };
      expect(body1.viewer_expires_at).toBe(seat.expires_at);
      expect(body1.viewer_seat_status).toBe("assigned");
      expect(
        body1.panel.find((p) => p.member_id === reviewer.userId)?.expires_at
      ).toBe(seat.expires_at);

      // Submit a decision (seat becomes completed)
      const voteRes = await app.request(
        `/reviews/cases/${reviewCase.id}/decisions`,
        jsonAuth(reviewer.token, "POST", { decision: "approved" }),
        env
      );
      expect(voteRes.status).toBe(200);

      const res2 = await app.request(
        `/reviews/cases/${reviewCase.id}`,
        { headers: { Authorization: `Bearer ${reviewer.token}` } },
        env
      );
      expect(res2.status).toBe(200);
      const body2 = (await res2.json()) as {
        viewer_seat_status: string;
        viewer_expires_at: string | null;
        panel: Array<{ member_id: string; expires_at: string | null }>;
      };
      expect(body2.viewer_seat_status).toBe("completed");
      expect(body2.viewer_expires_at).toBe(body1.viewer_expires_at);
      expect(
        body2.panel.find((p) => p.member_id === reviewer.userId)?.expires_at
      ).toBe(body1.viewer_expires_at);
    }
  );

  it("lets a panelist revise their vote after 48h as long as the panel is still open", async () => {
    const author = await makeUser();
    const reviewer = await makeUser();

    const base = await createGuideBase();
    const guide = await createGuide(base.id);
    const revision = await createGuideRevision(guide.id, {
      author_id: author.userId,
    });
    const reviewCase = await createReviewCase(author.userId, {
      status: "in_review",
      time_limit: "2 days",
    });
    const panel = await createReviewPanel(reviewCase.id, {
      target_seat_count: 3,
    });

    const now = Date.now();
    const seat = await createPanelMember(panel.id, reviewer.userId, {
      assigned_at: new Date(now - 3 * day).toISOString(),
      expires_at: new Date(now - day).toISOString(),
      status: "completed",
    });
    await insert("review_decisions", {
      panel_member_id: seat.id,
      decision: "approved",
    });
    await createGuideReviewCase(reviewCase.id, revision.id);

    // Revise vote after 3 days (>48h)
    const res = await app.request(
      `/reviews/cases/${reviewCase.id}/decisions`,
      jsonAuth(reviewer.token, "POST", {
        decision: "rejected",
        notes: "Found an error upon second look.",
        reasons: ["factual_error"],
      }),
      env
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      decision: { decision: string; reasons: string[] };
    };
    expect(body.decision.decision).toBe("rejected");
    expect(body.decision.reasons).toEqual(["factual_error"]);
  });
});
