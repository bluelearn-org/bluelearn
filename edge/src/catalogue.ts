import { Hono } from "hono";
import type { Context } from "hono";
import { assembleCatalogue, CatalogueError } from "./catalogue-file";
import { assembleCommunity } from "./community-file";
import {
  RECORDS,
  readGuideFile,
  refreshGuideFile,
  UNAVAILABLE,
} from "./guides";
import { ask, hasType, hideAnswer, methodNotAllowed, refuse, segment } from "./http";
import type { HonoEnv } from "./http";
import { drawPortrait } from "./portrait";
import { readSettings } from "./settings";
import type { Env, Settings } from "./settings";
import { readOldImage } from "./supabase";

const NO_ACCOUNTS = "the account service is unavailable";
const EDITION = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
const QUERY = new Set(["page", "limit", "sort"]);
// The first site put one random name in front of each file, in one folder.
const OLD_IMAGE =
  "/media/uploads/:name{[\\da-f]{8}(?:-[\\da-f]{4}){3}-[\\da-f]{12}_[\\w.-]*}";

// Two local stages share one store on a developer's machine, so the key names
// the catalogue that the copy came from.
const storeKey = (origin: string) => `catalogue:${origin}`;

type List = {
  key: string;
  assemble: () => Promise<{
    file: { requests: unknown };
    reads: number;
    requestsFault?: string;
  }>;
};

const catalogueList = (catalogue: string): List => ({
  key: storeKey(catalogue),
  assemble: () => assembleCatalogue(catalogue),
});

const communityList = (service: NonNullable<Settings["account"]>): List => ({
  key: `community:${service.url}`,
  assemble: () => assembleCommunity(service),
});

const faultOf = (error: unknown) =>
  error instanceof CatalogueError ? error.message : (error as Error).name;

// Names the step, so a full write allowance does not look like another fault.
async function useStore<T>(step: "read" | "write", work: Promise<T>) {
  try {
    return await work;
  } catch (error) {
    throw new CatalogueError(`store ${step}: ${(error as Error).name}`);
  }
}

// A stored copy without the text `wanted` is too old for this request.
async function readList(
  c: Context<HonoEnv>,
  { key, assemble }: List,
  unavailable: string,
  wanted?: string,
) {
  const store = c.env.CATALOGUE_STORE;
  const headers = { "Content-Type": "application/json" };
  const start = Date.now();

  try {
    // Bytes, because nothing here needs the text.
    const kept = await useStore("read", store.get(key, "arrayBuffer"));
    c.set("store", Date.now() - start);

    if (kept && (!wanted || new TextDecoder().decode(kept).includes(wanted)))
      return c.newResponse(kept, 200, headers);

    // enough: only the time before the first scheduled refresh gets here.
    // Requests that arrive together each build the file. Hold a lock in a
    // Durable Object if an empty store ever meets real traffic.
    const opened = Date.now();
    const { file, requestsFault } = await assemble().finally(() =>
      c.set("upstream", Date.now() - opened),
    );
    const text = JSON.stringify(file);

    // A file without its board must not replace a full one that a refresh
    // wrote in the meantime.
    // Anyone can ask for an edition that does not exist. Such a request must not
    // use up the writes of the day.
    if (requestsFault) c.set("failure", `catalogue: ${requestsFault}`);
    else if (!wanted || text.includes(wanted))
      c.executionCtx.waitUntil(
        useStore("write", store.put(key, text)).catch((error) =>
          console.error(
            JSON.stringify({ traffic: "store", failure: faultOf(error) }),
          ),
        ),
      );

    return c.newResponse(text, 200, headers);
  } catch (error) {
    if (!(error instanceof CatalogueError)) throw error;

    c.set("failure", `catalogue: ${error.message}`);

    return refuse(c, 502, unavailable);
  }
}

function readCatalogue(c: Context<HonoEnv>) {
  if (new URL(c.req.url).search)
    return refuse(c, 400, "unknown search setting");

  const { catalogue, account } = c.var.settings;

  if (catalogue === undefined) return readGuideFile(c, account);

  return readList(c, catalogueList(catalogue), UNAVAILABLE);
}

// A writer who has just published asks with `after`, the new edition. A
// stored copy without that edition is not an answer.
function readCommunity(c: Context<HonoEnv>) {
  const { settings } = c.var;
  const search = [...new URL(c.req.url).searchParams];
  const after = search[0]?.[1];

  if (
    after !== undefined &&
    (search.length > 1 || search[0]![0] !== "after" || !EDITION.test(after))
  )
    return refuse(c, 400, "unknown search setting");

  if (!settings.account) return refuse(c, 503, NO_ACCOUNTS);

  return readList(c, communityList(settings.account), NO_ACCOUNTS, after);
}

