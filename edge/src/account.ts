import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { community } from "./community";
import { drafts } from "./drafts";
import { methodNotAllowed, refuse } from "./http";
import type { HonoEnv, Route } from "./http";
import { identity } from "./identity";
import { personal } from "./personal";
import { reading } from "./reading";
import { review } from "./review";
import { sharingRoutes } from "./sharing";
import { openSession } from "./supabase";

// The operations of api/openapi.yaml. These lists say who may ask; the
// database decides who may do what.
const ROUTES: Route[] = [
  ...identity,
  ...drafts,
  ...community,
  ...personal,
  ...reading,
  ...sharingRoutes,
  ...review,
];

const DEFAULT_LIMIT = 8 * 1024;

// Browsers send Origin with every write, so a write without it is refused.
const sameOrigin: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const reading = c.req.method === "GET" || c.req.method === "HEAD";
  const origin = c.req.header("Origin") ?? (reading && c.var.settings.site);
  const from = c.req.header("Sec-Fetch-Site") ?? "same-origin";

  if (
    c.req.header("X-Bluelearn") !== "1" ||
    origin !== c.var.settings.site ||
    from !== "same-origin"
  )
    return refuse(c, 403, "not permitted here");

  await next();
};

// The page names the account it shows, so a tab that still shows the previous
// account cannot write to the next one.
function admit(rule: Route["who"]): MiddlewareHandler<HonoEnv> {
  return async (c, next) => {
    const who = typeof rule === "function" ? rule(c) : rule;
    const signedIn = await openSession(c);
    const shown = c.req.header("X-Bluelearn-User") === c.var.reader;

    if (who !== "anyone" && !(signedIn && (shown || who === "session")))
      return refuse(c, 401, "sign in required");

    c.set("isPublic", who === "anyone");
    await next();
  };
}

export const account = new Hono<HonoEnv>();

for (const { method, path, who, limit, run } of ROUTES)
  account.on(
    method,
    path,
    sameOrigin,
    admit(who),
    bodyLimit({
      maxSize: limit ?? DEFAULT_LIMIT,
      onError: (c) => refuse(c, 413, "request too large"),
    }),
    run,
  );

for (const path of new Set(ROUTES.map((route) => route.path))) {
  const methods = ROUTES.filter((route) => route.path === path).map(
    (route) => route.method,
  );

  account.all(path, (c) => methodNotAllowed(c, methods));
}
