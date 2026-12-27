import { esc, forward, href, icon } from "./shared.js";
import { catalogueIndex, newestFirst } from "./catalogue.js";
import { portrait, preview, watchMedia } from "./previews.js";
import { readMap } from "./src/data/graph.js";
import {
  bindSearch,
  candidate,
  guideLink,
  rank,
} from "./src/features/search.js";
import {
  authorLink,
  authorName,
  editionLabel,
  publishedOn,
} from "./src/features/editions.js";
import { showSources } from "./src/features/source.js";
import { previewGraph } from "./walkthrough.js";
import { mountSubjectFollows } from "./src/features/subject-follows.js";
import { mountDirectory } from "./directory.js";

const pageSize = 20;
const previewLimit = 14;
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const url = (...args) => esc(href(...args));
// The source of the Explore page that is open. Every link to Explore keeps it.
let source;
const topicURL = (subject, type) =>
  href("explore", "", { subject, type, source });
const kindByType = { maps: "path", guides: "guide" };

function previewNode(item, number = "", style = "") {
  const label = item.request_id ? `${number} Request` : number;

  return `<span class="bx-node${item.request_id ? " bx-request" : ""}" ${style}>
    ${label ? `<small>${label}</small>` : ""}<span>${esc(item.title)}</span>
  </span>`;
}

function taggedGuides(subject) {
  const guides = subject.guides.slice(0, 5);
  const more = subject.guides.length - guides.length;

  return `${guides    .map((guide) => `<a class="bx-node" href="${esc(guideLink({ ...guide, subject: subject.slug }))}">${esc(guide.title)}</a>`).join("")}
    ${more ? `<a class="bx-more" href="${esc(topicURL(subject.slug, "guides"))}">${forward(`${more} more guides`)}</a>` : ""}`;
}

function pathLink(part, path, label, params) {
  const link = part(".bx-more");
  link.href = href("map", path.slug, params);
  link.firstElementChild.textContent = label;

  return link;
}

