import { href } from "./shared.js";
import { setNotice } from "./src/primitives/notice.js";
import { portrait, preview, watchMedia } from "./previews.js";
import { readMap } from "./src/data/graph.js";
import { publicRequest } from "./src/data/account.js";
import { editionImages } from "./src/data/images.js";
import { bindReaderActions, score } from "./src/features/reader-actions.js";
import { bindSearch, candidate } from "./src/features/search.js";
import { illustration, studies } from "./studies.js";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export async function render(ctx) {
  if (ctx.page === "teachers") return directory(ctx);
  if (ctx.page === "teacher") return teacher(ctx);
  return guide(ctx);
}

function clone(id) {
  return document.getElementById(id).content.firstElementChild.cloneNode(true);
}

function setDate(time, value) {
  time.dateTime = value ?? "";
  time.textContent = dateFormat.format(new Date(value));
}

function dailyPicks(teachers, today) {
  const day =
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86400000;
  const shelves = [...teachers.values()];
  const picks = [];

  // Visit different teachers first, then sample across their archives.
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < shelves.length; i++) {
      const works = shelves[(day + i) % shelves.length];

      if (round >= works.length) continue;

      const stride = Math.max(1, Math.floor(works.length / 3));
      picks.push(works[(day + round * stride) % works.length]);

      if (picks.length === 3) return picks;
    }
  }
  return picks;
}

function guideTile(work, withCredit) {
  const { slug, variant, title, author, tags, duration_minutes } = work;
  const tile = clone("teacher-tile-template");
  const open = tile.querySelector(".rd-open");
  const cover = open.querySelector(".rd-cover");
  const duration = cover.querySelector("small");
  open.href = href("guide", slug, { variant });
  cover.insertAdjacentHTML("afterbegin", preview(work));

  if (duration_minutes) duration.textContent = `${duration_minutes} min`;
  else duration.remove();

  open.querySelector("h3").textContent = title;
  const meta = open.querySelector("p");
  const credit = tile.querySelector(".rd-credit");

  if (withCredit) {
    meta.remove();
    credit.href = href("teacher", author);
    credit.textContent = author;
    credit.insertAdjacentHTML("afterbegin", portrait(author));
  } else {
    credit.remove();
    setDate(meta.querySelector("time"), work.created_at);
    const topic = tags?.[0]?.name;

    if (topic) meta.append(" · ", topic);
  }

  return tile;
}

function channel(name, works, refreshMedia) {
  const shelf = clone("teacher-channel-template");
  const signature = shelf.querySelector(".rd-signature");
  signature.href = href("teacher", name);
  signature.firstElementChild.textContent = name;
  signature.insertAdjacentHTML("afterbegin", portrait(name));

  const tiles = shelf.querySelector(".rd-tiles");
  function fill(start) {
    const end = Math.min(start + 3, works.length);
    const batch = [];
    for (let i = start; i < end; i++) batch.push(guideTile(works[i], false));

    tiles.replaceChildren(...batch);
  }
  fill(0);

  if (works.length <= 3) return shelf;

  const controls = clone("teacher-channel-controls-template");
  const [prev, next] = controls.children;
  prev.setAttribute("aria-label", `Previous guides by ${name}`);
  next.setAttribute("aria-label", `Next guides by ${name}`);
  shelf.querySelector(".rd-heading").append(controls);
  let start = 0;
  function turn(step) {
    start += step;
    prev.disabled = start === 0;
    next.disabled = start + 3 >= works.length;
    fill(start);
    refreshMedia();
  }
  prev.addEventListener("click", () => turn(-3));
  next.addEventListener("click", () => turn(3));

  return shelf;
}

