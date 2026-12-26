import type { Context } from "hono";
import { readImage } from "./drafts";
import { fields, Refused } from "./http";
import type { HonoEnv, Route } from "./http";
import { call } from "./supabase";

type Ctx = Context<HonoEnv>;

async function list(c: Ctx) {
  return c.json(
    await call(c, "community", {
      p_author: c.req.query("author"),
      p_page: Number(c.req.query("page") ?? 1),
    }),
  );
}

async function read(c: Ctx) {
  const edition = await call(c, "community_edition", {
    p_id: c.req.param("id")!,
    p_confirmed: c.req.query("confirmed") === "1",
  });

  if (!edition) throw new Refused(404, "not found");

  return c.json(edition);
}

async function edit(c: Ctx) {
  const draft = await call(c, "edition_draft", { p_id: c.req.param("id")! });
  return c.json({ draft });
}

async function verify(c: Ctx) {
  const { standards_checked } = await fields(c, {
    standards_checked: "boolean",
  });

  await call(c, "verify_edition", {
    p_id: c.req.param("id")!,
    p_standards_checked: standards_checked,
  });
  return c.body(null, 204);
}

async function preview(c: Ctx) {
  const { version } = await fields(c, { version: "number" });

  return c.json(
    await call(c, "preview_draft", {
      p_id: c.req.param("id")!,
      p_version: version,
    }),
  );
}

async function publish(c: Ctx) {
  const { version, confirmation, public_for_all } = await fields(c, {
    version: "number",
    confirmation: "string",
    public_for_all: "boolean",
  });

  return c.json({
    id: await call(c, "publish_draft", {
      p_id: c.req.param("id")!,
      p_version: version,
      p_confirmation: confirmation,
      p_public_for_all: public_for_all,
    }),
  });
}

export const community: Route[] = [
  { method: "GET", path: "/community", who: "anyone", run: list },
  { method: "GET", path: "/community/:id", who: "anyone", run: read },
  { method: "GET", path: "/community/:id/draft", run: edit },
  {
    method: "GET",
    path: "/community/:id/images/:name",
    who: "anyone",
    run: readImage,
  },
  { method: "POST", path: "/community/:id/verify", run: verify },
  { method: "POST", path: "/community/drafts/:id/preview", run: preview },
  { method: "POST", path: "/community/drafts/:id/publish", run: publish },
];
