import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Json } from "./database.types";
import type { Env, Settings } from "./settings";

type UpstreamFailure =
  | "timeout"
  | "unreachable"
  | "redirect"
  | "unexpected_response"
  | "internal"
  | "sign-out"
  | "email limit"
  | `catalogue: ${string}`
  | `database: ${string}`
  | `storage: ${string}`;

export type HonoEnv = {
  Bindings: Env;
  Variables: {
    settings: Settings;
    // The signed-in reader and the token that proves it.
    reader?: string;
    token?: string;
    // A signed-out reader may ask this too.
    isPublic?: boolean;
    failure?: UpstreamFailure;
    // Milliseconds that this request waited for the store and for a service.
    store?: number;
    upstream?: number;
  };
};

// The origin check rejects encoded separators before a captured name reaches a service.
export const segment = "{[^\\x2f]+}";

export type Who = "account" | "anyone" | "session";

export type Route = {
  method: string;
  path: string;
  // Most operations need the account that the page shows. "session" needs any
  // signed-in account, and "anyone" also serves signed-out readers.
  who?: Who | ((c: Context<HonoEnv>) => Who);
  limit?: number;
  run: (c: Context<HonoEnv>) => Promise<Response>;
};

// Ends a request with an answer the reader may see.
export class Refused extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    message: string,
    // The reason that Supabase Auth gave. The reader never sees it.
    readonly code = "",
  ) {
    super(message);
  }
}

type JsonObject = { [name: string]: Json };
type Kinds = {
  string: string;
  boolean: boolean;
  number: number;
  object: JsonObject;
  strings: string[];
  "string|null": string | null;
};
type Shape = Record<string, keyof Kinds>;
type Values<S extends Shape> = { [Name in keyof S]: Kinds[S[Name]] };

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function fits(value: Json, kind?: keyof Kinds) {
  if (kind === "object") return isObject(value);
  if (kind === "strings")
    return Array.isArray(value) && value.every((item) => typeof item === "string");
  if (kind === "string|null" && value === null) return true;

  return typeof value === (kind === "string|null" ? "string" : kind);
}

export const readBody = (c: Context): Promise<unknown> =>
  c.req.json().catch(() => {
    throw new Refused(400, "invalid request body");
  });

// Reads a JSON object whose fields the database checks.
export async function readObject(c: Context) {
  const body = await readBody(c);

  if (!isObject(body)) throw new Refused(422, "invalid input");

  return body;
}

// Reads a JSON body that has exactly these fields, and maybe the optional ones.
export async function fields<Needed extends Shape, Extra extends Shape = {}>(
  c: Context,
  needed: Needed,
  optional?: Extra,
): Promise<Values<Needed> & Partial<Values<Extra>>> {
  const body = await readObject(c);
  const kinds = new Map(Object.entries({ ...needed, ...optional }));

  if (
    Object.keys(needed).some((name) => !Object.hasOwn(body, name)) ||
    Object.entries(body).some(([name, value]) => !fits(value, kinds.get(name)))
  )
    throw new Refused(422, "invalid input");

  return body as Values<Needed> & Partial<Values<Extra>>;
}

export function refuse(
  c: Context,
  status: ContentfulStatusCode,
  error: string,
) {
  return c.json({ error }, status);
}

export function methodNotAllowed(c: Context, methods: readonly string[]) {
  c.header("Allow", methods.join(", "));

  return refuse(c, 405, "method not allowed");
}

// Only time out the wait for headers. Once the response is streaming, a slow
// reader must not lose the end of an otherwise successful transfer.
export async function ask(c: Context<HonoEnv>, address: string, init: RequestInit) {
  const controller = new AbortController();
  // Build outside the network error handler. Invalid request options are local errors.
  const request = new Request(address, {
    ...init,
    redirect: "manual",
    signal: controller.signal,
  });
  const deadline = setTimeout(() => controller.abort(), init.body ? 60_000 : 15_000);
  const start = Date.now();
  let answer: Response;

  try {
    answer = await fetch(request);
  } catch (error) {
    // workerd can reject a refused connection with a plain Error.
    if (!(error instanceof Error)) throw error;

    c.set("failure", controller.signal.aborted ? "timeout" : "unreachable");

    return;
  } finally {
    clearTimeout(deadline);
    c.set("upstream", Date.now() - start);
  }

  if (answer.status < 300 || answer.status >= 400) return answer;

  c.set("failure", "redirect");
  await answer.body?.cancel();
}

export function hasType(answer: Response, type: string) {
  return answer.headers.get("Content-Type")?.split(";", 1)[0]?.trim().toLowerCase() === type;
}

// Replaces a failed answer that is not one of our JSON errors. Its text can
// hold internal detail.
export async function hideAnswer(
  c: Context<HonoEnv>,
  answer: Response,
  unavailable: string,
) {
  await answer.body?.cancel();

  if (answer.status === 404) return refuse(c, 404, "not found");
  if (answer.status >= 400 && answer.status < 500)
    return refuse(c, answer.status as ContentfulStatusCode, "request refused");

  if (answer.status === 503) return refuse(c, 503, unavailable);
  if (answer.ok) c.set("failure", "unexpected_response");

  return refuse(c, 502, unavailable);
}