function directory(ctx) {
  const { root, guides } = ctx;
  const teachers = new Map();
  for (const work of guides) {
    if (!work.author) continue;
    if (!teachers.has(work.author)) teachers.set(work.author, []);
    teachers.get(work.author).push(work);
  }

  if (!teachers.size) {
    root.append(clone("teachers-empty-template"));
    return;
  }

  const refreshMedia = watchMedia(ctx);
  const names = [...teachers.keys()].sort((a, b) => a.localeCompare(b));
  const today = new Date();
  const picks = dailyPicks(teachers, today);
  const page = clone("teachers-template");
  const roster = page.querySelector(".rd-roster nav");
  const links = names.map((name) => {
    const link = clone("teacher-roster-entry-template");
    const label = link.firstElementChild;
    link.href = href("teacher", name);
    label.prepend(name);
    label.querySelector("small").textContent = count(
      teachers.get(name).length,
      "guide",
    );
    link.insertAdjacentHTML("afterbegin", portrait(name));
    roster.append(link);

    return link;
  });

  const daily = page.querySelector(".rd-daily");
  setDate(daily.querySelector("time"), today.toISOString());
  const tiles = daily.querySelector(".rd-tiles");
  for (const work of picks) tiles.append(guideTile(work, true));

  const field = page.querySelector(".rd-roster .rd-search");
  const status = page.querySelector(".rd-matches");
  const channels = page.querySelector(".rd-channels");
  root.append(page);

  const browsing = new Map(
    [...teachers].map(([name, works]) => [
      name,
      works.filter((work) => !picks.includes(work)),
    ]),
  );
  const candidates = [...teachers].flatMap(([name, works]) => [
    candidate("person", { username: name, guides: works }),
    ...works.map((work) => candidate("guide", work)),
  ]);

  function found(hits) {
    const shelves = new Map();

    for (const { kind, item } of hits) {
      const name = kind === "person" ? item.username : item.author;

      if (!shelves.has(name)) shelves.set(name, []);
      if (kind === "guide") shelves.get(name).push(item);
    }

    // A teacher found without a matching guide shows the whole shelf.
    for (const [name, works] of shelves)
      if (!works.length) shelves.set(name, teachers.get(name));

    return shelves;
  }

  function list(hits, q) {
    const shelves = q ? found(hits) : browsing;
    let total = 0;
    daily.hidden = Boolean(q);
    channels.replaceChildren();
    for (const [name, works] of shelves) {
      if (!works.length) continue;

      total += works.length;
      channels.append(channel(name, works, refreshMedia));
    }
    links.forEach((link, i) => {
      link.hidden = Boolean(q) && !shelves.has(names[i]);
    });
    status.textContent = !q
      ? ""
      : total
        ? `${count(total, "guide")} by ${count(shelves.size, "teacher")}`
        : "No teachers or guides match this search.";
    refreshMedia();
  }

  const input = field.querySelector("input");
  input.value = ctx.params.get("q") || "";
  bindSearch({
    input,
    signal: ctx.signal,
    source: () => candidates,
    onResults: list,
    onInput: (q) => history.replaceState(history.state, "", href("teachers", "", { q })),
    anchor: field,
  });
}

