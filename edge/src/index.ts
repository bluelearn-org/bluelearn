import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
import { account } from "./account";
import { catalogue, refreshLists } from "./catalogue";
import { refuse, Refused } from "./http";
import type { HonoEnv } from "./http";
import { LINKS, REVISION } from "./links";
import { reviewEntry, reviewPage } from "./review";
import { readSettings } from "./settings";
import type { Env } from "./settings";

type Traffic = "public" | "private" | "page";

const LONGEST_ADDRESS = 2048;

function traffic(c: Context): Traffic {
  if (/^\/account(\/|$)/.test(c.req.path)) return "private";

  return /^\/api(\/|$)/.test(c.req.path) ? "public" : "page";
}

// The line names the route pattern, never the address, the reader or a slug.
const record: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const id = crypto.randomUUID();
  const start = Date.now();
  await next();

  // A Worker's clock moves only while it waits, so the total leaves out most
  // of the processor time.
  const ms = Date.now() - start;
  const { store, upstream } = c.var;
  const timing = [`total;dur=${ms}`];

  if (store !== undefined) timing.push(`store;dur=${store}`);
  if (upstream !== undefined) timing.push(`upstream;dur=${upstream}`);

  c.header("Server-Timing", timing.join(", "));
  c.header("X-Request-Id", id);
  c.header("X-Content-Type-Options", "nosniff");
  console.log(
    JSON.stringify({
      id,
      traffic: traffic(c),
      method: c.req.method,
      route: routePath(c, -1),
      status: c.res.status,
      failure: c.var.failure,
      ms,
      store,
      upstream,
    }),
  );
};

const publicAnswer: MiddlewareHandler<HonoEnv> = async (c, next) => {
  await next();

  if (!c.res.headers.has("Cache-Control"))
    c.header("Cache-Control", "no-store");
};

const privateAnswer: MiddlewareHandler<HonoEnv> = async (c, next) => {
  await next();
  c.header("Cache-Control", "private, no-store");
  c.header("X-Robots-Tag", "noindex");
  c.header("Referrer-Policy", "strict-origin");
};

const configured: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const settings = readSettings(c.env);

  if (!settings) return refuse(c, 503, "this site is not configured");
  if (new URL(c.req.url).origin !== settings.site)
    return refuse(c, 421, "this address does not serve Bluelearn");
  if (c.req.url.length > LONGEST_ADDRESS)
    return refuse(c, 414, "address too long");

  if (/%(?:2f|5c)/i.test(new URL(c.req.url).pathname))
    return refuse(c, 404, "not found");

  c.set("settings", settings);
  await next();
};

// The address of a shared map can hold the token of its link. The policy is not
// "no-referrer", because a browser then sends writes with the origin "null".
async function openMaps(c: Context<HonoEnv>) {
  const page = await c.env.ASSETS.fetch(c.req.raw);

  if (c.req.query("share") === undefined && c.req.query("shared") === undefined)
    return page;

  const answer = new Response(page.body, page);

  answer.headers.set("Cache-Control", "private, no-store");
  answer.headers.set("X-Robots-Tag", "noindex");
  answer.headers.set("Referrer-Policy", "strict-origin");
  return answer;
}

const app = new Hono<HonoEnv>()
  .use(record)
  .use("/api/*", publicAnswer, configured)
  .use("/account/*", privateAnswer, configured)
  .use(`${REVISION}/*`, configured)
  .route("/api", catalogue)
  .get("/account/review-entry", reviewEntry)
  .route("/account", account);

app.on("ALL", ["/maps", "/maps/"], openMaps);
app.get("/review", privateAnswer, configured, reviewPage);
app.get("/review/", privateAnswer, configured, reviewPage);

for (const [path, open] of Object.entries(LINKS))
  app.get(path, open).get(`${path}/`, open);

app.notFound((c) =>
  traffic(c) === "page"
    ? c.text("Not found", 404)
    : refuse(c, 404, "not found"),
);

app.onError((error, c) => {
  if (error instanceof Refused) return refuse(c, error.status, error.message);

  c.set("failure", "internal");

  return refuse(c, 500, "internal error");
});

export default {
  fetch: app.fetch,
  scheduled: (_event, env) => refreshLists(env),
} satisfies ExportedHandler<Env>;
