import type { Context } from "hono";
import { fields, Refused } from "./http";
import type { HonoEnv, Route } from "./http";
import { address } from "./identity";
import { call } from "./supabase";

type Ctx = Context<HonoEnv>;

const ACTIONS = ["enable", "rotate", "revoke"];

const done = (c: Ctx) => c.body(null, 204);

async function sharing(c: Ctx) {
  const state = await call(c, "board_sharing", { p_id: c.req.param("id")! });

  if (!state) throw new Refused(404, "not found");

  return c.json(state);
}

async function changeLink(c: Ctx) {
  const { action } = await fields(c, { action: "string" });

  if (!ACTIONS.includes(action)) throw new Refused(422, "invalid input");

  return c.json(
    await call(c, "change_board_link", {
      p_id: c.req.param("id")!,
      p_action: action,
    }),
  );
}

async function invite(c: Ctx) {
  const { account_id, email } = await fields(
    c,
    {},
    { account_id: "string", email: "string" },
  );

  if ((account_id === undefined) === (email === undefined))
    throw new Refused(422, "invalid input");

  await call(c, "invite_board", {
    p_id: c.req.param("id")!,
    ...(email === undefined
      ? { p_account_id: account_id }
      : { p_email: address(email) }),
  });
  return done(c);
}

async function removeInvite(c: Ctx) {
  await call(c, "remove_board_invite", {
    p_id: c.req.param("id")!,
    p_invite: c.req.param("invite")!,
  });
  return done(c);
}

async function people(c: Ctx) {
  return c.json(
    await call(c, "search_people", { p_q: c.req.query("q") ?? "" }),
  );
}

// A wrong address, a revoked link and a missing invitation all get the same
// answer, so it does not show which maps exist.
async function readShared(c: Ctx, key: { p_id: string } | { p_token: string }) {
  let map;

  try {
    map = await call(c, "shared_board", key);
  } catch (error) {
    // The database cannot read this id or token, so it names no map.
    if (!(error instanceof Refused) || error.status !== 422) throw error;
  }

  if (!map) throw new Refused(404, "not found");

  return c.json(map);
}

const linkToken = (c: Ctx) => c.req.query("share");

async function shared(c: Ctx) {
  const token = linkToken(c);

  return token === undefined
    ? c.json(await call(c, "shared_boards", null))
    : readShared(c, { p_token: token });
}

export const sharingRoutes: Route[] = [
  { method: "GET", path: "/boards/:id/share", run: sharing },
  { method: "POST", path: "/boards/:id/share", run: changeLink },
  { method: "POST", path: "/boards/:id/invites", run: invite },
  { method: "DELETE", path: "/boards/:id/invites/:invite", run: removeInvite },
  { method: "GET", path: "/people", run: people },
  {
    method: "GET",
    path: "/shared",
    // Only a link opens a map without an account.
    who: (c) => (linkToken(c) === undefined ? "account" : "anyone"),
    run: shared,
  },
  {
    method: "GET",
    path: "/shared/:id",
    run: (c) => readShared(c, { p_id: c.req.param("id")! }),
  },
];
