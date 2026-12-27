import { navigate } from "astro:transitions/client";
import { href } from "../../shared.js";
import { studies } from "../../studies.js";
import { readMap } from "../data/graph.js";
import { mapVariant } from "../data/map-variant.js";
import { bindMapBookmark } from "../features/map-bookmark.js";
import { copyFromWorldToMap, readMaps } from "../features/desk-maps.js";
import { openDraft } from "../features/drafts.js";
import { passNotice, setNotice } from "../primitives/notice.js";
import { buildGravityModel } from "./model.js";
import { readWorld } from "./landing.js";
import { DEFAULT_PREFS, PREF_OPTIONS, readPrefs, savePrefs } from "./prefs.js";
import { atlasList, mountAtlasStage } from "./stage.js";

const live = import.meta.env.BLUEPRINT_LIVE;

export async function renderAtlas(ctx) {
  const { root, params, signal } = ctx;
  const routeSlug = params.get("route");
  const [stored, path] = await Promise.all([
    readWorld(),
    routeSlug && !ctx.arrival && ctx.get(`/objectives/${encodeURIComponent(routeSlug)}`),
  ]);

  if (signal.aborted) return;

  const world = {
    ...stored,
    requests: live ? ctx.requests : (await import("../data/sample-requests.js")).sampleRequests(stored.guides),
  };

  let prefs = readPrefs();
  const dir = params.get("dir");

  if (PREF_OPTIONS.dir.options.some(({ value }) => value === dir))
    prefs = { ...prefs, dir };

  const node = params.get("node");
  const variant = params.get("variant");

  if (node && variant) {
    const index = world.guides.findIndex(guide => guide.slug === node);

    if (index >= 0) {
      const alternate = await mapVariant(node, variant, signal);
      world.guides = world.guides.with(index, {
        ...world.guides[index],
        ...alternate,
        minutes: alternate.duration_minutes,
      });
    }
  }

  if (signal.aborted) return;

  let model = buildGravityModel(world, ctx.guides, prefs);
  const subject = params.get("subject");
  const route = path ? routeThrough(model, routeSlug, path)
    : routeSlug && catalogueRoute(model, ctx.objectives.find(item => item.slug === routeSlug));
  const destination = subject && subjectPlace(model, subject, ctx);
  let planetId = destination?.planet ?? model.bodyById.get(params.get("planet"))?.id;
  let islandId = destination?.island ?? params.get("island");
  let selectedSlug = destination?.node ?? model.guideBySlug.get(node)?.slug;
  let listMode = params.get("view") === "list";

  if ((node && !selectedSlug) || (subject && !destination))
    passNotice("This item isn’t on the current world map.", "warning");
  else if (routeSlug && !route?.slugs.size)
    passNotice("No guides on this path are on the current world map.", "warning");

  if (!planetId && !selectedSlug) selectedSlug = route?.slugs.values().next().value;

  const template = document.getElementById("atlas-template");
  const shell = template.content.firstElementChild.cloneNode(true);
  const find = (selector) => shell.querySelector(selector);
  const action = (name) => find(`[data-act="${name}"]`);
  const viewport = find(".atl-stage");
  const list = find(".atl-list");
  const jump = find(".atl-jump select");
  const switchView = action("switch");
  const settings = find(".atl-settings");
  const gear = action("settings");
  const copy = bindCopy(shell, signal, route);

  let placement;
  const refreshBookmark = bindHeading(ctx, shell, route, () => placement);
  populate(shell, model, route);
  root.append(shell);
  const stage = mountAtlasStage(shell, {
    signal, onVisit: visit, onPick: pick, onDismiss: dismiss,
  });
  jump.addEventListener("change", () => pick(jump.value), { signal });
  shell.addEventListener("click", activate, { signal });
  document.addEventListener("keydown", escape, { signal });
  document.addEventListener("pointerdown", outside, { signal });
  document.addEventListener("focusin", outside, { signal });
  update();
  ctx.arrival?.enter?.(shell);

  function update() {
    // Follow a selected guide even when gravity moves it between a planet and the belt.
    const guide = model.guideBySlug.get(selectedSlug);

    if (guide) {
      const belt = model.beltBySlug.get(guide.slug);
      const local = belt && belt.nearestBodyId === planetId && prefs.standalone !== "hide";

      if (!local) planetId = guide.bodyId;
    }

    const body = model.bodyById.get(planetId);
    const islands = body?.islands ?? [];
    const all = islands.length > 0 && islandId === "all";
    const island = all ? null : islands.find(place => guide
      ? place.members.has(guide.slug) || place.belt.includes(guide)
      : place.id === islandId);
    islandId = all ? "all" : island?.id;

    const place = guide?.title || island?.title || (all && "All guides");
    const title = [route?.title, body?.title, place].filter(Boolean).join(" · ");
    placement = {
      title: title || "Every guide",
      planet: body?.id,
      island: islandId,
      node: guide?.slug,
      variant: guide?.variant,
      view: listMode ? "list" : undefined,
      route: route?.slug,
    };
    refreshBookmark();

    shell.dataset.motion = prefs.motion;
    shell.dataset.density = prefs.density;
    shell.dataset.dir = prefs.dir;
    viewport.hidden = listMode;
    list.hidden = !listMode;
    jump.value = selectedSlug ?? "";
    const [listIcon, mapIcon, label] = switchView.children;
    listIcon.toggleAttribute("hidden", listMode);
    mapIcon.toggleAttribute("hidden", !listMode);
    label.textContent = listMode ? "View map" : "View list";

    for (const button of shell.querySelectorAll("[data-pref]")) {
      const { pref, value } = button.dataset;
      button.setAttribute("aria-pressed", String(prefs[pref]) === value ? "true" : "false");
    }

    if (listMode) {
      atlasList(list, model, selectedSlug, pick, prefs.standalone, route);

      if (route) {
        for (const row of list.querySelectorAll("[data-slug]"))
          row.classList.toggle("is-route", route.slugs.has(row.dataset.slug));
      }
    } else {
      stage.render({ model, body, island, all, guide, prefs, route });
    }

    const address = href("map", "world", {
      planet: body?.id,
      island: islandId,
      node: selectedSlug,
      dir: prefs.dir,
      route: route?.slug,
      variant: guide?.variant,
      view: listMode ? "list" : null,
    });

    if (address !== location.pathname + location.search)
      history.replaceState(history.state, "", address);
  }

  function visit(id, topic) {
    planetId = id;
    islandId = topic;
    selectedSlug = null;

    update();
    viewport.focus({ preventScroll: true });
  }

  function pick(slug) {
    selectedSlug = slug;

    if (listMode || model.guideBySlug.get(slug)?.bodyId !== planetId) islandId = null;
    if (listMode) planetId = model.beltBySlug.get(slug)?.nearestBodyId;

    listMode = false;
    update();
    find(".atl-popover").focus({ preventScroll: true });
  }

  function dismiss() {
    if (!selectedSlug) return;
    const origin = viewport.querySelector(".atl-world .is-selected");
    selectedSlug = null;
    update();
    (origin?.isConnected ? origin : viewport).focus({ preventScroll: true });
  }

  function configure(patch) {
    const previous = prefs;
    prefs = savePrefs({ ...prefs, ...patch });

    if (previous.belt !== prefs.belt || previous.calculation !== prefs.calculation ||
        previous.requests !== prefs.requests) {
      model = buildGravityModel(world, ctx.guides, prefs);
      if (!model.guideBySlug.has(selectedSlug)) selectedSlug = null;
      populate(shell, model, route);
    }

    update();
  }

  function toggleSettings(open) {
    settings.hidden = !open;
    gear.setAttribute("aria-expanded", String(open));

    if (open) settings.scrollTop = 0;
  }

  function outside({ target }) {
    if (!settings.hidden && !settings.contains(target) && !gear.contains(target))
      toggleSettings(false);
  }

  function escape(event) {
    if (event.key !== "Escape" || event.defaultPrevented || listMode) return;
    if (document.querySelector("dialog[open]")) return;

    if (!settings.hidden) {
      toggleSettings(false);
      gear.focus({ preventScroll: true });
    } else if (selectedSlug) dismiss();
    else if (islandId) visit(planetId);
    else if (model.bodyById.has(planetId)) visit(null);
    else return;

    event.preventDefault();
  }

  function activate(event) {
    const button = event.target.closest("button");

    if (!button || button.disabled) return;

    const { act, pref, value } = button.dataset;

    if (pref) {
      if (button.getAttribute("aria-pressed") !== "true")
        configure({ [pref]: typeof DEFAULT_PREFS[pref] === "boolean" ? value === "true" : value });

      return;
    }

    switch (act) {
      case "switch":
        listMode = !listMode;

        return update();
      case "settings":
        return toggleSettings(settings.hidden);
      case "close-settings":
        toggleSettings(false);

        return gear.focus({ preventScroll: true });
      case "defaults":
        return configure(DEFAULT_PREFS);
      case "write-guide": {
        const { requestId: id, title, summary } = model.guideBySlug.get(selectedSlug);

        return openDraft((error) => passNotice(error, "error"), { kind: "request", id, title, summary });
      }
      case "copy-guide":
        return copy.guide(model.guideBySlug.get(selectedSlug));
      case "copy-body":
        return copy.planet(model.bodyById.get(planetId));
    }
  }
}

