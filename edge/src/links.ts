import type { Context } from "hono";
import { segment } from "./http";
import type { HonoEnv } from "./http";
import { call } from "./supabase";

type Ctx = Context<HonoEnv>;

const EDITION = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

const name = (c: Ctx, part: string) => c.req.param(part)!;

function open(c: Ctx, page: string, query: Record<string, string> = {}) {
  const search = new URLSearchParams(query).toString();

  // Not permanent: a withdrawn edition can return. The browser keeps the
  // fragment of the old address, which can hold the token of a mail.
  return c.redirect(`/${page}/${search && `?${search}`}`);
}

// The page of an edition shows that edition or says that it is unavailable. The
// old address also names an explanation, and the edition must belong to it.
async function openRevision(c: Ctx) {
  const revision = name(c, "revision");

  // This stage reads its guides elsewhere, so the database cannot check them.
  if (c.var.settings.catalogue !== undefined)
    return open(c, "community", { edition: revision });

  const edition =
    EDITION.test(revision) &&
    (await call(c, "find_edition", {
      p_slug: name(c, "slug"),
      p_variant: name(c, "variant"),
      p_revision: revision,
    }));

  return open(c, "community", { edition: edition || "unavailable" });
}

export const REVISION = `/guides/:slug${segment}/:variant${segment}/revisions/:revision${segment}`;

// The addresses of the first site, in shared links and in mail that is already
// sent. Each page finds a changed name by itself. Only the revision of a guide
// needs a check here. No built page has one of these paths, so they need no
// entry in `run_worker_first`.
export const LINKS: Record<string, (c: Ctx) => Response | Promise<Response>> = {
  [`/guides/:slug${segment}`]: (c) =>
    open(c, "guide", { id: name(c, "slug") }),
  // The old site kept this word for a view of the topic.
  [`/guides/:slug${segment}/walkthrough`]: (c) =>
    open(c, "guide", { id: name(c, "slug") }),
  [`/guides/:slug${segment}/:variant${segment}`]: (c) =>
    open(c, "guide", { id: name(c, "slug"), variant: name(c, "variant") }),
  [REVISION]: openRevision,
  [`/objectives/:slug${segment}`]: (c) =>
    open(c, "map", { id: name(c, "slug") }),
  [`/objectives/:slug${segment}/revisions/:revision${segment}`]: (c) =>
    open(c, "map", { id: name(c, "slug"), revision: name(c, "revision") }),
  [`/subjects/:slug${segment}`]: (c) =>
    open(c, "explore", { subject: name(c, "slug").toLowerCase() }),
  [`/review/:case${segment}`]: (c) => open(c, "notifications", { review: "1" }),
  "/login": (c) =>
    c.req.query("welcome") === "true"
      ? open(c, "settings", { welcome: "1" })
      : open(c, "settings"),
  "/reset-password": (c) => open(c, "settings"),
  "/settings/account": (c) => open(c, "settings"),
};
