import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Database } from "./database";
import { ask, hasType, Refused } from "./http";
import type { HonoEnv } from "./http";

type Functions = Database["app_api"]["Functions"];
type Args<Name extends keyof Functions> = [Functions[Name]["Args"]] extends [
  never,
]
  ? null
  : Functions[Name]["Args"];

export type Grant = {
  access_token: string;
  refresh_token: string;
  user: { id: string; email?: string };
};

export const PASSWORD_GRANT = "/token?grant_type=password";

const UNAVAILABLE = "the account service is unavailable";

const MAX_AGE = 14 * 24 * 60 * 60;
// Renew early, so a token does not expire on its way to the database.
const EARLY_SECONDS = 30;

const ENDED = ["session_not_found", "session_expired", "bad_jwt"];

function service(c: Context<HonoEnv>) {
  const { account } = c.var.settings;

  if (!account) throw new Refused(503, UNAVAILABLE);

  return account;
}

type Content = { body?: BodyInit; type?: string };

const asJson = (value: unknown): Content =>
  value === undefined
    ? {}
    : { body: JSON.stringify(value), type: "application/json" };

async function request(
  c: Context<HonoEnv>,
  path: string,
  method: string,
  { body, type }: Content,
  token?: string,
  unavailable = UNAVAILABLE,
) {
  const { url, key } = service(c);
  const headers = new Headers({ apikey: key });

  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (type) headers.set("Content-Type", type);
  if (path.startsWith("/rest/")) headers.set("Content-Profile", "app_api");

  const answer = await ask(c, url + path, { method, headers, body });

  if (!answer) throw new Refused(502, unavailable);

  // The session ended elsewhere. A signed-out reader may still read public work.
  if (answer.status === 401 && token && token === c.var.token) {
    dropSession(c);
    c.set("token", undefined);

    if (c.var.isPublic) {
      await answer.body?.cancel();

      return request(c, path, method, { body, type }, undefined, unavailable);
    }
  }

  return answer;
}

async function readBody(answer: Response) {
  if (hasType(answer, "application/json")) return answer.json<any>();

  await answer.body?.cancel();
  return null;
}

// Supabase counts these requests by address, and all of ours come from one. So
// each visitor gets a limit here, or one could use up the share of everyone.
async function checkVisitor(c: Context<HonoEnv>, path: string) {
  const address = c.req.header("CF-Connecting-IP") ?? "unknown";
  // One home or phone holds a whole IPv6 block, which is the first four groups.
  // "::" stands for as many zero groups as are missing.
  const [start = "", end] = address.split("::");
  const groups = start.split(":");

  if (end !== undefined)
    while (groups.length + end.split(":").length < 8) groups.push("0");

  const key = address.includes(":")
    ? [...groups, ...(end?.split(":") ?? [])].slice(0, 4).join(":")
    : address;
  const limits = [c.env.AUTH_LIMIT];

  if (path === PASSWORD_GRANT) limits.push(c.env.PASSWORD_LIMIT);

  for (const limit of limits)
    if (!(await limit.limit({ key })).success)
      throw new Refused(429, "too many attempts");
}

// Calls Supabase Auth. Its messages can hold internal detail, so the browser
// only sees our own wording.
export async function auth<T = null>(
  c: Context<HonoEnv>,
  path: string,
  {
    method = "POST",
    body,
    token,
  }: { method?: string; body?: unknown; token?: string } = {},
): Promise<T> {
  // A step with a token follows one that was counted. Stopping it halfway could
  // leave a used link without a new password, or an old session open.
  if (!token) await checkVisitor(c, path);

  const answer = await request(
    c,
    `/auth/v1${path}`,
    method,
    asJson(body),
    token,
  );
  const json = await readBody(answer);
  const code: string = json?.error_code ?? "";

  if (answer.ok) return json;
  if (answer.status === 429) throw new Refused(429, "too many attempts", code);
  if (answer.status >= 500) throw new Refused(502, UNAVAILABLE);
  if (ENDED.includes(code)) throw new Refused(401, "sign in required");
  if (code === "same_password") throw new Refused(409, "conflict");

  throw new Refused(422, "invalid input", code);
}

function refusal(
  c: Context<HonoEnv>,
  status: number,
  code = "",
  unavailable = UNAVAILABLE,
) {
  // Class 22 is a value PostgreSQL cannot read; 23514 is a broken rule.
  if (code.startsWith("22") || code === "23514")
    return new Refused(422, "invalid input");
  if (status === 401) return new Refused(401, "sign in required");
  if (status === 403) return new Refused(403, "not permitted");
  // PostgREST also answers 404 for a function that does not exist.
  if (code === "PT404") return new Refused(404, "not found");
  if (status === 409) return new Refused(409, "conflict");
  if (status === 412) return new Refused(412, "record changed");

  c.set("failure", `database: ${code || status}`);
  return new Refused(502, unavailable);
}

