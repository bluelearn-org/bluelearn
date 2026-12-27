import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { fields, Refused } from "./http";
import type { HonoEnv, Route } from "./http";
import { allowReviewPage, call, openSession } from "./supabase";

type Ctx = Context<HonoEnv>;

// The document itself is private. Each RPC also checks the current actor in
// the database, including when a role changes after the page has loaded.
async function requireReviewer(c: Ctx) {
  const [account] = await call(c, "my_account", null);
  if (
    account?.status !== "active" ||
    !account.roles.some((role) => role === "verifier" || role === "admin")
  )
    throw new Refused(403, "not permitted");

}

// A direct visit may need a session refresh. Preserve only the case ID.
export async function reviewEntry(c: Ctx) {
  if (!(await openSession(c))) throw new Refused(401, "sign in required");
  await requireReviewer(c);
  allowReviewPage(c);
  return c.redirect("/review/" + caseQuery(c));
}

function caseQuery(c: Ctx) {
  const id = c.req.query("id");
  return id ? "?id=" + encodeURIComponent(id) : "";
}

export async function reviewPage(c: Ctx) {
  const { account } = c.var.settings;
  const token = account && getCookie(c, account.cookie);
  if (!token) return c.redirect("/account/review-entry" + caseQuery(c));
  c.set("token", token);
  await requireReviewer(c);
  const page = await c.env.ASSETS.fetch(c.req.raw);
  return new Response(page.body, page);
}

const placement = { prerequisites: "strings", next: "strings" } as const;

async function submit(c: Ctx) {
  const data = await fields(c, {
    ...placement,
    version: "number",
    confirmation: "string",
    public_for_all: "boolean",
    standards_checked: "boolean",
  });
  const id = await call(c, "submit_draft", {
    p_id: c.req.param("id")!,
    p_version: data.version,
    p_confirmation: data.confirmation,
    p_public_for_all: data.public_for_all,
    p_standards_checked: data.standards_checked,
    p_prerequisites: data.prerequisites,
    p_next: data.next,
  });
  return c.json({ id });
}

async function detail(c: Ctx) {
  const item = await call(c, "review_detail", { p_id: c.req.param("id")! });
  if (!item) throw new Refused(404, "not found");
  return c.json(item);
}

async function claim(c: Ctx) {
  await call(c, "claim_review", { p_id: c.req.param("id")! });
  return c.body(null, 204);
}

async function decide(c: Ctx) {
  const data = await fields(c, {
    ...placement,
    decision: "string",
    note: "string",
  });
  await call(c, "decide_review", {
    p_id: c.req.param("id")!,
    p_decision: data.decision,
    p_note: data.note,
    p_prerequisites: data.prerequisites,
    p_next: data.next,
  });
  return c.body(null, 204);
}

export const review: Route[] = [
  { method: "POST", path: "/community/drafts/:id/submit", run: submit },
  { method: "GET", path: "/submissions", run: async (c) => c.json(await call(c, "my_submissions", null)) },
  { method: "GET", path: "/review", run: async (c) => c.json(await call(c, "review_queue", null)) },
  { method: "GET", path: "/review/:id", run: detail },
  { method: "POST", path: "/review/:id/claim", run: claim },
  { method: "POST", path: "/review/:id/decision", run: decide },
];
