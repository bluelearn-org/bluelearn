import { navigate } from "astro:transitions/client";
import { newestFirst, subjectGroups } from "../../catalogue.js";
import { passNotice, resolveNotice, setNotice } from "../primitives/notice.js";
import { catalogueSearch } from "./catalogue-search.js";
import { mountMap } from "./map-stage.js";
import { bindSearch, guideLink, rank, search, subjectLink } from "./search.js";
import { get } from "../data/api.js";
import { nearLinks } from "./near-links.js";
import { addNear, readMap, readWalkthrough } from "../data/graph.js";
import { subjectMap } from "../data/subject-map.js";
import { mapVariant } from "../data/map-variant.js";
import { esc, forward, href, icon } from "../../shared.js";

const featured = [
  "build-your-first-2d-game",
  "physics-basics",
  "make-a-2d-platformer",
  "frontend-fundamentals",
];
const drawings = [
  `<path d="m7 20 18-9 18 9-18 9Z M7 20v18l18 9 18-9V20M25 29v18M16 16v18l18 9M16 25l18-9M34 25v18M7 29l18 9 18-9"/>`,
  `<circle cx="25" cy="28" r="15"/><ellipse cx="25" cy="28" rx="23" ry="8" transform="rotate(-36 25 28)"/><path d="M25 5v46M4 28h42" stroke-dasharray="2 3"/><circle cx="42" cy="14" r="2.5" fill="var(--mark)"/>`,
  `<path d="M4 37h11V27h11V17h11V7h9M4 44h42M7 26Q16 1 32 9M26 4l6 5-7 3"/>`,
  `<path d="M5 13h40v30H5zM5 21h40M11 17h2m2 0h2m-6 10h12v10H11zM27 27h12M27 32h12M27 37h8"/>`,
];
const scopeKinds = { maps: "path", guides: "guide" };

// The results that open a window on the map, by kind. Other results leave the page.
const windows = {
  async path({ slug }, { guides }, signal) {
    const { objective, snapshot } = await get(
      `/objectives/${encodeURIComponent(slug)}`,
      signal,
    );
    const model = readMap(snapshot, guides);

    return {
      label: `Map of ${objective.title}`,
      full: href("map", slug),
      model,
      selected: model.items[0],
      link: (item) =>
        item.slug
          ? guideLink({
              slug: item.slug,
              variant: item.guide?.variant,
              path: slug,
              node: item.id,
            })
          : href("map", slug, { node: item.id }),
    };
  },
  async guide({ slug, variant }, { guides }, signal) {
    const [walkthrough, alternate] = await Promise.all([
      get(`/guides/${encodeURIComponent(slug)}/walkthrough`, signal),
      variant && mapVariant(slug, variant, signal),
    ]);
    let model = readWalkthrough(walkthrough, guides);
    const selected = model.items.find((item) => item.slug === slug);

    if (!selected) throw new Error("Guide missing from walkthrough.");

    if (alternate) {
      selected.title = alternate.title;
      selected.guide = alternate;
    }

    // A guide with no connection shows its near guides. Only this asks for the model.
    if (model.items.length === 1) {
      const others = guides.filter((guide) => guide.slug !== slug);
      const connected = new Set(others.map((guide) => guide.slug));
      const { links } = await nearLinks(guides, connected, { signal });

      if (links.length) model = addNear(model, links, guides);
    }

    return {
      label: `Path to ${selected.title}`,
      full: href("map", "world", { node: slug, variant }),
      model,
      selected,
      link: (item) =>
        guideLink({
          slug: item.slug,
          variant: item === selected ? variant : null,
        }),
    };
  },
  // A subject map needs every path: a path can hold a subject's guide untagged.
  async subject({ slug }, { guides, subjects, objectives }, signal) {
    const subject = subjects.find((entry) => entry.slug === slug);

    if (!subject) throw new Error(`Unknown subject: ${slug}`);

    const paths = await Promise.all(
      objectives.map((path) =>
        get(`/objectives/${encodeURIComponent(path.slug)}`, signal),
      ),
    );
    const model = subjectMap(subject, guides, paths);
    // The first path can start with a guide from a different subject.
    const first = model.items.find((item) =>
      item.guide?.tags.some((tag) => tag.slug === slug),
    );

    return {
      label: `Map of ${subject.name}`,
      full: href("map", "world", {
        node: first?.slug,
        variant: first?.guide.variant,
      }),
      model,
      study: { tree: true },
      selected: model.items[0],
      link(item) {
        if (item.path) return href("map", item.path.slug);
        if (!item.slug) return subjectLink(subject);

        return guideLink({
          slug: item.slug,
          variant: item.guide.variant,
          path: item.parent?.path?.slug,
          node: item.node,
        });
      },
    };
  },
};

