import type { Context } from "hono";
import { CatalogueError } from "./catalogue-file";
import { refuse, segment } from "./http";
import type { HonoEnv } from "./http";
import type { Account } from "./settings";
import { relay } from "./supabase";

type Ctx = Context<HonoEnv>;
type Copy = { digest: string };

export const UNAVAILABLE = "the catalogue is unavailable";

const key = ({ url }: Account) => `catalogue:${url}`;

// Every single record that the app reads, and the database function that
// answers it. The lists are in /catalogue. Add a route here with the screen
// that needs it.
export const RECORDS: Record<string, (c: Ctx) => Promise<Response>> = {
  [`/guides/:slug${segment}`]: (c) =>
    relay(c, "guide", { p_slug: name(c, "slug") }, UNAVAILABLE),
  [`/guides/:slug${segment}/walkthrough`]: (c) =>
    relay(c, "guide_walkthrough", { p_slug: name(c, "slug") }, UNAVAILABLE),
  [`/guides/:slug${segment}/variants`]: (c) => readPage(c, "guide_variants"),
  [`/guides/:slug${segment}/:variant${segment}`]: (c) =>
    relay(
      c,
      "guide_variant",
      { p_slug: name(c, "slug"), p_variant: name(c, "variant") },
      UNAVAILABLE,
    ),
  [`/objectives/:slug${segment}`]: (c) =>
    relay(c, "path", { p_slug: name(c, "slug") }, UNAVAILABLE),
  [`/objectives/:slug${segment}/contributors`]: (c) =>
    relay(c, "path_contributors", { p_slug: name(c, "slug") }, UNAVAILABLE),
  [`/objectives/:slug${segment}/revisions`]: (c) =>
    readPage(c, "path_revisions"),
  [`/profiles/:name${segment}`]: (c) =>
    relay(c, "profile_page", { p_username: name(c, "name") }, UNAVAILABLE),
};

// The route pattern always captures the names that it lists.
const name = (c: Ctx, part: string) => c.req.param(part)!;

function readPage(c: Ctx, list: "guide_variants" | "path_revisions") {
  const { page = "1", limit = "20" } = c.req.query();

  if (![page, limit].every((value) => /^[1-9]\d{0,5}$/.test(value)))
    return Promise.resolve(refuse(c, 400, "invalid search setting"));

  return relay(
    c,
    list,
    { p_slug: name(c, "slug"), p_page: Number(page), p_limit: Number(limit) },
    UNAVAILABLE,
  );
}

// The schedule has no request, so this read does not use the helpers that
// need one. Returns nothing when the copy with this digest is still right.
async function readFile({ url, key }: Account, digest?: string) {
  let answer: Response;

  try {
    answer = await fetch(`${url}/rest/v1/rpc/catalogue_file`, {
      method: "POST",
      headers: {
        apikey: key,
        "Content-Profile": "app_api",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_digest: digest }),
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });

    const made = answer.headers.get("X-Digest");

    if (answer.ok && made) {
      const bytes = await answer.arrayBuffer();

      return made === digest ? undefined : { bytes, digest: made };
    }
  } catch (error) {
    throw new CatalogueError(`database: ${(error as Error).name}`);
  }

  await answer.body?.cancel();
  throw new CatalogueError(`database: HTTP ${answer.status}`);
}

export async function readGuideFile(c: Ctx, account: Account) {
  const store = c.env.CATALOGUE_STORE;
  const headers = { "Content-Type": "application/json" };
  const start = Date.now();
  const kept = await store.get(key(account), "arrayBuffer").catch((error) => {
    c.set("failure", `catalogue: store read: ${(error as Error).name}`);
    return null;
  });

  c.set("store", Date.now() - start);

  if (kept) return c.newResponse(kept, 200, headers);

  // enough: only the first minute of a new store gets here, so each request
  // builds the file and the refresh saves it. Save it here too if a store can
  // stay empty for longer.
  const opened = Date.now();
  const file = await readFile(account).catch((error) => {
    if (!(error instanceof CatalogueError)) throw error;

    c.set("failure", `catalogue: ${error.message}`);
  });
  c.set("upstream", Date.now() - opened);

  if (!file) return refuse(c, 502, UNAVAILABLE);

  return c.newResponse(file.bytes, 200, headers);
}

// The digest is kept beside the copy, so the database can say that nothing
// changed. The stored text is not read. The free store allows 1,000 writes a
// day, and a failure leaves the last good copy in place.
export async function refreshGuideFile(store: KVNamespace, account: Account) {
  const line: Record<string, unknown> = {
    traffic: "refresh",
    list: "catalogue",
  };
  const start = Date.now();

  try {
    const { value, metadata } = await store.getWithMetadata<Copy>(
      key(account),
      "stream",
    );
    await value?.cancel();

    const opened = Date.now();
    const file = await readFile(account, metadata?.digest);
    line.upstream = Date.now() - opened;

    if (file)
      await store.put(key(account), file.bytes, {
        metadata: { digest: file.digest } satisfies Copy,
      });

    line.outcome = file ? "written" : "unchanged";
  } catch (error) {
    line.outcome = "failed";
    line.failure =
      error instanceof CatalogueError ? error.message : (error as Error).name;
  }

  line.ms = Date.now() - start;
  const write = line.failure ? console.error : console.log;
  write(JSON.stringify(line));
}
