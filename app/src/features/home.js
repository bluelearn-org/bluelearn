import { navigate } from "astro:transitions/client";
import { newestFirst, subjectGroups } from "../../catalogue.js";
import { prepareLanding } from "../atlas/landing.js";
import { catalogueSearch } from "./catalogue-search.js";
import { bindSearch, guideLink, rank, search, subjectLink } from "./search.js";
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
  const template = document.getElementById("home-template");
  root.replaceChildren(template.content.cloneNode(true));
  root.querySelector(".hero h1").textContent =
    `Search ${guides.length} guides across ${groups.size} subjects`;
  root.querySelector(".suggestions").innerHTML = selectedSubjects
    .map((s) => `<a href="${esc(subjectLink(s))}">${esc(s.name)}</a>`)
    .join("");

  root.querySelector(".world-link").href = href("map", "world");
  prepareLanding(ctx);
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
  const catalogue = catalogueSearch(ctx, () => binding.refresh());
  let latest = [];

  input.value = ctx.params.get("q") ?? "";
  const savedScope = ctx.params.get("scope");

  if ([...scope.options].some((option) => option.value === savedScope))
    scope.value = savedScope;

  function renderPaths(paths, q) {
    const pathURL = href("explore", "", { type: "maps", q });
    pathShelf.innerHTML =
      heading("map", "Paths", pathURL) +
      (pathRows(paths) ||
        `<p class="muted">${q ? "No matching paths." : "No paths yet."}</p>`);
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

  function fillPaths(hits, q) {
    if (!q) return renderPaths(pathItems, "");

    // Guide-only suggestions omit paths, but the path shelf still answers the query.
    const results = scope.value.split(":")[0] === "guides"
      ? rank(catalogue.candidates().filter(({ kind }) => kind === "path"), q)
      : hits;
    const paths = [];
    for (const { kind, item } of results) {
      if (kind === "path") paths.push(item);
      if (paths.length === 4) break;
    }
    renderPaths(paths, q);
  }

  const binding = bindSearch({
    input,
    signal: ctx.signal,
    source: scoped,
    onInput: catalogue.load,
    onResults(hits, q) {
      latest = hits;
      fillPaths(hits, q);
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

  function destination({ kind, item }) {
    if (kind === "guide") return { node: item.slug };
    if (kind === "path") return { route: item.slug };
    if (kind === "subject") return { subject: item.slug };
  }

  function travel(event, target) {
    event.preventDefault();
    binding.close();
    const home = href("home", "", { q: input.value.trim(), scope: scope.value });
    history.replaceState(history.state, "", home);
    navigate(href("map", "world", target));
  }

  form.onsubmit = (event) => {
    const hit = input.value.trim() && latest[0];

    if (!hit) return search(event);

    const target = destination(hit);

    if (target) return travel(event, target);

    event.preventDefault();
    binding.close();
    navigate(hit.url);
  };

  root.addEventListener("click", (event) => {
    if (event.button || modified(event)) return;

    const link = event.target.closest("a[href]");

    if (!link || link.target) return;
    if (link.matches(".world-link")) return travel(event, {});
    if (link.matches(".paths .catalog-row"))
      return travel(event, { route: new URL(link.href).searchParams.get("id") });
    if (!link.matches(".search-hit, .suggestions a")) return;

    const url = link.getAttribute("href");
    const hit = latest.find((entry) => entry.url === url);
    const target = hit && destination(hit);

    if (target) travel(event, target);
    else if (link.matches(".suggestions a"))
      travel(event, { subject: new URL(link.href).searchParams.get("subject") });
  }, { signal: ctx.signal });

  if (input.value) catalogue.load(input.value.trim());
}