// Home already knows the featured reading order. Do not block the camera on
// fetching a full revision; a shared route URL still opens the complete path.
function catalogueRoute(model, objective) {
  if (!objective) return null;

  const slugs = new Set();
  const links = new Set();
  for (const { slug } of objective.featured_sub_objective ?? []) {
    if (model.guideBySlug.has(slug)) slugs.add(slug);
  }
  for (const slug of slugs) {
    for (const next of model.guideBySlug.get(slug).leadsTo)
      if (slugs.has(next)) links.add(`${slug} ${next}`);
  }

  return { slug: objective.slug, title: objective.title, slugs, links };
}

function subjectPlace(model, subject, ctx) {
  // A tag can span several planets. Prefer the place with the most matches,
  // using snapshot order to break ties, then try paths tagged with it.
  const counts = new Map();
  let best;
  let belt;
  for (const guide of model.guides) {
    if (guide.requestId || !guide.subjects.some(tag => tag.slug === subject)) continue;

    const body = model.bodyById.get(guide.bodyId);
    if (!body) {
      belt ??= guide.slug;
      continue;
    }

    const island = body.islands.find(place => place.members.has(guide.slug));
    const place = island ?? body;
    const count = (counts.get(place) ?? 0) + 1;
    counts.set(place, count);
    if (!best || count > best.count) best = { count, planet: body.id, island: island?.id };
  }
  if (best) return best;
  if (belt) return { node: belt };

  for (const slug of ctx.paths?.[subject] ?? []) {
    const path = ctx.objectives.find(item => item.slug === slug);
    const step = path?.featured_sub_objective?.find(item => model.guideBySlug.has(item.slug));
    if (step) return { node: step.slug };
  }
}