async function teacher(ctx) {
  const { root, id, get, guides, objectives, history, signal } = ctx;
  const { profile, activity } = await get(
    `/profiles/${encodeURIComponent(id)}`,
  );
  if (signal.aborted) return;

  const refreshMedia = watchMedia(ctx);
  const name = profile.username;
  const alternatives = activity
    .filter(
      (item) =>
        item.content_kind === "guide" &&
        item.is_variant &&
        item.status === "published",
    )
    .map((item) => ({
      slug: item.base_slug,
      variant: item.target_slug,
      title: item.title,
      author: name,
      created_at: item.created_at,
      tags: item.subjects,
    }));
  const authored = guides.filter((item) => item.author === name);
  const curated = objectives.filter((item) => item.curator === name);
  const shelves = [
    ["Guides", authored.map((item) => candidate("guide", item))],
    ["Explanations", alternatives.map((item) => candidate("guide", item))],
    ["Paths", curated.map((item) => candidate("path", item))],
  ].filter(([, works]) => works.length);
  const page = clone("teacher-template");
  const header = page.querySelector(".rd-profile");
  const signature = header.querySelector(".rd-signature");
  header.querySelector(".rd-back").href = href("teachers");
  signature.querySelector("h1").textContent = profile.display_name || `@${name}`;
  const handle = header.querySelector("[data-handle]");

  if (profile.display_name) handle.textContent = `@${name}`;
  else handle.remove();
  signature.insertAdjacentHTML("afterbegin", portrait(name));

  const bio = header.querySelector("p");

  if (profile.bio) bio.textContent = profile.bio;
  else bio.remove();

  const last = history.find(
    (visit) => !visit.local && !visit.edition && visit.author === name,
  );
  const resume = header.querySelector(".rd-return");

  if (last) {
    resume.href = href("guide", last.slug, {
      ...(last.path && { path: last.path, node: last.node }),
      ...(last.view && { view: last.view }),
      ...(last.route && { route: last.route }),
      ...(last.focus && { focus: last.focus }),
      ...(last.variant && { variant: last.variant }),
    });
    resume.append(last.title ?? "");
  } else {
    resume.remove();
  }

  const filters = page.querySelector(".rd-filters");
  const results = page.querySelector(".rd-results");
  const empty = page.querySelector(".rd-empty");

  if (shelves.length) {
    empty.remove();
  } else {
    filters.remove();
    results.remove();
  }

  root.append(page);
  refreshMedia();

  if (!shelves.length) return;

  const collections = filters.querySelector(".rd-collections");
  const switchable = shelves.length > 1;
  shelves.forEach(([label, works], i) => {
    const tab = document.createElement(switchable ? "button" : "strong");
    const number = document.createElement("span");
    number.className = "rd-number";
    number.textContent = works.length;
    tab.append(label, " ", number);

    if (switchable) {
      tab.type = "button";
      tab.setAttribute("aria-pressed", String(i === 0));
    }

    collections.append(tab);
  });

  let selected = 0;
  const field = filters.querySelector(".rd-search");
  const buttons = collections.querySelectorAll("button");

  function list(hits) {
    const [label] = shelves[selected];
    results.replaceChildren();
    for (const hit of hits) results.append(workRow(hit));

    if (!hits.length) {
      const status = document.createElement("p");
      status.className = "rd-empty";
      status.setAttribute("role", "status");
      status.textContent = `No ${label.toLowerCase()} match this search.`;
      results.append(status);
    }
  }

  const { refresh } = bindSearch({
    input: field.querySelector("input"),
    signal,
    source: () => shelves[selected][1],
    onResults: list,
    anchor: field,
  });
  buttons.forEach((button, i) =>
    button.addEventListener("click", () => {
      buttons[selected].setAttribute("aria-pressed", "false");
      selected = i;
      button.setAttribute("aria-pressed", "true");
      refresh();
    }),
  );
}

function workRow({ kind, item, url }) {
  const row = clone("teacher-work-template");
  row.href = url;
  row.querySelector("strong").textContent = item.title;
  const meta = row.querySelector("small");
  setDate(meta.querySelector("time"), item.created_at);
  const topics = item.tags?.map((tag) => tag.name).join(" · ");

  if (topics) meta.append(" · ", topics);

  row.querySelector(".rd-length").textContent =
    kind === "path"
      ? count(item.guides_total, "guide")
      : item.duration_minutes
        ? `${item.duration_minutes} min`
        : "";

  return row;
}

async function versions(get, endpoint) {
  const { variants, total } = await get(`${endpoint}/variants?limit=100`);
  if (variants.length === total) return variants;

  const all = variants.slice();
  for (let page = 2; (page - 1) * 100 < total; page++) {
    const next = await get(`${endpoint}/variants?limit=100&page=${page}`);
    all.push(...next.variants);
  }
  return all;
}