// Calls one database function as the signed-in reader, or as nobody. The
// function owns every permission check.
export async function call<Name extends keyof Functions & string>(
  c: Context<HonoEnv>,
  name: Name,
  args: Args<Name>,
  token = c.var.token,
): Promise<Functions[Name]["Returns"]> {
  const answer = await request(
    c,
    `/rest/v1/rpc/${name}`,
    "POST",
    asJson(args ?? {}),
    token,
  );
  const json = await readBody(answer);

  if (answer.ok) return json;

  throw refusal(c, answer.status, json?.code);
}

// Passes the answer of a public function to the reader as it is. A guide can
// be long, and a Worker that reads it pays for every byte.
export async function relay<Name extends keyof Functions & string>(
  c: Context<HonoEnv>,
  name: Name,
  args: Args<Name>,
  unavailable: string,
) {
  const answer = await request(
    c,
    `/rest/v1/rpc/${name}`,
    "POST",
    asJson(args),
    undefined,
    unavailable,
  );

  if (answer.ok)
    return c.newResponse(answer.body, 200, {
      "Content-Type": "application/json",
    });

  const json = await readBody(answer);

  throw refusal(c, answer.status, json?.code, unavailable);
}

// Asks for stored files as the signed-in reader, or as nobody. The policies of
// the bucket decide, as the functions do for the database.
export const files = (
  c: Context<HonoEnv>,
  path: string,
  method = "GET",
  body?: BodyInit,
  type?: string,
) =>
  request(
    c,
    `/storage/v1/object/${path}`,
    method,
    { body, type },
    c.var.token,
  );

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

// Storage names the type that the uploader gave, so anything else stays here.
export async function passImage(
  c: Context<HonoEnv>,
  answer: Response,
  headers?: Record<string, string>,
) {
  const type = IMAGE_TYPES.find((one) => hasType(answer, one));

  if (!answer.ok || !type) {
    await answer.body?.cancel();
    c.set("failure", `storage: ${answer.status}`);
    throw new Refused(502, UNAVAILABLE);
  }

  return c.newResponse(answer.body, 200, { ...headers, "Content-Type": type });
}

// The images of the first site are public files. This sends neither the reader
// nor a key, so it can only show what the address shows to everyone.
export async function readOldImage(c: Context<HonoEnv>) {
  if (new URL(c.req.url).search) throw new Refused(400, "unknown search setting");

  const key = `uploads/${c.req.param("name")!}`;

  if (!(await call(c, "public_image", { p_key: key })))
    throw new Refused(404, "not found");

  const address = `${service(c).url}/storage/v1/object/public/media/${key}`;
  const answer = await ask(c, address, { method: "GET" });

  if (!answer) throw new Refused(502, UNAVAILABLE);

  return passImage(c, answer, { "Cache-Control": "public, max-age=604800" });
}

const cookieOptions = (c: Context<HonoEnv>) => ({
  path: "/account",
  secure: c.var.settings.site.startsWith("https:"),
});

export function keepSession(c: Context<HonoEnv>, grant: Grant) {
  setCookie(
    c,
    service(c).cookie,
    `${grant.access_token}~${grant.refresh_token}`,
    {
      ...cookieOptions(c),
      httpOnly: true,
      sameSite: "Lax",
      maxAge: MAX_AGE,
    },
  );
}

export function dropSession(c: Context<HonoEnv>) {
  deleteCookie(c, service(c).cookie, cookieOptions(c));
  deleteCookie(c, service(c).cookie, { ...cookieOptions(c), path: "/review" });
}

// The refresh cookie stays on /account. Only the short-lived access token
// accompanies a review document request; the database checks it each time.
export function allowReviewPage(c: Context<HonoEnv>) {
  const access = c.var.token!;
  setCookie(c, service(c).cookie, access, {
    ...cookieOptions(c),
    path: "/review",
    httpOnly: true,
    sameSite: "Lax",
    maxAge: Math.max(0, claims(access)!.exp - Math.ceil(Date.now() / 1000) - EARLY_SECONDS),
  });
}

// This only names the reader and the renewal time. Supabase checks the
// signature before it answers anything.
function claims(token: string) {
  try {
    const part = token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const { sub, exp } = JSON.parse(atob(part));

    if (typeof sub === "string" && typeof exp === "number") return { sub, exp };
  } catch {
    // This Worker did not write the cookie.
  }
}

// Sets the reader for this request. Returns false when nobody is signed in.
export async function openSession(c: Context<HonoEnv>) {
  const { account } = c.var.settings;
  const cookie = account && getCookie(c, account.cookie);

  if (!cookie) return false;

  const [access = "", refresh = ""] = cookie.split("~");
  const reader = claims(access);

  if (!reader || !refresh) {
    dropSession(c);
    return false;
  }

  let token = access;

  if (reader.exp - EARLY_SECONDS < Date.now() / 1000) {
    try {
      const grant = await auth<Grant>(c, "/token?grant_type=refresh_token", {
        body: { refresh_token: refresh },
      });

      token = grant.access_token;
      keepSession(c, grant);
    } catch (error) {
      // An outage is not a sign-out. Only a refused token ends the session.
      if (
        !(error instanceof Refused) ||
        (error.status !== 401 && error.status !== 422)
      )
        throw error;

      dropSession(c);
      return false;
    }
  }

  c.set("token", token);
  c.set("reader", reader.sub);
  return true;
}