function routeThrough(model, slug, { objective, snapshot }) {
  const path = readMap(snapshot, []);
  const slugs = new Set();
  const links = new Set();

  for (const { slug } of path.items) {
    if (model.guideBySlug.has(slug)) slugs.add(slug);
  }
  for (const { from, to } of path.edges) {
    if (slugs.has(from.slug) && slugs.has(to.slug))
      links.add(`${from.slug} ${to.slug}`);
  }

  return { slug, title: objective.title, slugs, links };
}

function populate(shell, model, route) {
  const summary = shell.querySelector(".atl-summary");
  const jump = shell.querySelector(".atl-jump select");
  const count = model.planets.length;
  summary.textContent = `${guideCount(model.totalGuides)} · ${count} ${count === 1 ? "planet" : "planets"}`;

  if (model.belt.length) summary.append(` · ${model.belt.length} in the belt`);

  if (model.requestCount) summary.append(` · ${model.requestCount} open requests`);

  if (route) {
    const link = document.createElement("a");
    link.className = "text-link";
    link.href = href("map", route.slug);
    link.textContent = route.title;
    summary.append(` · ${route.slugs.size} on `, link);
  }

  jump.replaceChildren(jump.firstElementChild);
  for (const body of model.allBodies) append(body.title, body.guides);

  if (model.belt.length) append("Astral belt", model.belt);

  function append(label, guides) {
    const group = document.createElement("optgroup");
    group.label = label;

    for (const { title, slug, requestId } of guides)
      group.append(new Option(requestId ? `Request: ${title}` : title, slug));

    jump.append(group);
  }
}