function explanation(item, slug, selected, placement) {
  const choice = clone("guide-explanation-template");
  choice.querySelector("span span").textContent =
    (item.title ?? "") + (item.is_canonical ? " · Main" : "");
  choice.querySelector("small").textContent =
    (item.author || item.byline || "Deleted account") +
    (item.mature ? " · 18+" : "");
  choice.querySelector("[data-score]").textContent = score(item.votes || item);

  if (selected ? item.slug === selected : item.is_canonical)
    choice.setAttribute("aria-current", "page");
  else choice.href = href("guide", slug, { ...placement, variant: item.slug });

  return choice;
}

function showExplanations(details, variants, slug, selected, placement) {
  const main = variants.find((item) => item.is_canonical);
  // A topic without a main guide has no text, so even one choice must show.
  const choosing = !main && !selected && variants.length > 0;

  if (variants.length < 2 && !choosing) {
    details.remove();
    return;
  }

  const label =
    main && selected && selected !== main.slug
      ? `Explaining “${main.title}”`
      : "Main guide";
  details.open = choosing;
  details.querySelector("summary span").textContent = main
    ? `${label} · ${variants.length} explanations`
    : `Explanations · ${variants.length}`;
  const choices = details.querySelector(".rd-choices");
  const check = details.querySelector("template");
  for (const item of variants) {
    const choice = explanation(item, slug, selected, placement);

    if (choice.hasAttribute("aria-current"))
      choice.append(check.content.cloneNode(true));

    choices.append(choice);
  }
}

function manuscript(prose, edition, renderers) {
  const { body, format, images, title, summary } = edition;
  const { markdown, publicContent, renderMath, unread } = renderers;

  // Older Community editions only exist as HTML. Only this renderer knows the
  // names that Community editions give their pictures.
  if (format === "html" || images?.length) {
    prose.replaceChildren(
      publicContent({ format, body, images: unread(images) }),
    );
    renderMath(prose);
  } else {
    prose.innerHTML = markdown(body || "");
  }
  const first = prose.firstElementChild;

  if (first?.matches("h1") && first.textContent.trim() === title.trim())
    first.remove();

  if (summary && !prose.firstElementChild?.textContent.includes(summary)) {
    const lead = document.createElement("p");
    lead.className = "rd-summary";
    lead.textContent = summary;
    prose.prepend(lead);
  }
  if (!prose.childElementCount)
    prose.textContent = "This guide has no text yet.";
}

function showNotices(before, disclaimers) {
  for (const type of disclaimers) {
    const notice = before.parentElement
      .querySelector("[data-disclaimer]")
      .content.firstElementChild.cloneNode(true);

    setNotice(
      notice,
      ["medical", "financial", "legal"].includes(type)
        ? `For learning only. This guide is not ${type} advice.`
        : type,
    );
    before.before(notice);
  }
}

function showConnections(nav, links, local) {
  if (!links?.length) {
    nav.remove();
    return;
  }

  for (const link of links) {
    const anchor = clone("guide-related-link-template");
    anchor.href = href("guide", link.slug, { local });
    anchor.firstElementChild.textContent = link.title;
    nav.append(anchor);
  }
}

async function mapContext({ get, id: slug, params }, path) {
  // The world has no objective. Like a study, it only links back to its map.
  if (path === "world" || studies.some((study) => study.slug === path)) {
    const options = {
      node: slug,
      view: params.get("view"),
      route: params.get("route"),
    };

    return {
      placement: { path, ...options },
      mapLink: href("map", path, {
        ...options,
        variant: params.get("variant"),
      }),
    };
  }

  const { objective, snapshot } = await get(
    `/objectives/${encodeURIComponent(path)}`,
  );
  const { items: steps } = readMap(snapshot, []);
  const current =
    steps.find(
      (step) => step.id === params.get("node") && step.slug === slug,
    ) || steps.find((step) => step.slug === slug);
  const node = current?.id || "";
  const index = steps.indexOf(current);
  const options = {};
  if (params.get("focus") === "1") options.focus = "1";
  if (params.get("view") === "list") options.view = "list";
  const mapLink = href(
    "map",
    path,
    node ? { node, ...options, variant: params.get("variant") } : options,
  );
  const stepHref = (step) =>
    step.slug
      ? href("guide", step.slug, {
          path,
          node: step.id,
          variant: step.variant || step.variant_slug,
          ...options,
        })
      : href("map", path, { node: step.id, ...options });
  return {
    placement: { path, node, ...options },
    mapLink,
    order: { steps, index, title: objective.title, stepHref },
  };
}