function opens({ kind, item }) {
  if (!Object.hasOwn(windows, kind)) return;

  return { kind, slug: item.slug, variant: item.variant };
}

function addressed(params) {
  const kind = Object.keys(windows).find((name) => params.has(name));

  if (!kind) return;

  return { kind, slug: params.get(kind), variant: params.get("variant") };
}

// Closing a window steps Back, and the router draws Home again. The new Home
// gives the focus back to the search field.
let refocus = false;

function modified(event) {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

function pathFigure(index) {
  return `<svg aria-hidden="true" viewBox="0 0 50 54" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">${drawings[index % drawings.length]}</svg>`;
}

const row = (title, tag, link, meta, graphic = "") =>
  `<a class="catalog-row" href="${esc(link)}">${graphic}<div>
    <strong>${esc(title)}</strong>
    <small>${tag ? `<span>${esc(tag)}</span>` : ""}${tag && meta ? " · " : ""}${esc(meta)}</small>
  </div></a>`;

const heading = (symbol, title, url) =>
  `<h2 class="shelf-head"><a href="${esc(url)}">${icon(symbol)}${forward(title)}</a></h2>`;

const pathRows = (items) =>
  items
    .map((p, i) =>
      row(
        p.title,
        "",
        href("map", p.slug),
        `${p.guides_total} ${p.guides_total === 1 ? "guide" : "guides"}`,
        pathFigure(i),
      ),
    )
    .join("");

const guideRows = (items) =>
  items
    .map((g) =>
      row(
        g.title,
        g.tags[0]?.name,
        guideLink(g),
        g.author ? `@${g.author}` : "",
      ),
    )
    .join("");

export function render(ctx) {
  const { root, subjects, guides, objectives, requests, requestsUnavailable } =
    ctx;
  const paths = featured
    .map((slug) => objectives.find((o) => o.slug === slug))
    .filter(Boolean);
  const pathItems = paths.length ? paths : objectives.slice(0, 4);
  const recent = ctx.history.slice(0, 2);
  const groups = subjectGroups(subjects);
  const selectedSubjects = Array.from(groups.values(), (group) => group[0])
    .sort((a, b) => b.guides_total - a.guides_total)
    .slice(0, 3);
  const distinct = new Set();
  const discoveries = [];

  const communityGuides = guides
    .filter((guide) => !guide.is_official)
    .sort(newestFirst);

  for (const guide of communityGuides) {
    const topic = guide.tags[0]?.slug;

    if (!topic || distinct.has(topic)) continue;

    distinct.add(topic);
    discoveries.push(guide);

    if (discoveries.length === 6) break;
  }

  const template = document.getElementById("home-template");
  root.replaceChildren(template.content.cloneNode(true));
  root.querySelector(".hero h1").textContent =
    `Search ${guides.length} guides across ${groups.size} subjects`;
  root.querySelector(".suggestions").innerHTML = selectedSubjects
    .map((s) => `<a href="${esc(subjectLink(s))}">${esc(s.name)}</a>`)
    .join("");

  root.querySelector(".world-link").href = href("map", "world");
  const mapError = root.querySelector("[data-map-error]");
  const activity = root.querySelector(".activity");

  if (recent.length) {
    activity.classList.add("return");
    activity.innerHTML =
      heading("clock", "Reading history", href("history")) +
      recent
        .map((g) =>
          row(
            g.title,
            "",
            g.edition ? href("community", "", { edition: g.edition }) : guideLink(g),
            g.author ? `@${g.author}` : "",
          ),
        )
        .join("");
  } else {
    activity.classList.add("requests");
    activity.innerHTML =
      heading("messages-square", "Open requests", href("requests")) +
      (requests
        .filter((r) => r.status === "open")
        .sort(newestFirst)
        .slice(0, 4)
        .map((r) =>
          row(
            r.title,
            r.subjects[0]?.name || r.objective_title || r.guide_title,
            href("requests", "", { request: r.id }),
            "",
          ),
        )
        .join("") ||
        `<p class="muted">${requestsUnavailable ? "Requests are unavailable right now." : "No open requests."}</p>`);
  }

  const form = root.querySelector(".hero-search");
  const input = form.elements.q;
  const scope = form.elements.scope;
  const pathShelf = root.querySelector(".paths");
  const community = root.querySelector(".community");
  const landing = root.querySelector(".landing");
  const planet = root.querySelector(".planet");
  const frame = planet.querySelector(".map-window");
  const host = frame.firstElementChild;
  const key = frame.querySelector(".map-key");
  const full = frame.querySelector(".map-full");
  const catalogue = catalogueSearch(ctx, () => binding.refresh());
  let latest = [];
  let stage;
  let shown;
  let reading;

  input.value = ctx.params.get("q") ?? "";
  const savedScope = ctx.params.get("scope");

  if ([...scope.options].some((option) => option.value === savedScope))
    scope.value = savedScope;

  function address(text, target) {
    const params = { q: text, scope: scope.value };

    if (target) {
      params[target.kind] = target.slug;
      params.variant = target.variant;
    }

    return href("home", "", params);
  }

  function shelves(paths, guides, q, knowledge_type) {
    const pathURL = href("explore", "", { type: "maps", q });
    const guideURL = href("explore", "", { type: "guides", knowledge_type, q });

    pathShelf.innerHTML =
      heading("map", "Paths", pathURL) +
      (pathRows(paths) ||
        `<p class="muted">${q ? "No matching paths." : "No paths yet."}</p>`);
    community.innerHTML =
      heading("users", "From the community", guideURL) +
      (guideRows(guides) ||
        `<p class="muted">${q ? "No matching community guides." : "No community guides yet."}</p>`);
  }

  function scoped() {
    const [type, knowledge] = scope.value.split(":");
    const candidates = catalogue.candidates();

    if (!type) return candidates;

    return candidates.filter(
      ({ kind, item }) =>
        kind === scopeKinds[type] &&
        (!knowledge || item.knowledge_type === knowledge),
    );
  }

  function fillShelves(hits, q) {
    if (!q) {
      shelves(pathItems, discoveries, "");
      return;
    }

    const [type, knowledge] = scope.value.split(":");
    let found = hits;

    // A scope narrows the suggestions. The other shelf still answers the query.
    if (type) {
      const other = type === "maps" ? "guide" : "path";
      const rest = catalogue.candidates().filter(({ kind }) => kind === other);

      found = hits.concat(rank(rest, q));
    }

    const paths = [];
    const guides = [];

    for (const { kind, item } of found) {
      if (kind === "path" && paths.length < 4) paths.push(item);
      if (kind === "guide" && !item.is_official && guides.length < 6)
        guides.push(item);
    }

    shelves(paths, guides, q, knowledge);
  }

  const binding = bindSearch({
    input,
    signal: ctx.signal,
    source: scoped,
    onInput: catalogue.load,
    onResults(hits, q) {
      latest = hits;
      fillShelves(hits, q);
    },
    anchor: form,
    empty: "No matching results.",
    allResults(q) {
      const [type, knowledge_type] = scope.value.split(":");

      return href("explore", "", { q, type, knowledge_type });
    },
  });

  function updatePlaceholder() {
    input.placeholder = scope.value
      ? `Search ${scope.selectedOptions[0].text.toLowerCase()}…`
      : "Search Bluelearn…";
  }

  updatePlaceholder();
  scope.onchange = () => {
    updatePlaceholder();
    binding.refresh();
  };

  // The narrow layout keeps today's behaviour: a chosen result leaves the page.
  const windowed = () =>
    getComputedStyle(landing).getPropertyValue("--landing-window").trim() ===
    "1";

  async function open(target, text, restore = false) {
    reading?.abort();
    mapError.hidden = true;

    const controller = new AbortController();
    const signal = AbortSignal.any([ctx.signal, controller.signal]);
    let view;

    reading = controller;
    frame.setAttribute("aria-busy", "true");

    if (restore) {
      shown = target;
      planet.classList.add("has-window");
    }

    try {
      view = await windows[target.kind](target, ctx, signal);
    } catch (error) {
      if (signal.aborted) return;

      console.warn("Map unavailable", error);
      const link = mapError.querySelector("a");
      link.href = target.kind === "subject"
        ? subjectLink(target)
        : target.kind === "guide"
          ? guideLink(target)
          : href("map", target.slug);
      link.textContent = `Open ${target.kind}`;
      setNotice(mapError, "Could not load the map preview.");
    } finally {
      if (reading === controller) frame.removeAttribute("aria-busy");
    }

    if (signal.aborted) return;

    if (view && !view.selected) passNotice("This path has no guides yet.");

    if (!view?.selected) {
      if (restore) shown = undefined;

      planet.classList.toggle("has-window", Boolean(shown));
      return;
    }

    if (!restore && shown) step(false, address(text, target));
    else if (!restore) {
      step(false, address(text));
      step(true, address(text, target));
    }

    stage?.destroy();
    shown = target;
    host.setAttribute("aria-label", view.label);

    const drawing = `${target.kind}:${target.slug}:connections`;
    const current = mountMap(host, view.model, {
      signal: ctx.signal,
      form: "compact",
      study: view.study,
      selected: view.selected,
      direction: ctx.pathDirection,
      onSelect(item, cause) {
        const url = cause === "open" && view.link(item);

        if (url) navigate(url);
      },
      onDraw: () => resolveNotice(drawing),
      onError() {
        passNotice(
          "Could not draw the connections. Showing the list instead.",
          "warning",
          { key: drawing },
        );
      },
    });

    stage = current;
    await current.ready;

    if (signal.aborted || shown !== target) return;

    key.hidden = !current.lines.has("near");
    full.href = view.full;
    full.hidden = false;
    planet.classList.add("has-window");
  }

  // A window opened from Adam has its own entry, marked bpWindow.
  function step(push, url) {
    if (push) history.pushState({ ...history.state, bpWindow: true }, "", url);
    else history.replaceState(history.state, "", url);
  }

  function close() {
    reading?.abort();

    if (!shown) return;

    shown = undefined;
    planet.classList.remove("has-window");

    const text = input.value.trim();

    if (!history.state?.bpWindow) return step(false, address(text));

    // Return to the entry the window came from, so Back never shows Adam twice.
    window.addEventListener("popstate", () => step(false, address(text)), {
      once: true,
    });
    refocus = true;
    history.back();
  }

  function dismiss() {
    close();
    input.focus();
  }

  frame.querySelector(".map-close").onclick = dismiss;
  form.onsubmit = (event) => {
    const text = input.value.trim();
    const hit = text && windowed() && latest[0];

    if (!hit) return search(event);

    event.preventDefault();
    binding.close();
    const target = opens(hit);

    if (target) open(target, text);
    else navigate(hit.url);
  };
  planet.addEventListener(
    "click",
    (event) => {
      if (event.button || modified(event) || frame.contains(event.target)) return;
      if (!windowed()) return;

      const link = event.target.closest("a[href]");
      const url = link?.getAttribute("href");
      const hit = url && latest.find((entry) => entry.url === url);
      const target = hit && opens(hit);

      if (!target) return;

      event.preventDefault();
      open(target, input.value.trim());
    },
    { signal: ctx.signal },
  );
  input.addEventListener(
    "input",
    () => {
      if (!input.value.trim()) close();
    },
    { signal: ctx.signal },
  );
  frame.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;

      event.preventDefault();
      dismiss();
    },
    { signal: ctx.signal },
  );

  const target = addressed(ctx.params);

  if (input.value) catalogue.load(input.value.trim());
  if (target) open(target, input.value.trim(), true);
  if (refocus) input.focus();

  refocus = false;
}