function bindHeading(ctx, shell, route, placement) {
  const { signal } = ctx;
  const bookmark = shell.querySelector('[data-act="save"]');
  const item = { slug: "world", title: "Every guide" };
  document.title = `${route?.title ?? item.title} · Bluelearn`;

  if (!live) {
    const picker = shell.querySelector(".atl-studies");
    const select = picker.querySelector("select");
    picker.hidden = false;

    for (const { slug, title } of studies)
      select.add(new Option(title, slug), select.lastElementChild);

    select.addEventListener("change", () => navigate(href("map", select.value)), { signal });
  }

  const refresh = bindMapBookmark(ctx, bookmark, item, placement);
  if (!ctx.arrival) return refresh;

  bookmark.disabled = true;
  ctx.shelf.then((ready) => {
    if (!ready || signal.aborted) return;
    bookmark.disabled = false;
    refresh();
  });
  return () => {
    if (!bookmark.disabled) refresh();
  };
}

function bindCopy(shell, signal, route) {
  const dialog = shell.querySelector(".atl-copy");
  const error = dialog.querySelector(".notice");
  const notice = shell.querySelector(".atl-copied");
  const choices = dialog.querySelector(".atl-destinations");
  const form = dialog.querySelector("form");
  let stored, payload;

  dialog.querySelector('[data-act="cancel-copy"]').addEventListener(
    "click", () => dialog.close(), { signal },
  );
  choices.addEventListener("click", (event) => {
    const button = event.target.closest("button");

    if (button) save({ mapId: button.value });
  }, { signal });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    save({ newMapName: form.elements.mapName.value.trim() });
  }, { signal });
  signal.addEventListener("abort", () => dialog.close(), { once: true });

  return {
    guide(guide) {
      open({ type: "guide", guide: reference(guide) }, guide.title);
    },
    planet({ title, hue, guides, edges }) {
      const published = guides.filter(guide => !guide.requestId);
      open({
        type: "island",
        title,
        hue,
        guides: published.map(reference),
        edges: edges.filter(edge => !edge.request).map(({ from, to }) => [from, to]),
      }, `${title} · ${guideCount(published.length)}`);
    },
  };

  function reference({ slug, title, author, summary, variant }) {
    return { slug, title, author, summary, variant, path: "world", node: slug, route: route?.slug };
  }

  function open(source, title) {
    payload = source;
    stored = readMaps();
    dialog.querySelector(".atl-copy-title").textContent = title;
    notice.hidden = true;
    setNotice(error, stored.message ?? "");
    form.reset();
    form.hidden = Boolean(stored.message);
    choices.replaceChildren();

    for (const map of stored.maps) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "bp-forward";
      button.value = map.id;
      button.textContent = map.name;
      choices.append(button);
    }

    dialog.showModal();

    if (!form.hidden) (choices.firstElementChild ?? form.elements.mapName).focus();
  }

  function save(target) {
    const result = copyFromWorldToMap(stored, target, payload);

    if (!result.ok) return setNotice(error, result.message);

    dialog.close();
    notice.querySelector("a").href = href("maps", result.mapId);
    setNotice(notice, result.addedCount
      ? `Copied ${guideCount(result.addedCount)} to ${result.mapName}.`
      : `Already on ${result.mapName}.`);
  }
}

function guideCount(count) {
  return `${count} ${count === 1 ? "guide" : "guides"}`;
}
