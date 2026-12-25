import { setNotice } from "./src/primitives/notice.js";
import { catalogueIndex } from "./catalogue.js";
import { portrait, watchMedia } from "./previews.js";
import { href } from "./shared.js";
import { bindSearch, candidate } from "./src/features/search.js";

const alphabet = new Intl.Collator(undefined, { sensitivity: "base" });
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const template = (name) =>
  document.getElementById(`teams-${name}-template`).content.cloneNode(true);

function motif(text) {
  if (/\b(games?|godot|platformer)\b/.test(text)) return "arcade";
  if (/\b(music|guitar|piano)\b/.test(text)) return "music";
  if (/\b(chemistry|titration|biology)\b/.test(text)) return "lab";
  if (/\b(algorithms?|math|mathematics|geometry)\b/.test(text))
    return "geometry";
  if (/\b(web|react|frontend|javascript|python|programming|html)\b/.test(text))
    return "code";

  return "orbit";
}

function person(name) {
  const link = template("person").firstElementChild;
  link.href = href("teacher", name);
  link.firstElementChild.textContent = `@${name}`;
  link.insertAdjacentHTML("afterbegin", portrait(name));

  return link;
}

function setCurator(element, name) {
  element.textContent = name ? "Curated by " : "Curator not credited";
  if (name) element.append(person(name));
}

function setFaces(element, names) {
  if (names.length) {
    element.innerHTML = names.slice(0, 3).map(portrait).join("");
  } else {
    element.replaceChildren(template("faces-empty"));
  }
}

function card(path, kind, palette, authorsBySlug) {
  const authors = new Set();
  for (const guide of path.featured_sub_objective || []) {
    const name = authorsBySlug.get(guide.slug);

    if (name) authors.add(name);
  }

  const tile = template("card").firstElementChild;
  tile.dataset.palette = palette;

  const link = tile.querySelector(".team-path");
  link.href = href("map", path.slug);
  link.prepend(template(`${kind}-poster`));
  tile.querySelector(".team-meta").prepend(template(`${kind}-badge`));
  tile.querySelector("[data-guide-count]").textContent = count(
    path.guides_total,
    "guide",
  );

  if (path.duration_minutes) {
    const duration = tile.querySelector("[data-duration]");
    duration.hidden = false;
    duration.lastElementChild.textContent = `${path.duration_minutes} min`;
  }

  tile.querySelector(".bp-forward").textContent = path.title;
  setCurator(tile.querySelector(".team-curator"), path.curator);

  if (path.summary) {
    const blurb = tile.querySelector(".team-blurb");
    blurb.hidden = false;
    blurb.textContent = path.summary;
  }

  setFaces(tile.querySelector(".team-faces"), [...authors]);

  return tile;
}

function workLink(node, path) {
  const link = template("work").firstElementChild;
  link.href = href("guide", node.slug, { path, node: node.id });
  link.lastElementChild.textContent = node.title;

  return link;
}

function credit(name, works, path) {
  const row = template("credit").firstElementChild;
  row.prepend(person(name), workLink(works[0], path));

  if (works.length > 1) {
    const more = row.querySelector("details");
    more.hidden = false;
    more.querySelector("summary span").textContent = count(
      works.length - 1,
      "more guide",
    );
    for (let i = 1; i < works.length; i++)
      more.append(workLink(works[i], path));
  }

  return row;
}

function bindCredits(tile, path, authorsBySlug, { get, signal }, refreshMedia) {
  const details = tile.querySelector(".team-authors");
  const status = details.querySelector(".notice");
  const retry = details.querySelector("button");
  let loaded = false;
  let pending = false;

  async function loadAuthors() {
    if (!details.open || loaded || pending || signal.aborted) return;

    retry.hidden = true;
    setNotice(status, "Loading guide authors…", "info");
    pending = true;
    let data;
    try {
      data = await get(`/objectives/${encodeURIComponent(path.slug)}`);
    } catch {
      if (signal.aborted) return;

      setNotice(status, "Couldn’t load guide authors.", "error");
      retry.hidden = false;
      return;
    } finally {
      pending = false;
    }

    if (signal.aborted) return;

    const { objective, snapshot } = data;
    const works = new Map();
    for (const node of snapshot.nodes) {
      const name = authorsBySlug.get(node.slug);

      if (!name || node.request_id) continue;

      if (!works.has(name)) works.set(name, []);
      works.get(name).push(node);
    }

    if (objective.curator !== path.curator) {
      setCurator(tile.querySelector(".team-curator"), objective.curator);
    }

    const names = [...works.keys()].sort(alphabet.compare);
    setFaces(details.querySelector(".team-faces"), names);

    if (names.length)
      details.querySelector(".team-byline").textContent = count(
        names.length,
        "guide author",
      );

    const list = details.querySelector("ul");
    for (const name of names)
      list.append(credit(name, works.get(name), path.slug));

    setNotice(
      status,
      names.length ? "" : "No guide authors are credited in this path.",
    );
    loaded = true;
    refreshMedia();
  }

  details.ontoggle = loadAuthors;
  retry.onclick = () => {
    details.querySelector("summary").focus();
    loadAuthors();
  };
}