function showPath(reader, context) {
  const panel = reader.querySelector(".rd-path");
  const neighbors = reader.querySelector(".rd-neighbors");

  if (!context?.order) {
    reader.querySelector('[aria-controls="rd-path"]').remove();
    panel.remove();
    neighbors.remove();
    return;
  }

  const { steps, index, title, stepHref } = context.order;

  if (index >= 0)
    panel.querySelector(".eyebrow").textContent =
      `${index + 1} of ${steps.length}`;

  const mapTitle = panel.querySelector(".rd-map-title");
  mapTitle.href = context.mapLink;
  mapTitle.textContent = title;
  const list = panel.querySelector("ol");
  steps.forEach((step, i) => {
    const row = clone("guide-step-template");
    const anchor = row.firstElementChild;
    const [number, label] = anchor.children;

    if (i === index) {
      anchor.setAttribute("aria-current", "step");
      anchor.tabIndex = -1;
    } else {
      anchor.href = stepHref(step);
    }

    number.textContent = step.number;

    if (step.slug) label.firstElementChild.remove();

    label.append(step.title ?? "");
    list.append(row);
  });

  if (index < 0) {
    neighbors.remove();
    return;
  }

  const [prev, next] = neighbors.children;

  function setNeighbor(anchor, step) {
    if (!step) {
      anchor.remove();
      return;
    }

    anchor.href = stepHref(step);

    if (!step.slug) anchor.firstElementChild.append(" · Request");

    anchor.append(step.title ?? "");
  }

  setNeighbor(prev, steps[index - 1]);
  setNeighbor(next, steps[index + 1]);

  if (!neighbors.childElementCount) neighbors.remove();
}

function showContents(reader, headings) {
  const toc = reader.querySelector(".rd-toc");

  if (!headings.length) {
    reader.querySelector('[aria-controls="rd-toc"]').remove();
    toc.remove();
    return;
  }

  const level = Math.min(...headings.map((h) => Number(h.tagName[1])));
  const list = toc.querySelector("ol");
  for (const heading of headings) {
    const row = clone("guide-heading-template");
    const button = row.firstElementChild;
    button.classList.toggle("rd-subhead", Number(heading.tagName[1]) > level);
    button.textContent = heading.textContent.trim();
    list.append(row);
  }
}

