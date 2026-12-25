import type { Context } from "hono";
import type { Json } from "./database.types";
import { readBody, readObject, Refused } from "./http";
import type { HonoEnv, Route } from "./http";
import { call, files, passImage } from "./supabase";

type Ctx = Context<HonoEnv>;

// One million characters of text and the details, as JSON.
const TEXT_LIMIT = 4 * 1024 * 1024;
// The size that the bucket accepts.
const IMAGE_LIMIT = 537_600;
const IMAGE_NAME = /^image-\d{1,10}-\d{1,10}$/;

async function list(c: Ctx) {
  return c.json(await call(c, "my_drafts", null));
}

async function read(c: Ctx) {
  const [draft] = await call(c, "my_draft", { p_id: c.req.param("id")! });

  if (!draft) throw new Refused(404, "not found");

  return c.json({ ...draft, status: "draft" });
}

// The page has the text that it sent, so the answer is only the new version.
async function save(c: Ctx, id: string, version: number, draft: object) {
  const [saved] = await call(c, "save_draft", {
    p_id: id,
    p_version: version,
    p_draft: draft as Json,
  });

  return saved;
}

async function create(c: Ctx) {
  const draft = await readObject(c);

  // Version 0 tells the database to create the draft.
  return c.json(await save(c, crypto.randomUUID(), 0, draft), 201);
}

async function update(c: Ctx) {
  const { version, ...draft } = await readObject(c);

  if (typeof version !== "number" || version < 1)
    throw new Refused(422, "invalid input");

  return c.json(await save(c, c.req.param("id")!, version, draft));
}

// Each name starts with its bucket. Images of the first site are in "media".
export async function removeImages(c: Ctx, names: string[]) {
  for (const bucket of ["drafts", "media"]) {
    const prefixes = names
      .filter((name) => name.startsWith(`${bucket}/`))
      .map((name) => name.slice(bucket.length + 1));

    if (!prefixes.length) continue;

    const answer = await files(
      c,
      bucket,
      "DELETE",
      JSON.stringify({ prefixes }),
      "application/json",
    );

    await answer.body?.cancel();

    if (!answer.ok) c.set("failure", `storage: ${answer.status}`);
  }
}

async function remove(c: Ctx) {
  const unused = await call(c, "delete_drafts", {
    p_drafts: (await readBody(c)) as Json,
  });

  if (unused.length) {
    // The drafts are gone already, so a failure here must not report that they
    // are not. The bytes stay private to their author.
    try {
      await removeImages(c, unused);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
    }
  }

  return c.body(null, 204);
}

function imageType(bytes: ArrayBuffer) {
  const head = String.fromCharCode(...new Uint8Array(bytes.slice(0, 12)));

  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("RIFF") && head.startsWith("WEBP", 8))
    return "image/webp";
}

// The browser picks a random name for each image and never uses it for other
// bytes. A second upload of a name therefore has nothing to change.
async function upload(c: Ctx) {
  const name = c.req.param("name")!;
  const bytes = await c.req.arrayBuffer();
  const type = imageType(bytes);

  if (!type || !IMAGE_NAME.test(name)) throw new Refused(422, "invalid input");

  const path = `drafts/${c.var.reader}/${name}`;
  const answer = await files(c, path, "POST", bytes, type);

  if (answer.ok) {
    await answer.body?.cancel();
    return c.body(null, 204);
  }

  // Storage can put the real status in the body of a 400.
  const problem = await answer.json<any>().catch(() => null);
  const status = Number(problem?.statusCode ?? answer.status);

  if (status === 409) return c.body(null, 204);
  if (status === 401) throw new Refused(401, "sign in required");
  if (status === 403) throw new Refused(403, "not permitted");

  c.set("failure", `storage: ${status}`);
  throw new Refused(502, "the account service is unavailable");
}

// Serves an image of the reader's draft or of a published edition.
export async function readImage(c: Ctx) {
  const object = await call(c, "guide_image", {
    p_parent_id: c.req.param("id")!,
    p_name: c.req.param("name")!,
    p_confirmed: c.req.query("confirmed") === "1",
  });

  if (!object) throw new Refused(404, "not found");

  return passImage(c, await files(c, `authenticated/${object}`));
}

export const drafts: Route[] = [
  { method: "GET", path: "/drafts", run: list },
  { method: "POST", path: "/drafts", limit: TEXT_LIMIT, run: create },
  { method: "DELETE", path: "/drafts", run: remove },
  { method: "GET", path: "/drafts/:id", run: read },
  { method: "PATCH", path: "/drafts/:id", limit: TEXT_LIMIT, run: update },
  {
    method: "PUT",
    path: "/drafts/images/:name",
    limit: IMAGE_LIMIT,
    run: upload,
  },
  { method: "GET", path: "/drafts/:id/images/:name", run: readImage },
];
