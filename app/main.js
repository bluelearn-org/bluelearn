import { href } from "./shared.js";
import { takeLanding } from "./src/atlas/landing.js";
import { setNotice } from "./src/primitives/notice.js";
import { pages } from "./src/pages.js";
import { get, load } from "./src/data/api.js";
import { browserStorage } from "./src/data/storage.js";
import { sourceOf } from "./src/features/source.js";
import { initTypography } from "./src/features/typography.js";

const $ = (selector) => document.querySelector(selector);
const directions = {
  UP: "Bottom to top",
  DOWN: "Top to bottom",
  RIGHT: "Left to right",
  LEFT: "Right to left",
};
const searchable = ["guides", "objectives", "subjects", "paths"];
const collections = {
  home: searchable,
  explore: searchable,
  community: [],
  teams: searchable,
  teachers: ["guides"],
  teacher: ["guides", "objectives"],
  // A path snapshot holds the titles, slugs and order of its steps, so a
  // guide on a path needs no guide list.
  guide: ["subjects"],
  map: ["guides"],
  maps: ["guides", "objectives"],
  library: ["objectives"],
  history: ["objectives"],
  requests: ["requests"],
  settings: [],
  notifications: [],
  drafts: [],
  review: ["guides"],
  check: ["guides", "subjects"],
};

function needs(page, id, params) {
  // The world draws from its stored file.
  if (page === "map" && id === "world") return [];

  if (page === "write")
    return params.has("request") ? ["guides", "requests"] : ["guides"];

  return collections[page];
}

async function withOpenRequests(names, signal) {
  // The request board is supplementary unless a writer starts from a request.
  const [catalogue, requests] = await Promise.all([
    load(names, signal),
    load(["requests"], signal).catch((error) => {
      signal.throwIfAborted();
      console.warn("Request suggestions unavailable", error);

      return { requests: [], requestsUnavailable: true };
    }),
  ]);

  return { ...catalogue, ...requests };
}

let active;

const { readLocal, writeLocal, attachShelf } = browserStorage((message) =>
  setNotice($("[data-storage]"), message),
);
initTypography({ readLocal, writeLocal });

const screens = new Map();
const controllers = new Map();
const pending = new Set();
let mountedRoot;
// The scroll position of each history entry, by its index. Astro restores its
// own copy while the page is still empty.
const places = new Map();
let entry = history.state?.index;
let returnTo;

// A new script can start before window.load. On a return visit Astro
// reuses the script, so page-load starts the replacement root instead.
export function register(page, render, requires = []) {
  connect(requires, (parts) => {
    screens.set(page, requires.length ? (ctx) => render(ctx, parts) : render);
    if ($("#content")?.dataset.page === page) mountPage();
  });
}

function connect(requires, start) {
  function ready() {
    if (requires.some((name) => !controllers.has(name))) return;
    pending.delete(ready);
    start(Object.fromEntries(requires.map((name) => [name, controllers.get(name)])));
  }

  pending.add(ready);
  ready();
}

// Astro bundles component scripts independently and runs each only once.
// Keep factories here, never DOM nodes or state from a particular visit.
export function provide(name, controller) {
  controllers.set(name, controller);
  for (const ready of pending) ready();
}

function ownsAddress(root) {
  return href(root.dataset.page) === location.pathname.replace(/\/?$/, "/");
}

function mountPage() {
  const root = $("#content");

  if (!masthead || !screens.has(root.dataset.page) || root === mountedRoot || !ownsAddress(root)) return;

  mountedRoot = root;
  route(root);
}

function oldBookmark() {
  if (location.pathname !== "/" || !location.hash) return false;

  const [target, query] = location.hash.slice(1).split("?");
  const [page, slug] = target.split("/");

  if (!Object.hasOwn(pages, page)) return false;

  if (page === "home") {
    history.replaceState(history.state, "", "/");
    return false;
  }

  const params = Object.fromEntries(new URLSearchParams(query));
  const id = slug ? decodeURIComponent(slug) : "";

  // A pasted fragment can create a history entry without Astro's index.
  location.replace(href(page, id, params));
  return true;
}