function margins(reader, headings, signal) {
  const bar = reader.querySelector(".rd-bar");
  const panels = Array.from(
    bar.querySelectorAll("[aria-controls]"),
    (button) => ({
      button,
      nav: reader.querySelector(
        `:scope > #${button.getAttribute("aria-controls")}`,
      ),
    }),
  );
  if (!panels.length) return;

  function reveal(nav) {
    const here = nav.querySelector("[aria-current]");
    if (!here || nav.hidden) return;
    if (
      here.offsetTop < nav.scrollTop ||
      here.offsetTop + here.offsetHeight > nav.scrollTop + nav.clientHeight
    ) {
      nav.scrollTop = here.offsetTop - nav.clientHeight / 3;
    }
  }
  function show({ button, nav }, open) {
    nav.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) reveal(nav);
  }
  let compact;
  function layout(width) {
    const next = width < (panels.length === 2 ? 980 : 780);
    if (next === compact) return;
    compact = next;
    reader.classList.toggle("rd-compact", compact);
    for (const panel of panels) show(panel, !compact);
  }
  layout(reader.clientWidth);
  const resize = new ResizeObserver(([entry]) =>
    layout(entry.contentRect.width),
  );
  resize.observe(reader);
  signal.addEventListener("abort", () => resize.disconnect(), { once: true });

  function closeMenus() {
    if (compact) for (const panel of panels) show(panel, false);
  }
  for (const panel of panels) {
    panel.button.addEventListener("click", () => {
      const opening = panel.nav.hidden;
      closeMenus();
      show(panel, opening);
      if (compact && opening) {
        const target =
          panel.nav.querySelector("[aria-current]") ||
          panel.nav.querySelector("a, button");
        target?.focus({ preventScroll: true });
      }
    });
  }
  function dismiss(event) {
    if (
      compact &&
      !panels.some(
        ({ button, nav }) =>
          button.contains(event.target) || nav.contains(event.target),
      )
    )
      closeMenus();
  }
  document.addEventListener("click", dismiss, { signal });
  document.addEventListener("focusin", dismiss, { signal });
  document.addEventListener(
    "keydown",
    (event) => {
      if (!compact || event.key !== "Escape") return;
      const active = panels.find(({ nav }) => !nav.hidden);
      if (active) {
        closeMenus();
        active.button.focus();
      }
    },
    { signal },
  );

  if (!headings.length) return;
  const toc = reader.querySelector(":scope > .rd-toc");
  const jumps = toc.querySelectorAll("button");
  let current;
  function mark(i) {
    if (current === i) return;
    jumps[current]?.removeAttribute("aria-current");
    current = i;
    jumps[i].setAttribute("aria-current", "location");
    reveal(toc);
  }
  jumps.forEach((button, i) =>
    button.addEventListener("click", () => {
      closeMenus();
      headings[i].tabIndex = -1;
      headings[i].focus({ preventScroll: true });
      headings[i].scrollIntoView({ block: "start" });
      mark(i);
    }),
  );
  function follow() {
    const top = bar.getBoundingClientRect().bottom + 24;
    mark(
      Math.max(
        0,
        headings.findLastIndex(
          (heading) => heading.getBoundingClientRect().top <= top,
        ),
      ),
    );
  }
  window.addEventListener("scroll", follow, { passive: true, signal });
  follow();
}

async function loadGuide({ id, params, get, signal }) {
  const requested = params.get("variant");

  if (params.get("local") === "1") {
    const query = new URLSearchParams({ slug: id });

    if (requested) query.set("variant", requested);

    const result = await publicRequest(`/reader?${query}`, { signal }).catch(
      (error) => {
        if (error.status === 404) return null;

        throw error;
      },
    );

    if (!result) return null;

    const { guide, variants, connections } = result;

    if (!guide) return { choices: variants };
    guide.prerequisites = connections.filter((item) => item.prerequisite);
    guide.follow_ups = connections.filter((item) => !item.prerequisite);

    return {
      info: guide,
      variants,
      selected: guide.variant,
      local: "1",
      gated: guide.mature,
    };
  }

  const endpoint = `/guides/${encodeURIComponent(id)}`;
  const [result, choices] = await Promise.all([
    get(requested ? `${endpoint}/${encodeURIComponent(requested)}` : endpoint),
    versions(get, endpoint),
  ]).catch((error) => {
    if (error.status === 404) return [];

    throw error;
  });

  if (!result) return null;
  if (result.variant_id === null) return choices.length ? { choices } : null;

  const info = result.variant || result;
  const selected = requested || "";
  const gated =
    info.content_access !== "allowed" || info.disclaimers?.includes("mature");

  return { info, variants: choices, selected, gated: Boolean(gated) };
}