export async function render(ctx) {
  const { root, signal, guides, objectives } = ctx;

  if (signal.aborted) return;
  if (!objectives.length) {
    root.replaceChildren(template("page"));
    root.querySelector(".teams-search").remove();
    return;
  }

  const { entries, subjects, bySlug } = await catalogueIndex(ctx);

  if (signal.aborted) return;

  const paths = entries
    .filter(({ type }) => type === "maps")
    .sort((a, b) => alphabet.compare(a.item.title, b.item.title));
  const categories = subjects.filter(
    ({ paths: items }) => items.length && items.length < paths.length,
  );
  const authorsBySlug = new Map();
  for (const { slug, author } of guides) {
    if (author) authorsBySlug.set(slug, author);
  }

  const page = template("page").firstElementChild;
  page.querySelector(".teams-empty").remove();
  page.append(template("browser"));
  const input = page.querySelector(".teams-search input");
  const resultCount = page.querySelector(".catalogue-count");
  const picker = page.querySelector(".teams-picker");
  const list = page.querySelector(".teams-cards");
  const empty = page.querySelector(".teams-empty");
  let selected = "";

  if (paths.length === 2) list.classList.add("teams-pair");
  if (categories.length) {
    for (const subject of categories) {
      const chip = template("subject").firstElementChild;
      chip.dataset.subject = subject.slug;
      chip.append(template(`${motif(subject.text)}-badge`), subject.name);
      picker.append(chip);
    }
  } else {
    picker.remove();
  }

  const chips = page.querySelectorAll(".teams-picker button");

  const refreshMedia = watchMedia(ctx);
  const palettes = new Map();
  const candidates = [];
  const tiles = new Map();
  for (const { item, tags, text } of paths) {
    const kind = motif(text);
    const palette = palettes.get(kind) || 0;
    palettes.set(kind, palette + 1);
    const tile = card(item, kind, palette % 4, authorsBySlug);
    bindCredits(tile, item, authorsBySlug, ctx, refreshMedia);
    list.append(tile);

    const team = candidate("path", item, { tags });
    candidates.push(team);
    tiles.set(team.key, tile);
  }

  root.replaceChildren(page);
  refreshMedia();

  const inSubject = ({ tags }) =>
    tags.some((tag) => bySlug.get(tag.slug)?.slug === selected);

  function show(hits) {
    let next = list.firstElementChild;

    // Moving a card drops focus inside it, so move only cards out of rank order.
    for (const { key } of hits) {
      const tile = tiles.get(key);
      tile.hidden = false;

      if (tile === next) next = next.nextElementSibling;
      else list.insertBefore(tile, next);
    }

    for (; next; next = next.nextElementSibling) next.hidden = true;

    empty.hidden = hits.length !== 0;
    resultCount.textContent =
      hits.length === paths.length
        ? count(hits.length, "team")
        : `${hits.length} of ${count(paths.length, "team")}`;
  }

  function syncFilters() {
    const url = href("teams", "", { subject: selected, q: input.value.trim() });
    history.replaceState(history.state, "", url);
  }

  input.value = ctx.params.get("q") || "";
  const initial = bySlug.get(ctx.params.get("subject"))?.slug;

  if (categories.some((subject) => subject.slug === initial)) selected = initial;

  function paintSelection() {
    for (const chip of chips)
      chip.setAttribute("aria-pressed", String(chip.dataset.subject === selected));

    if (picker.scrollWidth <= picker.clientWidth) return;

    const active = picker.querySelector('[aria-pressed="true"]');
    const bounds = picker.getBoundingClientRect();
    const rect = active.getBoundingClientRect();

    if (rect.left < bounds.left) picker.scrollLeft += rect.left - bounds.left;
    else if (rect.right > bounds.right) picker.scrollLeft += rect.right - bounds.right;
  }

  paintSelection();

  const teamSearch = bindSearch({
    input,
    signal,
    anchor: page.querySelector(".teams-search"),
    source: () => (selected ? candidates.filter(inSubject) : candidates),
    onResults: show,
    onInput: syncFilters,
  });

  function select(slug) {
    selected = slug;
    paintSelection();
    syncFilters();
    teamSearch.refresh();
  }

  for (const chip of chips) chip.onclick = () => select(chip.dataset.subject);
  empty.querySelector("button").onclick = () => {
    input.value = "";
    select("");
    input.focus();
  };
}