// Runs every minute. The Community list goes first: it costs one read, and a
// large catalogue can use every subrequest that is left.
export async function refreshLists(env: Env) {
  const settings = readSettings(env);

  if (settings?.account) await refresh(env, communityList(settings.account));
  if (settings && settings.catalogue === undefined)
    return refreshGuideFile(env.CATALOGUE_STORE, settings.account);

  await refresh(env, settings && catalogueList(settings.catalogue));
}

// The free store allows 1,000 writes a day, so a copy that did not change is
// not written. A failure leaves the last good copy in place.
async function refresh(env: Env, list?: List) {
  const line: Record<string, unknown> = {
    traffic: "refresh",
    list: list?.key.split(":", 1)[0],
  };
  const start = Date.now();

  try {
    if (!list) throw new CatalogueError("this site is not configured");

    const { key } = list;
    const { file, reads, requestsFault } = await list.assemble();
    line.upstream = Date.now() - start;
    line.reads = reads;
    line.requests = requestsFault;

    const opened = Date.now();
    const kept = await useStore("read", env.CATALOGUE_STORE.get(key));

    // The new lists still go out, with the last good request board.
    if (requestsFault && kept) file.requests = JSON.parse(kept).requests;

    const text = JSON.stringify(file);
    const changed = kept !== text;

    if (changed) await useStore("write", env.CATALOGUE_STORE.put(key, text));

    line.store = Date.now() - opened;
    line.outcome = changed ? "written" : "unchanged";
  } catch (error) {
    line.outcome = "failed";
    line.failure = faultOf(error);
  }

  line.ms = Date.now() - start;
  const write = line.failure || line.requests ? console.error : console.log;
  write(JSON.stringify(line));
}

// A new request: no header, cookie or address of the reader is copied.
function read(c: Context<HonoEnv>, accept: string) {
  const { pathname, search } = new URL(c.req.url);
  const address = c.var.settings.catalogue + pathname.slice(4) + search;

  return ask(c, address, { method: c.req.method, headers: { Accept: accept } });
}

function refuseAnswer(c: Context<HonoEnv>, answer: Response) {
  const wait = answer.headers.get("Retry-After");

  if (wait) c.header("Retry-After", wait);

  return hideAnswer(c, answer, UNAVAILABLE);
}

async function readRecords(
  c: Context<HonoEnv>,
  fromDatabase: (typeof RECORDS)[string],
) {
  const { searchParams } = new URL(c.req.url);

  if ([...searchParams.keys()].some((key) => !QUERY.has(key)))
    return refuse(c, 400, "unknown search setting");

  if (c.var.settings.catalogue === undefined) return fromDatabase(c);

  const answer = await read(c, "application/json");

  if (!answer) return refuse(c, 502, UNAVAILABLE);
  if (!answer.ok || !hasType(answer, "application/json"))
    return refuseAnswer(c, answer);

  return c.newResponse(answer.body, 200, {
    "Content-Type": "application/json",
  });
}

async function readPortrait(c: Context<HonoEnv>) {
  if (new URL(c.req.url).search)
    return refuse(c, 400, "unknown search setting");

  if (c.var.settings.catalogue === undefined) return drawPortrait(c);

  const answer = await read(c, "image/png");

  if (!answer) return refuse(c, 502, UNAVAILABLE);
  if (!answer.ok || !hasType(answer, "image/png"))
    return refuseAnswer(c, answer);

  return c.newResponse(answer.body, 200, {
    "Content-Type": "image/png",
    "Cache-Control": "private, max-age=3600",
  });
}

export const catalogue = new Hono<HonoEnv>()
  .get("/catalogue", readCatalogue)
  .get("/community", readCommunity)
  .get(`/avatar/:id${segment}`, readPortrait)
  .get(OLD_IMAGE, readOldImage);

for (const [path, fromDatabase] of Object.entries(RECORDS))
  catalogue.get(path, (c) => readRecords(c, fromDatabase));

catalogue.on(
  "ALL",
  [
    "/catalogue",
    "/community",
    `/avatar/:id${segment}`,
    OLD_IMAGE,
    ...Object.keys(RECORDS),
  ],
  (c) => methodNotAllowed(c, ["GET", "HEAD"]),
);
