import type { Context } from "hono";
import { fields, readObject, Refused, segment } from "./http";
import type { HonoEnv, Route } from "./http";
import { call } from "./supabase";

type Ctx = Context<HonoEnv>;

const BOARD_LIMIT = 2 * 1024 * 1024;
const SHELF_LIMIT = 16 * 1024;
const PAGE = 20;

const done = (c: Ctx) => c.body(null, 204);

const summary = ({
  node_count,
  ...map
}: {
  id: string;
  name: string;
  node_count: number;
  version: number;
  updated_at: string;
}) => ({ ...map, count: node_count });

async function boards(c: Ctx) {
  return c.json((await call(c, "my_boards", null)).map(summary));
}

async function board(c: Ctx) {
  const [map] = await call(c, "my_board", { p_id: c.req.param("id")! });

  if (!map) throw new Refused(404, "not found");

  const { id, name, version, board } = map;

  return c.json({ id, name, version, board });
}

async function createBoard(c: Ctx) {
  const { name, board } = await fields(c, { name: "string", board: "object" });
  const [map] = await call(c, "save_board", {
    p_id: crypto.randomUUID(),
    p_version: 0,
    p_name: name,
    p_board: board,
  });

  return c.json(summary(map), 201);
}

async function updateBoard(c: Ctx) {
  const { version, name, board } = await fields(
    c,
    { version: "number" },
    { name: "string", board: "object" },
  );

  // The database creates a map at version 0. An update names a saved one.
  if (version < 1) throw new Refused(422, "invalid input");

  const [map] = await call(c, "save_board", {
    p_id: c.req.param("id")!,
    p_version: version,
    p_name: name,
    p_board: board,
  });

  return c.json(summary(map));
}

async function deleteBoard(c: Ctx) {
  const { version } = await fields(c, { version: "number" });

  await call(c, "delete_board", {
    p_id: c.req.param("id")!,
    p_version: version,
  });

  return done(c);
}

async function shelf(c: Ctx) {
  const [{ saved, history, enabled, epoch, version }] = await call(
    c,
    "my_shelf",
    {},
  );

  return c.json({ saved, history, rememberHistory: enabled, epoch, version });
}

async function savePlace(c: Ctx) {
  return c.json(await call(c, "save_place", { p_item: await readObject(c) }));
}

async function removePlace(c: Ctx) {
  const { id } = await fields(c, { id: "number" });

  await call(c, "remove_place", { p_id: id });

  return done(c);
}

async function setPreference(c: Ctx) {
  const { enabled, epoch } = await fields(c, {
    enabled: "boolean",
    epoch: "number",
  });
  const [preference] = await call(c, "set_history_consent", {
    p_enabled: enabled,
    p_epoch: epoch,
  });

  return c.json(preference.epoch);
}

async function visit(c: Ctx) {
  const { epoch, item } = await fields(c, { epoch: "number", item: "object" });

  await call(c, "record_visit", { p_epoch: epoch, p_item: item });

  return done(c);
}

async function forget(c: Ctx) {
  const { action, version, id } = await fields(
    c,
    { action: "string", version: "number" },
    { id: "number" },
  );

  // Without an id the database clears everything, so a removal must name one.
  if (action !== (id === undefined ? "clear" : "remove"))
    throw new Refused(422, "invalid input");

  const [next] = await call(c, "clear_history", {
    p_version: version,
    p_id: id,
  });

  return c.json([next.version, next.epoch]);
}

async function follows(c: Ctx) {
  return c.json(await call(c, "my_follows", null));
}

const setFollow =
  (name: "follow_subject" | "unfollow_subject") => async (c: Ctx) => {
    await call(c, name, { p_slug: c.req.param("slug")! });

    return done(c);
  };

async function profile(c: Ctx) {
  const [account] = await call(c, "my_profile", null);

  if (!account) throw new Refused(404, "not found");

  const {
    username,
    display_name,
    bio,
    created_at,
    updated_at,
    roles,
    ...stats
  } = account;

  return c.json({
    profile: { username, display_name, bio, created_at, updated_at },
    roles,
    stats,
  });
}

async function updateProfile(c: Ctx) {
  const { expected_updated_at, ...changes } = await fields(
    c,
    { expected_updated_at: "string" },
    { username: "string", display_name: "string|null", bio: "string|null" },
  );
  const [saved] = await call(c, "save_profile", {
    p_expected: expected_updated_at,
    p_changes: changes,
  });

  return c.json(saved);
}

async function birthDate(c: Ctx) {
  const [account] = await call(c, "my_account", null);

  if (!account) throw new Refused(404, "not found");

  const { date_of_birth, updated_at } = account;

  return c.json({ date_of_birth, updated_at });
}

async function updateBirthDate(c: Ctx) {
  const { date_of_birth, expected_updated_at } = await fields(c, {
    date_of_birth: "string|null",
    expected_updated_at: "string|null",
  });

  // PostgreSQL also reads words such as "yesterday" as a date.
  if (date_of_birth !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date_of_birth))
    throw new Refused(422, "invalid input");

  const updated_at = await call(c, "save_birth_date", {
    p_date: date_of_birth,
    p_expected: expected_updated_at,
  });

  return c.json({ date_of_birth, updated_at });
}

async function activity(c: Ctx) {
  const { before, id, kind } = c.req.query();
  const given = [before, id, kind].filter(Boolean).length;

  if (given % 3) throw new Refused(422, "invalid input");

  const items = await call(
    c,
    "my_activity",
    given ? { p_before: before, p_id: id, p_kind: kind } : {},
  );

  return c.json({ items: items.slice(0, PAGE), more: items.length > PAGE });
}

const map = "/boards/:id";
const subject = `/follows/:slug${segment}`;
const birth = "/profile/date-of-birth";
const history = "/shelf/history";

export const personal: Route[] = [
  { method: "GET", path: "/boards", run: boards },
  { method: "POST", path: "/boards", limit: BOARD_LIMIT, run: createBoard },
  { method: "GET", path: map, run: board },
  { method: "PATCH", path: map, limit: BOARD_LIMIT, run: updateBoard },
  { method: "DELETE", path: map, run: deleteBoard },
  { method: "GET", path: "/shelf", run: shelf },
  { method: "PUT", path: "/shelf", limit: SHELF_LIMIT, run: savePlace },
  { method: "DELETE", path: "/shelf", run: removePlace },
  { method: "PUT", path: "/shelf/preference", run: setPreference },
  { method: "PUT", path: history, limit: SHELF_LIMIT, run: visit },
  { method: "DELETE", path: history, run: forget },
  { method: "GET", path: "/follows", run: follows },
  { method: "PUT", path: subject, run: setFollow("follow_subject") },
  { method: "DELETE", path: subject, run: setFollow("unfollow_subject") },
  { method: "GET", path: "/profile", run: profile },
  { method: "PATCH", path: "/profile", run: updateProfile },
  { method: "GET", path: birth, run: birthDate },
  { method: "PATCH", path: birth, run: updateBirthDate },
  { method: "GET", path: "/profile/activity", run: activity },
];