async function guide(ctx) {
  const { params, signal } = ctx;
  const path = params.get("local") !== "1" && params.get("path");
  const [data, context, ...modules] = await Promise.all([
    loadGuide(ctx),
    path && mapContext(ctx, path),
    import("./src/components/markdown.js"),
    import("./src/features/community-article.js"),
  ]);

  if (signal.aborted) return;

  const local = params.get("local") === "1" ? "1" : undefined;

  if (!data) {
    const panel = clone("guide-access-template");
    const link = panel.querySelector("a");
    setNotice(
      panel.querySelector(".notice"),
      local
        ? "This explanation isn’t published in the local catalogue."
        : "This guide isn’t available. It may have been withdrawn.",
      "warning",
    );
    link.href = href("explore", "", local ? { local } : { type: "guides" });
    link.textContent = local ? "Browse local guides" : "Browse guides";
    link.hidden = false;
    ctx.root.append(panel);
    return;
  }
  if (data.choices) {
    const panel = clone("guide-access-template");
    const list = document.createElement("nav");
    setNotice(
      panel.querySelector(".notice"),
      "This topic has no main guide yet. Choose an explanation.",
      "info",
    );
    list.className = "rd-choices";
    list.setAttribute("aria-label", "Explanations");
    list.append(
      ...data.choices.map((item) =>
        explanation(item, ctx.id, "", {
          ...context?.placement,
          local,
          subject: params.get("subject"),
          by: params.get("by"),
        }),
      ),
    );
    panel.append(list);
    ctx.root.append(panel);
    return;
  }

  const renderers = Object.assign({}, ...modules);
  let layout;
  function draw(unlocked) {
    layout?.abort();
    layout = new AbortController();
    const lifetime = AbortSignal.any([signal, layout.signal]);

    return showGuide(ctx, data, context, renderers, unlocked, lifetime);
  }

  return bindReaderActions(ctx, data, draw);
}