async function catalogueFor(page, id, params, signal, source) {
  const world = page === "map" && id === "world";

  if (params.get("local") === "1" && (page === "guide" || page === "explore"))
    return { subjects: [] };

  if (
    !import.meta.env.BLUEPRINT_LIVE &&
    (page === "write" || page === "requests")
  ) {
    const { sampleRequests } = await import("./src/data/sample-requests.js");
    const response = await fetch("/world/seeded.json", { signal });

    if (!response.ok) throw new Error("Could not open the sample catalogue.");

    const snapshot = await response.json();
    const guides = snapshot.guides.map((guide) => ({
      ...guide,
      duration_minutes: guide.minutes,
      tags: [{ slug: guide.category, name: guide.category }],
    }));

    return { guides, requests: sampleRequests(guides) };
  }

  const names = needs(page, id, params);

  // The request board belongs to the catalogue, so this source has none.
  if (source) return load(names, signal, source);

  if (
    page === "home" ||
    (world && import.meta.env.BLUEPRINT_LIVE) ||
    (page === "write" && !params.has("request"))
  )
    return withOpenRequests(names, signal);

  try {
    return await load(names, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (page === "requests") return { requests: [], requestsUnavailable: true };
    throw error;
  }
}

async function route(root) {
  active?.abort();
  active = new AbortController();
  const { signal } = active;
  const { page } = root.dataset;
  const arrival = takeLanding(root);
  if (arrival?.landing)
    signal.addEventListener("abort", () => arrival.landing?.remove(), { once: true });
  const place = returnTo;
  returnTo = undefined;
  const render = screens.get(page);
  root.setAttribute("aria-busy", "true");
  root.replaceChildren();
  const loading = $("#loading");
  const delay = setTimeout(() => {
    loading.hidden = false;
  }, 250);

  try {
    if (oldBookmark()) return;

    const params = new URLSearchParams(location.search);
    const id = params.get("id") || (page === "map" ? "world" : "");
    params.delete("id");

    if (!render) throw new Error("This page could not start.");

    const source = sourceOf(page, params);
    masthead.renderNavigation({ page, params, id, source });
    const catalogue = arrival ?? await catalogueFor(page, id, params, signal, source);

    if (signal.aborted) return;

    const ctx = {
      root,
      page,
      id,
      params,
      signal,
      source,
      ...catalogue,
      arrival,
      directions,
      get pathDirection() {
        const value = readLocal("pathDirection");

        return Object.hasOwn(directions, value) ? value : "UP";
      },
      setPathDirection(value) {
        return writeLocal("pathDirection", value);
      },
      setTheme: masthead.setTheme,
      get: (path) => get(path, signal),
      catalogueFilters(type, subject) {
        const maps = type === "maps";

        if (
          maps === (params.get("type") === "maps") &&
          subject === (params.get("subject") || "")
        )
          return;

        params.set("type", type);
        params.set("subject", subject);
        masthead.renderNavigation(ctx);
      },
    };

    ctx.shelf = attachShelf(ctx, () => route(root));

    // A Community page shows its text while the library is still on its way.
    if (!arrival && page !== "community" && !(await ctx.shelf)) return;

    masthead.renderNavigation(ctx);
    await render(ctx);

    if (signal.aborted) return;

    if (document.activeElement === document.body)
      root.focus({ preventScroll: true });

    // Do not move a reader who has already scrolled.
    if (place && !window.scrollY) window.scrollTo(place.scrollX, place.scrollY);
  } catch (error) {
    if (signal.aborted) return;
    active.abort();
    console.error(error);
    root.replaceChildren($("#page-failure").content.cloneNode(true));
    setNotice(root.querySelector(".notice"), error.message);
    root.querySelector("button").onclick = render
      ? () => route(root)
      : () => location.reload();
  } finally {
    clearTimeout(delay);
    loading.hidden = true;
    root.removeAttribute("aria-busy");
  }
}

let masthead;
export function mountNavigation(mount, requires = []) {
  connect(requires, (parts) => {
    masthead = mount({ quick: $("#quick"), labels: pages, writeLocal }, parts);
    mountPage();
  });
}

export function loadFinderCatalogue(signal) {
  return withOpenRequests(searchable, signal);
}

// Back changes the address before Astro swaps the page. Stop the departing
// search from replacing the destination's history entry during that gap.
window.addEventListener("popstate", () => {
  if (mountedRoot && !ownsAddress(mountedRoot)) active?.abort();
});
document.addEventListener("astro:before-swap", (event) => {
  active?.abort();
  places.set(entry, { scrollX: window.scrollX, scrollY: window.scrollY });
  // Back and Forward have already changed the entry. After a reload only the
  // position in the entry itself is left.
  returnTo =
    event.navigationType === "traverse"
      ? (places.get(history.state?.index) ?? history.state)
      : undefined;
  // Astro changes the styles before it removes the old page. An empty page
  // costs nothing to style again.
  mountedRoot?.replaceChildren();
  event.newDocument.documentElement.dataset.theme =
    document.documentElement.dataset.theme;
});
document.addEventListener("astro:page-load", () => {
  entry = history.state?.index;
  mountPage();
});
window.addEventListener("hashchange", oldBookmark);
