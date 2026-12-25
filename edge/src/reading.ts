import type { Context } from "hono";
import { fields, Refused } from "./http";
import type { HonoEnv, Route } from "./http";
import { call } from "./supabase";

type Ctx = Context<HonoEnv>;

const done = (c: Ctx) => c.body(null, 204);

const guides = async (c: Ctx) => c.json(await call(c, "reader_guides", null));

async function guide(c: Ctx) {
  const { slug, variant, guide_id, edition } = c.req.query();

  if (!slug) throw new Refused(422, "invalid input");

  return c.json(
    await call(c, "reader_guide", {
      p_slug: slug,
      p_variant: variant ?? null,
      p_variation_id: guide_id ?? null,
      p_edition_id: edition ?? null,
    }),
  );
}

const edition = (c: Ctx) => ({
  p_variation_id: c.req.param("guide")!,
  p_edition_id: c.req.param("revision")!,
});

const access = async (c: Ctx) =>
  c.json(await call(c, "reader_status", edition(c)));

async function confirm(c: Ctx) {
  const { confirmed } = await fields(c, { confirmed: "boolean" });

  if (!confirmed) throw new Refused(422, "invalid input");

  return c.json(
    await call(c, "reader_status", { ...edition(c), p_confirmed: true }),
  );
}

async function vote(c: Ctx) {
  const input = await fields(
    c,
    { direction: "string" },
    {
      reason: "string|null",
      note: "string|null",
      confirmed: "boolean",
      expected_updated_at: "string|null",
    },
  );

  return c.json(
    await call(c, "vote", {
      ...edition(c),
      p_direction: input.direction,
      p_reason: input.reason ?? null,
      p_note: input.note ?? null,
      p_confirmed: input.confirmed ?? false,
      p_expected: input.expected_updated_at ?? null,
    }),
  );
}

async function retract(c: Ctx) {
  const input = await fields(
    c,
    { expected_updated_at: "string" },
    { confirmed: "boolean" },
  );

  return c.json(
    await call(c, "vote", {
      ...edition(c),
      p_direction: null,
      p_reason: null,
      p_note: null,
      p_confirmed: input.confirmed ?? false,
      p_expected: input.expected_updated_at,
    }),
  );
}

async function notices(c: Ctx) {
  const { filter = "all", category, before, before_id } = c.req.query();

  if (filter !== "all" && filter !== "unread")
    throw new Refused(422, "invalid input");

  return c.json(
    await call(c, "my_notices", {
      p_unread: filter === "unread",
      p_category: category ?? null,
      p_before: before ?? null,
      p_before_id: before_id ?? null,
    }),
  );
}

const unread = async (c: Ctx) =>
  c.json({ count: await call(c, "my_unread_count", null) });

async function markRead(c: Ctx) {
  const { occurred_at } = await fields(c, { occurred_at: "string" });

  await call(c, "read_notice", {
    p_id: c.req.param("id")!,
    p_occurred_at: occurred_at,
  });
  return done(c);
}

async function markAllRead(c: Ctx) {
  const { through, category = null } = await fields(
    c,
    { through: "string" },
    { category: "string|null" },
  );

  await call(c, "read_notices", { p_through: through, p_category: category });
  return done(c);
}

const preferences = async (c: Ctx) =>
  c.json(await call(c, "my_notice_preferences", null));

async function setPreference(c: Ctx) {
  const { enabled } = await fields(c, { enabled: "boolean" });

  await call(c, "set_notice_preference", {
    p_type: c.req.param("kind")!,
    p_enabled: enabled,
  });
  return done(c);
}

const requests = async (c: Ctx) => c.json(await call(c, "request_board", null));

async function createRequest(c: Ctx) {
  const { title, summary } = await fields(c, {
    title: "string",
    summary: "string",
  });
  const id = await call(c, "create_request", {
    p_title: title,
    p_summary: summary,
  });

  return c.json({ id }, 201);
}

async function chooseAnswer(c: Ctx) {
  const { edition_id } = await fields(c, { edition_id: "string" });

  await call(c, "choose_answer", {
    p_request_id: c.req.param("id")!,
    p_edition_id: edition_id,
  });
  return done(c);
}

export const reading: Route[] = [
  { method: "GET", path: "/reader/guides", who: "anyone", run: guides },
  { method: "GET", path: "/reader", who: "anyone", run: guide },
  { method: "GET", path: "/reader/:guide/:revision", run: access },
  { method: "POST", path: "/reader/:guide/:revision", run: confirm },
  { method: "PUT", path: "/reader/:guide/:revision/vote", run: vote },
  { method: "DELETE", path: "/reader/:guide/:revision/vote", run: retract },
  { method: "GET", path: "/notices", run: notices },
  { method: "GET", path: "/notices/unread-count", run: unread },
  { method: "POST", path: "/notices/read-all", run: markAllRead },
  { method: "GET", path: "/notices/preferences", run: preferences },
  { method: "PUT", path: "/notices/preferences/:kind", run: setPreference },
  { method: "POST", path: "/notices/:id/read", run: markRead },
  { method: "GET", path: "/requests", run: requests },
  { method: "POST", path: "/requests", run: createRequest },
  { method: "POST", path: "/requests/:id/resolve", run: chooseAnswer },
];