function showGuide(ctx, data, context, renderers, unlocked, signal) {
  const { root, id } = ctx;
  const { info, variants, selected, local, gated } = data;
  const edition = info.current || info;
  const alternate = selected ? { variant: selected } : {};
  const placement = local ? { local } : context?.placement || {};
  const allowed = !gated || Boolean(unlocked);
  const title = edition.title || "Guide";
  const author = info.author || "";
  // Only local guides say this. A kept name of a deleted account has no page.
  const linked = author && info.has_profile !== false;
  const work = { slug: id, title, author, ...alternate, ...placement };
  const byline = local
    ? href("explore", "", { local, author })
    : href("teacher", author);

  const reader = clone("guide-template");
  const back = reader.querySelector(".rd-bar a");
  const subject = ctx.params.get("subject");
  const by = ctx.params.get("by");
  back.href =
    context?.mapLink ||
    href("explore", "", local ? { local, subject, author: by } : { type: "guides", subject });

  if (context) {
    back.querySelector(".rd-long").textContent = "Back to path";
    back.querySelector(".rd-brief").textContent = "Path";
  }

  showPath(reader, context);

  const head = reader.querySelector(".rd-head");
  head.querySelector("h1").textContent = title;
  const credit = head.querySelector(".rd-byline");
  if (author) {
    if (linked) credit.href = byline;
    credit.querySelector(".rd-stamp").textContent = initials(author);
    credit.querySelector(".bp-forward").textContent = author;
  } else {
    credit.textContent = info.byline || "Deleted account";
  }

  const meta = head.querySelector(".rd-meta");
  const [duration, publication, official] = meta.children;

  if (info.duration_minutes)
    duration.textContent = `${info.duration_minutes} min read`;
  else duration.remove();
  if (edition.created_at) setDate(publication, edition.created_at);
  else publication.remove();
  if (!info.is_official) official.remove();

  for (const tag of info.tags || []) {
    const query = local || ctx.subjects.some((subject) => subject.slug === tag.slug)
      ? { subject: tag.slug, local }
      : { q: tag.name, type: "guides" };
    const anchor = document.createElement("a");
    anchor.href = href("explore", "", query);
    anchor.textContent = tag.name;
    meta.append(anchor);
  }

  showExplanations(
    head.querySelector(".rd-versions"),
    variants,
    id,
    selected,
    { ...placement, subject, by },
  );

  const sheet = reader.querySelector(".rd-sheet");
  const figure = sheet.querySelector("figure");
  showNotices(
    figure,
    (info.disclaimers || []).filter((type) => type !== "mature"),
  );
  const cover = allowed && !selected && !local ? illustration(id) : "";

  if (local || gated) {
    const labels = [local && "Local catalogue", gated && "18+ · Mature content"];
    meta.append(labels.filter(Boolean).join(" · "));
  }

  if (cover) figure.innerHTML = cover;
  else figure.remove();

  const copy = sheet.querySelector(".rd-copy");
  let headings = [];

  if (allowed) {
    const prose = copy.firstElementChild;
    const { format, body, summary, images } = unlocked || edition;
    // Each source names the edition in its own way.
    const text = {
      id: edition.edition_id ?? edition.revision_id ?? edition.id,
      title,
      format,
      body,
      summary,
      images,
    };

    manuscript(prose, text, renderers);

    // The text shows first. A picture that cannot be read leaves its description.
    if (text.images?.length)
      editionImages(text.id, text.images, signal, Boolean(unlocked))
        .then((images) => renderers.showImages(prose, images))
        .catch((error) => {
          if (!signal.aborted) console.error(error);
        });

    if (prose.childElementCount > 1)
      headings = [...prose.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter((h) =>
        h.textContent.trim(),
      );
  } else {
    copy.remove();
  }

  showContents(reader, headings);

  const [background, following] = sheet.querySelectorAll(
    ":scope > .rd-related",
  );
  const showRelated = allowed && !context;
  showConnections(background, showRelated && info.prerequisites, local);
  showConnections(following, showRelated && info.follow_ups, local);

  const tools = sheet.querySelector(":scope > .rd-end > .rd-end-tools");
  const more = tools.querySelector(".text-link");
  if (linked) {
    more.href = byline;
    more.firstElementChild.textContent = `More by ${author}`;
  } else {
    more.remove();
  }

  const teach = tools.querySelector(".btn");
  const save = reader.querySelector(".rd-save");

  if (allowed) {
    teach.href = href("write", "", { source: id, ...alternate, local });
  } else {
    teach.remove();
    save.remove();
  }

  root.replaceChildren(reader);
  margins(reader, headings, signal);

  if (!allowed) return reader;

  const saveLabel = save.querySelector(".rd-long");

  function showSaved(saved) {
    save.setAttribute("aria-pressed", String(saved));
    const action = saved ? "Remove from library" : "Save to library";
    save.title = `${action} · ${ctx.shelfLabel}`;
    save.setAttribute("aria-label", save.title);
    saveLabel.textContent = saved ? "Saved" : "Save";
  }
  showSaved(
    ctx.saved.some(
      (item) =>
        item.kind === "guide" &&
        item.slug === id &&
        !item.edition &&
        (item.local || "") === (work.local || "") &&
        (item.variant || "") === selected,
    ),
  );
  save.disabled = Boolean(ctx.shelfUnavailable);
  save.addEventListener("click", async () => {
    if (signal.aborted || ctx.shelfUnavailable) return;

    save.disabled = true;
    try {
      const next = await ctx.toggleSave({ kind: "guide", ...work });

      if (!signal.aborted && next !== undefined) showSaved(next);
    } finally {
      save.disabled = Boolean(ctx.shelfUnavailable);
    }
  });
  ctx.visit({ path: "", node: "", ...work });

  if (unlocked) {
    copy.tabIndex = -1;
    copy.focus({ preventScroll: true });
    copy.scrollIntoView({ block: "start" });
  }

  return reader;
}

function initials(name) {
  const words = name.match(/[\p{L}\p{N}]+/gu) || [name];

  return words.length > 1
    ? words[0][0] + words[1][0]
    : Array.from(words[0]).slice(0, 2).join("");
}