async function pathPreview(snapshot, path, part) {
  const { items, edges, orders } = readMap(snapshot, []);
  const included = items.filter((item) => item.is_included);
  const visible = included.slice(0, previewLimit);
  const shown = new Set(visible);
  const links = edges.filter(
    ({ from, to }) => shown.has(from) && shown.has(to),
  );

  if (!visible.length) return [pathLink(part, path, "Open path")];

  let content;

  if (links.length) {
    const plan = await previewGraph({ items: visible, edges: links });
    content = `<div class="bx-graph" style="width:${plan.width}px;height:${plan.height}px">
      <svg aria-hidden="true" width="${plan.width}" height="${plan.height}">${plan.lines}</svg>
      ${plan.boxes.map(({ item, x, y, w, h }) => previewNode(item, "", `style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"`)).join("")}
    </div>`;
  } else {
    // An editorial sequence is not a prerequisite. Keep separate routes to separate targets.
    const lanes = [];
    const ordered = new Set();
    for (const sequence of orders.values()) {
      const steps = sequence.filter((item) => shown.has(item));

      if (steps.length < 2) continue;

      for (const step of steps) ordered.add(step);
      lanes.push(
        `<ol class="bx-order">${steps.map((step, i) => `<li>${previewNode(step, String(i + 1).padStart(2, "0"))}</li>`).join("")}</ol>`,
      );
    }

    const loose = visible.filter((item) => !ordered.has(item));

    if (loose.length)
      lanes.push(
        `<div class="bx-loose">${loose.map((item) => previewNode(item)).join("")}</div>`,
      );

    content = lanes.join("");
  }

  const viewport = part(".bx-viewport");
  viewport.href = href("map", path.slug);
  viewport.setAttribute("aria-label", `Open full map: ${path.title ?? ""}`);
  viewport.firstElementChild.innerHTML = content;

  const more = included.length - visible.length;

  return more
    ? [
        viewport,
        pathLink(part, path, `${more} more in this path`, { view: "list" }),
      ]
    : [viewport];
}

function diagram(ctx, plate, { subjects, bySlug }, syncURL) {
  const template = document.getElementById("explore-diagram-template").content;
  const part = (selector) => template.querySelector(selector).cloneNode(true);

  // Start on a subject with a choice of paths and a small enough index to browse.
  const initial = subjects.reduce((best, next) =>
    next.paths.length > best.paths.length ||
    (next.paths.length === best.paths.length &&
      next.guides.length < best.guides.length)
      ? next
      : best,
  );
  const preview = bySlug.get(ctx.params.get("preview"));
  let position = subjects.indexOf(preview ?? initial);
  let subject,
    selected,
    revision = 0;

  const fit = new ResizeObserver(([entry]) => {
    const sheet = plate.querySelector(".bx-sheet");

    if (!sheet || !entry.contentRect.width) return;

    // Keep the lettering legible on long paths and fade the cropped edge.
    const scale = Math.min(
      1,
      268 / sheet.offsetHeight,
      Math.max(0.72, entry.contentRect.width / sheet.offsetWidth),
    );
    sheet.style.zoom = scale;
    sheet.parentElement.classList.toggle(
      "bx-cropped",
      sheet.offsetWidth * scale > entry.contentRect.width + 1,
    );
  });
  ctx.signal.addEventListener("abort", () => fit.disconnect(), { once: true });

  async function choose(index) {
    selected = index;
    const token = ++revision;
    const path = subject.paths[index];
    const field = plate.querySelector(".bx-field");
    plate.dataset.path = index ? path.slug : "";
    fit.disconnect();
    field.replaceChildren(part("[data-loading]"));

    try {
      const { snapshot } = await ctx.get(
        `/objectives/${encodeURIComponent(path.slug)}`,
      );

      if (ctx.signal.aborted || token !== revision) return;

      const thumbnail = await pathPreview(snapshot, path, part);

      if (ctx.signal.aborted || token !== revision) return;

      field.replaceChildren(...thumbnail);

      // Measure the header: scaling the sheet cannot resize it.
      fit.observe(plate.querySelector(".bx-map-head"));
    } catch {
      if (ctx.signal.aborted || token !== revision) return;

      field.replaceChildren(
        template.querySelector("[data-error]").content.cloneNode(true),
        pathLink(part, path, "Open path"),
      );
    }
  }

  function show(filter) {
    const next = filter || subjects[position];
    if (next === subject && plate.hasAttribute("data-filtered") === !!filter)
      return;
    const savedPath = !subject && ctx.params.get("path");
    subject = next;
    revision++;
    plate.dataset.preview = filter ? "" : subject.slug;
    plate.dataset.path = "";
    plate.toggleAttribute("data-filtered", !!filter);

    const paths = subject.paths;
    const origin = part(".bx-origin");
    const stepper = origin.querySelector(".bx-stepper");

    if (!filter && subjects.length > 1)
      stepper.querySelector("span").textContent =
        `${position + 1} / ${subjects.length}`;
    else stepper.remove();

    const subjectLink = origin.querySelector("h2 a");
    subjectLink.href = topicURL(subject.slug, filter ? "guides" : undefined);
    subjectLink.firstElementChild.textContent = subject.name;
    origin.querySelector(".eyebrow").textContent =
      `${paths.length ? `${count(paths.length, "path")} · ` : ""}${count(subject.guides.length, "guide")}`;

    if (!paths.length) {
      fit.disconnect();
      const direct = part(".bx-direct");
      const tagged = direct.querySelector(".bx-tagged");

      if (subject.guides.length) {
        direct.querySelector("p").remove();
        tagged.innerHTML = taggedGuides(subject);
      } else tagged.remove();

      direct.prepend(origin);
      plate.replaceChildren(direct);

      return;
    }

    const index = Math.max(
      0,
      paths.findIndex((path) => path.slug === savedPath),
    );
    const head = part(".bx-map-head");
    const select = head.querySelector("select");
    const pathTitle = head.querySelector(".bx-path-choice > span");

    if (paths.length > 1) {
      pathTitle.remove();
      for (const [i, path] of paths.entries())
        select.add(new Option(path.title, i));

      select.selectedIndex = index;
    } else {
      select.parentElement.remove();
      pathTitle.textContent = paths[0].title;
    }

    head.prepend(origin);
    plate.replaceChildren(head, part(".bx-field"));
    choose(index);
  }

  plate.addEventListener("change", (event) => {
    choose(Number(event.target.value));
    syncURL();
  });
  plate.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const { move, retry } = button.dataset;
    if (move) {
      position = (position + Number(move) + subjects.length) % subjects.length;
      show();
      plate
        .querySelector(`[data-move="${move}"]`)
        .focus({ preventScroll: true });
      syncURL();
    } else if (retry !== undefined) choose(selected);
  });
  return show;
}

function result(template, { item, kind, tags, url: workURL }, subject) {
  const path = kind === "path";
  const { edition } = item;
  const author = path ? item.curator : item.author;
  const row = template.cloneNode(true);
  row.insertAdjacentHTML("afterbegin", icon(path ? "map" : "book-open"));
  const title = row.querySelector(".bx-title");
  title.href = !path && subject ? guideLink({ ...item, subject }) : workURL;
  title.textContent = item.title;
  const links = tags.map(
    (tag) => `<a href="${esc(topicURL(tag.slug))}">${esc(tag.name)}</a>`,
  );

  if (author)
    links.push(
      `<a class="bx-by" href="${edition ? esc(authorLink(author)) : url("teacher", author)}">@${esc(author)}</a>`,
    );
  else if (edition) links.push(esc(authorName(author, item.byline)));

  row.querySelector(".bx-tags").innerHTML = links.join(" · ");
  row.querySelector(".bx-work > span").textContent = [
    path ? "Path" : "Guide",
    path ? count(item.guides_total, "guide") : item.knowledge_type,
    item.duration_minutes && `${item.duration_minutes} min`,
    edition && editionLabel(item),
    item.mature && "18+",
    edition && publishedOn(item.created_at),
  ]
    .filter(Boolean)
    .join(" · ");

  return row;
}

function pathResult(template, { item, tags }) {
  const row = template.cloneNode(true);
  const details = row.querySelector(".bx-tags");
  const list = details.firstElementChild;
  list.href = href("map", item.slug, { view: "list" });
  list.append(` ${count(item.guides_total, "guide")}`);
  details.insertAdjacentHTML(
    "beforeend",
    `${item.duration_minutes ? ` · ${esc(item.duration_minutes)} min` : ""}${tags.map((tag) => ` · <a href="${esc(topicURL(tag.slug, "maps"))}">${esc(tag.name)}</a>`).join("")}`,
  );

  const title = row.querySelector("h2 a");
  title.href = href("map", item.slug);
  title.firstElementChild.textContent = item.title;
  const summary = row.querySelector("p");

  if (item.summary) summary.textContent = item.summary;
  else summary.remove();

  const curator = row.querySelector(".bx-curator");

  if (item.curator) {
    curator.href = href("teacher", item.curator);
    curator.querySelector("strong").textContent = `@${item.curator}`;
    curator.insertAdjacentHTML("afterbegin", portrait(item.curator));
  } else curator.remove();

  const featured = item.featured_sub_objective;
  const section = row.querySelector(".bx-featured");

  if (!featured?.length) {
    section.remove();
  } else {
    section.style.setProperty("--bx-count", featured.length);
    section.querySelector("h3").textContent = count(
      featured.length,
      "featured guide",
    );
    const sequence = section.querySelector("ol");
    const guideTemplate =
      sequence.querySelector("template").content.firstElementChild;
    sequence.replaceChildren();
    for (const guide of featured) {
      const tile = guideTemplate.cloneNode(true);
      const link = tile.firstElementChild;
      link.href = guideLink({
        slug: guide.slug,
        variant: guide.variant,
        path: item.slug,
      });
      link.firstElementChild.innerHTML = preview(guide);
      link.lastElementChild.textContent = guide.title;
      sequence.append(tile);
    }
  }

  return row;
}

export async function render(ctx) {
  const { root, params } = ctx;
  source = ctx.source;

  if (params.get("local") === "1") {
    const { renderLocalGuides } = await import("./src/features/local-guides.js");

    if (ctx.signal.aborted) return;

    return renderLocalGuides(ctx);
  }

  const index = await catalogueIndex(ctx);

  if (ctx.signal.aborted) return;

  const { subjects, bySlug } = index;
  const candidates = index.entries.map(({ type, item, tags }) =>
    candidate(kindByType[type], item, { tags }),
  );
  const refreshMedia = watchMedia(ctx);
  // A filter is offered only when this catalogue has something for it.
  const hasPaths = ctx.objectives.length > 0;
  const hasKinds = ctx.guides.some((guide) => guide.knowledge_type);
  const hasLengths = candidates.some(({ item }) => item.duration_minutes);
  const hasGuides = hasPaths || hasKinds;
  // Browse aliases together, but never infer an account follow from a name.
  let slug = params.get("subject") || "";

  // A chosen subject shows its works, never the list of subjects.
  let type = [
    hasPaths && "maps",
    hasGuides && "guides",
    !slug && "subjects",
  ].includes(params.get("type"))
    ? params.get("type")
    : "";
  const category = params.get("knowledge_type");
  let knowledge =
    hasKinds &&
    type !== "maps" &&
    type !== "subjects" &&
    ["practical", "theoretical"].includes(category)
      ? category
      : "";
  if (knowledge) type = "guides";
  let listOnly = params.get("view") === "list";
  let previewing = params.has("preview") || params.has("path");
  let page = Number.parseInt(params.get("p"), 10) || 1;
  const subject = bySlug.get(slug)?.slug ?? slug;
  const template = document.getElementById("explore-template");
  root.replaceChildren(template.content.cloneNode(true));

  const find = (selector) => root.querySelector(selector);
  const subjectCount = find(".catalogue-count");
  const subjectTotal = count(subjects.length, "subject");
  const search = find("[name=q]");
  const { placeholder, ariaLabel } = search;
  const clearSearch = find(".bx-search button");
  const topic = find("[name=subject]");
  const guidePicker = find(".bx-guide-picker select");
  const types = find(".bx-types");
  const categories = find(".bx-reveal");
  types.querySelector("[data-type=maps]").hidden = !hasPaths;
  find(".bx-guide-types").hidden = !hasGuides;
  guidePicker.parentElement.hidden = !hasGuides;
  categories.hidden = !hasKinds;

  for (const kind of ["practical", "theoretical"])
    guidePicker.querySelector(`[value=${kind}]`).hidden = !hasKinds;
  const sort = find("[name=sort]");
  const plate = find(".bx-plate");
  const toggle = find(".bx-toggle");
  const [mapIcon, listIcon, toggleLabel] = toggle.children;
  const reset = find(".bx-reset");
  const pages = find(".bx-pages");
  const pagePicker = pages.querySelector("select");
  const [previous, next] = pages.querySelectorAll("button");
  const results = find(".bx-results");
  const status = find(".bx-meta [role=status]");
  const list = find(".bx-matches ul");
  const empty = find(".bx-empty");
  const rowTemplate = find("#explore-result-template").content
    .firstElementChild;
  const pathTemplate = find("#explore-path-template").content.firstElementChild;

  search.value = params.get("q") || "";

  if (subject && !bySlug.has(subject))
    topic.add(new Option("Unknown subject", subject));

  for (const s of subjects) topic.add(new Option(s.name, s.slug));

  topic.value = subject;
  const follows = mountSubjectFollows(ctx);
  follows.choose(bySlug.has(slug) ? slug : "");

  const directoryView = find(".bx-directory");
  const directory = mountDirectory({
    ctx,
    section: directoryView,
    subjects,
    topicURL,
    onLetter() {
      search.value = "";
      refresh();
    },
  });

  if (type === "subjects") directory.open();

  const bestMatch = sort.querySelector('[value="best"]');
  const sortKey = params.get("sort");
  sort.querySelector('[value="shortest"]').hidden = !hasLengths;

  if (["title", "newest", hasLengths && "shortest", "best"].includes(sortKey))
    sort.value = sortKey;

  const clearURL = href("explore", "", { source });
  reset.href = clearURL;

  if (candidates.length) {
    empty.querySelector("a").href = clearURL;
  } else {
    empty.querySelector("h2").textContent = "The catalogue is empty";
    empty.querySelector("a").remove();
  }

  const showDiagram = subjects.length && diagram(ctx, plate, index, syncURL);
  const byTitle = new Intl.Collator("en", {
    numeric: true,
    sensitivity: "base",
  });

  function compare({ item: a }, { item: b }) {
    const key = sort.value;

    if (key === "newest") {
      const order = newestFirst(a, b);

      if (order) return order;
    }

    if (key === "shortest") {
      const first = a.duration_minutes || Infinity;
      const second = b.duration_minutes || Infinity;

      if (first !== second) return first - second;
    }

    return byTitle.compare(a.title, b.title);
  }

  let matches;
  // The first results come from the address, so only later results rewrite it.
  let restoring = true;

  function display() {
    const paths = type === "maps";
    const total = matches.length;
    const last = Math.ceil(total / pageSize);
    page = Math.max(1, Math.min(last, page));
    const offset = (page - 1) * pageSize;
    const end = Math.min(offset + pageSize, total);
    const range =
      last > 1
        ? `${offset + 1}–${end} of ${total}`
        : count(total, paths ? "path" : "result");
    status.textContent =
      !plate.hidden && !topic.value ? `All subjects · ${range}` : range;
    sort.parentElement.hidden = total < 2;
    empty.hidden = total > 0;
    list.hidden = !total;
    list.className = paths ? "bx-routes" : "bx-grid";

    if (total) {
      const rows = document.createDocumentFragment();
      const template = paths ? pathTemplate : rowTemplate;
      const makeRow = paths ? pathResult : result;
      for (let i = offset; i < end; i++)
        rows.append(makeRow(template, matches[i], slug));

      list.replaceChildren(rows);
    } else list.replaceChildren();

    pages.hidden = last < 2;

    if (!pages.hidden) {
      if (pagePicker.options.length !== last) {
        pagePicker.replaceChildren();
        for (let n = 1; n <= last; n++)
          pagePicker.add(new Option(`${n} / ${last}`, n));
      }

      pagePicker.selectedIndex = page - 1;
      previous.disabled = page === 1;
      next.disabled = page === last;
    }
  }

  function updateSources() {
    showSources(root, source, (other) =>
      href("explore", "", {
        source: other,
        q: search.value.trim(),
        ...(type === "subjects"
          ? { type }
          : {
              subject: slug,
              sort: sort.value === "newest" ? "" : sort.value,
              view: listOnly ? "list" : "",
            }),
      }),
    );
  }

  function syncURL() {
    const query = {
      source,
      q: search.value.trim(),
      type,
      ...(type === "subjects"
        ? { letter: directory.letter }
        : {
            subject: slug,
            knowledge_type: knowledge,
            sort: sort.value !== "newest" && sort.value,
            view: listOnly && "list",
            p: page > 1 && page,
            preview: !plate.hidden && plate.dataset.preview,
            path: !plate.hidden && plate.dataset.path,
          }),
    };
    const active = Object.fromEntries(
      Object.entries(query).filter(([, value]) => value),
    );
    window.history.replaceState(
      window.history.state,
      "",
      href("explore", "", active),
    );
    ctx.catalogueFilters(type, slug);
  }

  const inSubject = ({ tags }) =>
    !topic.value ||
    tags.some((tag) => bySlug.get(tag.slug)?.slug === topic.value);
  const inTab = ({ kind, item }) =>
    (!type || kind === kindByType[type]) &&
    (!knowledge || item.knowledge_type === knowledge);

  // Inactive tabs need their own literal pass over the subject. Meaning matches
  // arrive for the active tab only, so merge them into the enclosing totals.
  // The Subjects tab lists every subject, whichever one is chosen.
  function tally(hits, q) {
    const found = new Map(hits.map((hit) => [hit.key, hit]));
    const reach = type
      ? candidates.filter(inSubject).concat(directory.candidates)
      : directory.candidates;

    for (const hit of q ? rank(reach, q) : reach) found.set(hit.key, hit);

    const totals = {
      "": 0,
      guides: 0,
      maps: 0,
      subjects: 0,
      practical: 0,
      theoretical: 0,
    };

    for (const { kind, item } of found.values()) {
      if (kind === "subject") {
        totals.subjects++;
        continue;
      }

      totals[""]++;

      if (kind === "path") {
        totals.maps++;
      } else {
        totals.guides++;
        totals[item.knowledge_type]++;
      }
    }

    return totals;
  }

  function show(hits, q) {
    const totals = tally(hits, q);
    const active = knowledge || type;
    const listsSubjects = type === "subjects";

    for (const tab of types.querySelectorAll("button")) {
      const key = tab.dataset.category || tab.dataset.type;
      tab.setAttribute("aria-pressed", String(key === active));
      tab.querySelector("span").textContent = totals[key];
    }

    categories.inert = type !== "guides";

    for (const option of guidePicker.options) {
      option.textContent = `${option.dataset.label} ${totals[option.value || "guides"]}`;
    }

    guidePicker.value = type === "guides" ? active : "";
    bestMatch.hidden = !q;

    if (!q && sort.value === "best") sort.value = "newest";

    const filter = bySlug.get(topic.value);

    directoryView.hidden = !listsSubjects;
    results.hidden = listsSubjects;
    topic.parentElement.hidden = listsSubjects;
    search.placeholder = listsSubjects ? "Search subjects" : placeholder;
    search.ariaLabel = listsSubjects ? "Search subjects" : ariaLabel;
    subjectCount.textContent =
      listsSubjects && (q || directory.letter)
        ? `${hits.length} of ${subjectTotal}`
        : subjectTotal;

    clearSearch.hidden = !search.value;
    reset.hidden = !(q || type || topic.value);
    toggle.hidden = !showDiagram || !!(q || type || (topic.value && !filter));
    plate.hidden = toggle.hidden || listOnly || (!filter && !previewing);
    toggle.setAttribute("aria-expanded", String(!plate.hidden));
    mapIcon.toggleAttribute("hidden", !plate.hidden);
    listIcon.toggleAttribute("hidden", plate.hidden);
    toggleLabel.textContent = !plate.hidden
      ? "List only"
      : filter
        ? "Map"
        : "Subject preview";

    if (!plate.hidden) showDiagram(filter);

    if (listsSubjects) {
      directory.show(hits);
      refreshMedia();
    } else {
      matches = sort.value === "best" ? hits : hits.toSorted(compare);
      display();
    }

    updateSources();

    if (!restoring) syncURL();
  }

  function refresh() {
    page = 1;
    catalogueSearch.refresh();
  }

  function goTo(next) {
    page = next;
    display();
    syncURL();
    results.focus({ preventScroll: true });
    results.scrollIntoView({ block: "start" });
  }
  pages.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button) goTo(page + Number(button.dataset.delta));
  });
  pages.addEventListener("change", (event) => goTo(Number(event.target.value)));

  function filterBy(nextType, category = "") {
    if (type === nextType && knowledge === category) return;

    const leavesSubjects = type === "subjects";
    type = nextType;
    knowledge = category;

    if (type === "subjects") {
      slug = topic.value = "";
      follows.choose("");
      directory.open();
    } else if (leavesSubjects) {
      // The directory can change the follows that this panel has already read.
      directory.clearLetter();
      follows.refresh();
    }

    refresh();
  }

  types.addEventListener("click", (event) => {
    const button = event.target.closest("button");

    if (button)
      filterBy(button.dataset.type ?? "guides", button.dataset.category);
  });
  guidePicker.addEventListener("change", () => {
    filterBy("guides", guidePicker.value === "guides" ? "" : guidePicker.value);
  });
  toggle.addEventListener("click", () => {
    listOnly = !plate.hidden;
    previewing = !listOnly && !topic.value;
    refresh();
  });
  topic.addEventListener("change", () => {
    previewing = false;
    slug = topic.value;
    follows.choose(bySlug.has(slug) ? slug : "");
    refresh();
  });
  sort.addEventListener("change", refresh);
  clearSearch.addEventListener("click", () => {
    search.value = "";
    search.focus();
    refresh();
  });

  const catalogueSearch = bindSearch({
    input: search,
    signal: ctx.signal,
    anchor: find(".bx-search"),
    source: () =>
      type === "subjects"
        ? directory.inLetter()
        : candidates.filter((work) => inSubject(work) && inTab(work)),
    onInput: () => {
      page = 1;
      directory.clearLetter();
    },
    onResults: show,
  });
  restoring = false;
}
