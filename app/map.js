import { navigate } from "astro:transitions/client";
import {
  passNotice,
  resolveNotice,
  setNotice,
} from "./src/primitives/notice.js";
import { href } from "./shared.js";
import { studies, studyModel } from "./studies.js";

import { renderAtlas } from "./src/atlas/index.js";
import { number, readMap } from "./src/data/graph.js";
import { mapVariant } from "./src/data/map-variant.js";
import { bindMapBookmark } from "./src/features/map-bookmark.js";
import {
  guideCount,
  isWalkthrough,
  kind,
  mountMap,
} from "./src/features/map-stage.js";

const live = import.meta.env.BLUEPRINT_LIVE;

function optionalText(node, value) {
  if (value) node.textContent = value;
  else node.remove();
}

function fillTeacher(link, name) {
  if (!name) return link.remove();

  link.href = href("teacher", name);
  link.textContent = name;
}

function curatorLink(clone, username, id) {
  const link = clone("author").firstElementChild;
  const [image, label] = link.children;

  if (id) image.src = `/api/avatar/${encodeURIComponent(id)}`;
  else image.remove();

  link.href = href("teacher", username);
  label.textContent = `@${username ?? ""}`;

  return link;
}

const monthYear = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
});
const ordinal = new Intl.PluralRules("en-GB", { type: "ordinal" });
const suffix = { one: "st", two: "nd", few: "rd", other: "th" };

function fillDate(time, value) {
  const date = new Date(value);
  const day = date.getDate();

  time.dateTime = value;
  time.textContent = `${day}${suffix[ordinal.select(day)]} ${monthYear.format(date)}`;
}

function mapHeading(clone, objective, items, study) {
  const heading = clone(study ? "study-head" : "path-head").firstElementChild;
  const actions = heading.querySelector(".mp-actions");
  heading.querySelector("h1").textContent = objective.title;

  if (!live) {
    const picker = clone("study-picker").firstElementChild;
    const select = picker.querySelector("select");
    const shapeTest = select.lastElementChild;

    for (const { slug, title } of studies)
      select.add(new Option(title, slug), shapeTest);

    select.value = study?.slug ?? "";
    (study ? actions : heading.querySelector(".mp-byline")).append(picker);
  }

  actions.append(clone("heading-actions"));

  if (!items.length) actions.querySelector('[data-act="switch"]').remove();

  if (study) {
    for (const button of actions.querySelectorAll("[aria-haspopup]"))
      button.remove();

    heading.querySelector(".mp-summary").textContent = study.summary;

    return heading;
  }

  if (objective.curator)
    actions.before(curatorLink(clone, objective.curator, objective.curator_id));

  let requests = 0;
  for (const item of items) if (item.request_id) requests++;

  fillDate(heading.querySelector("time"), objective.created_at);
  heading.querySelector("[data-guides]").textContent = guideCount(
    items.length - requests,
  );
  optionalText(
    heading.querySelector("[data-requests]"),
    requests && `${requests} request${requests === 1 ? "" : "s"}`,
  );
  const duration = heading.querySelector("[data-duration]");

  if (objective.duration_minutes)
    duration.textContent = `${objective.duration_minutes} min`;
  else duration.parentElement.remove();

  optionalText(heading.querySelector(".mp-summary p"), objective.summary);
  heading.querySelector("[data-world]").hidden = !items.some((item) => item.slug);

  return heading;
}

function bindRecords(ctx, objective, clone) {
  const dialog = ctx.root.querySelector(".mp-head dialog");
  const records = dialog.querySelector(".mp-records");
  const status = dialog.querySelector(".notice");
  let latest = 0;

  async function open(kind) {
    const ticket = ++latest;
    const people = kind === "contributors";
    const path = `/objectives/${encodeURIComponent(objective.slug)}/${kind}`;
    dialog.querySelector("h2").textContent = people
      ? "Contributors"
      : "Revision history";
    records.replaceChildren();
    setNotice(status, "Loading…", "info");
    dialog.showModal();

    try {
      const result = await ctx.get(path);

      if (ctx.signal.aborted || ticket !== latest || !dialog.open) return;

      const fragment = document.createDocumentFragment();

      if (people) {
        for (const user of result.contributors)
          fragment.append(curatorLink(clone, user.username, user.id));

        setNotice(
          status,
          fragment.firstElementChild ? "" : "No contributors listed.",
        );
        records.replaceChildren(fragment);

        return;
      }

      const revisions =
        result.revisions.length < result.total
          ? result.revisions.slice()
          : result.revisions;
      for (let page = 2; revisions.length < result.total; page++) {
        const next = await ctx.get(`${path}?page=${page}`);

        if (ctx.signal.aborted || ticket !== latest || !dialog.open) return;
        if (!next.revisions.length) break;

        revisions.push(...next.revisions);
      }

      for (const r of revisions) {
        const section = clone("revision").firstElementChild;
        section.querySelector("h3").textContent = r.title;
        fillDate(section.querySelector("time"), r.published_at || r.created_at);
        fillTeacher(section.querySelector("a"), r.author);
        section.querySelector(".mp-meta span").textContent =
          r.id === objective.current_revision_id ? "Current" : r.status;
        optionalText(section.querySelector("p"), r.change_summary);
        fragment.append(section);
      }

      setNotice(
        status,
        fragment.firstElementChild ? "" : "No revisions listed.",
      );
      records.replaceChildren(fragment);
    } catch (error) {
      if (ctx.signal.aborted || ticket !== latest) return;

      setNotice(status, error.message, "error");
    }
  }

  for (const kind of ["contributors", "revisions"]) {
    ctx.root
      .querySelector(`[data-act="${kind}"]`)
      .addEventListener("click", () => open(kind), { signal: ctx.signal });
  }
}

function details(clone, item, params, multiple, study, near) {
  const detail = clone("detail");
  detail.querySelector("h2").textContent = item.title;
  const author = item.guide?.author;
  const duration = item.guide?.duration_minutes ?? item.guide?.minutes;
  const credit = detail.querySelector(".mp-credit");

  if (author || duration) {
    const [byline, minutes] = credit.children;

    if (author) byline.before("By ");

    fillTeacher(byline, author);
    optionalText(minutes, duration && `${duration} min`);
  } else credit.remove();

  const guide = detail.querySelector("[data-guide]");
  const request = detail.querySelector("[data-request]");

  if (item.members) {
    guide.remove();
    request.remove();
  } else if (item.request_id) {
    guide.remove();
    request.href = href("requests", "", { request: item.request_id });
  } else {
    request.remove();
    guide.href = href("guide", item.slug, params);
  }

  optionalText(
    detail.querySelector("[data-summary]"),
    item.summary || item.guide?.summary,
  );
  optionalText(detail.querySelector("[data-note]"), item.note);

  const links = detail.querySelector(".mp-links");
  function related(title, items, counts = false) {
    if (!items?.length) return;

    const section = clone("related").firstElementChild;
    section.firstElementChild.textContent = title;
    for (const item of items) {
      const button = clone("related-item").firstElementChild;
      button.dataset.pick = item.index;
      button.firstElementChild.textContent = item.number;
      const count = button.querySelector("small");
      count.before(item.title);
      optionalText(count, counts && guideCount(item.guideCount));
      section.append(button);
    }

    links.append(section);
  }

  related("In this group", item.members);
  if (item.parent) related("Part of", [item.parent]);
  if (study) related("From", item.before);
  else if (item.before.length) related("Prerequisites", item.before);
  else links.append(clone("no-prerequisites"));

  if (study?.tree && item.parent)
    related("Group leads to", item.parent.after, true);
  else related("Leads to", item.after, Boolean(study?.tree));

  related("Near", near);

  for (const { goal, path, i } of item.orders) {
    related(
      multiple
        ? `Order to ${goal.title}`
        : `Reading order · ${i + 1} of ${path.length}`,
      path.filter((_, j) => Math.abs(i - j) === 1),
    );
  }

  return detail;
}

// A near link has no direction, so each end lists the other.
function nearOf(model) {
  const lists = new Map();
  const add = (a, b) => {
    if (!lists.has(a)) lists.set(a, []);

    lists.get(a).push(b);
  };

  for (const { from, to } of model.near ?? []) {
    add(from, to);
    add(to, from);
  }

  return lists;
}

function fillLegend(key, model, study) {
  const reading = !study && model.orders.size > 0;
  const arrow = Boolean(study) || model.edges.length > 0;
  const label = key.querySelector("[data-reading]");
  const edge = key.querySelector("[data-edge]");

  key.querySelector(".mp-dashes").hidden = !reading || arrow;
  label.hidden = !reading;
  label.textContent = arrow ? "# Reading order" : "Reading order";
  key.querySelector(".mp-arrow").hidden = !arrow;
  edge.hidden = !arrow && reading;
  edge.textContent = study
    ? "Leads to"
    : arrow
      ? "Prerequisite"
      : model.items.length > 1
        ? "Independent guides"
        : "Single guide";
  key.insertAdjacentHTML(
    "beforeend",
    `<span class="mp-near-key" hidden><svg aria-hidden="true" width="25" height="4"><path class="mp-near" d="M1 2H24"/></svg>Near</span>`,
  );
}

function showUnavailable(root) {
  const templates = document.getElementById("map-template").content;
  const panel = templates.getElementById("mp-unavailable-template");
  root.replaceChildren(panel.content.cloneNode(true));
}

export async function render(ctx) {
  if (ctx.id === "world") return renderAtlas(ctx);

  const { root, id, params, signal } = ctx;
  // An old link can name one version of a path. A newer one must not replace it.
  const pinned = params.get("revision")?.toLowerCase();
  const study = !live && studies.find((entry) => entry.slug === id);
  let objective, model;

  if (study) {
    objective = study;
    model = studyModel(study, ctx.guides);
    document.title = `${study.title} · Bluelearn`;
  } else {
    const result = await ctx
      .get(`/objectives/${encodeURIComponent(id)}`)
      .catch((error) => {
        if (error.status !== 404) throw error;
      });

    if (signal.aborted) return;
    if (!result || (pinned && pinned !== result.objective.current_revision_id))
      return showUnavailable(root);

    objective = result.objective;
    document.title = `${objective.title} · Bluelearn`;
    model = readMap(result.snapshot, ctx.guides);
  }
  const { items, orders } = model;
  const near = nearOf(model);
  const requested = model.byId.get(params.get("node"));
  const variant = params.get("variant");

  if (requested?.slug && variant) {
    const alternate = await mapVariant(requested.slug, variant, signal);

    if (signal.aborted) return;

    requested.guide = alternate;
    requested.title = alternate.title;
    requested.summary = alternate.summary;
  }

  if (params.has("node") && !requested)
    passNotice("This item is no longer on the path.", "warning");

  const initial = requested || items[0];
  let bookmarkPosition = {};
  const tree = Boolean(study?.tree);
  const canOverview = tree;
  const overview = canOverview && params.get("view") === "overview";
  let showDetails = !!requested && !overview;
  const walkthrough = isWalkthrough(model, study);
  const canFocus = !study && walkthrough;
  const minZoom = tree ? 40 : 90;
  const templates = document.getElementById("map-template").content;
  const clone = (name) =>
    templates.getElementById(`mp-${name}-template`).content.cloneNode(true);
  const viewer = clone("layout").firstElementChild;
  viewer.prepend(mapHeading(clone, objective, items, study));
  const work = viewer.querySelector(".mp-work");

  if (!initial) {
    const empty = clone("empty").firstElementChild;
    empty.querySelector("a").href = href("explore", "", { type: "maps" });
    work.replaceWith(empty);
  } else {
    const frame = clone("stage").firstElementChild;

    if (!walkthrough) frame.querySelector(".mp-direction").remove();
    if (!canFocus) frame.querySelector('[data-act="focus"]').remove();
    if (!canOverview) frame.querySelector('[data-act="overview"]').remove();

    frame.querySelector('[data-act="fold-all"]').remove();

    fillLegend(frame.querySelector(".mp-key"), model, study);
    work.append(frame, clone("inspector"));
  }
  root.append(viewer);

  if (!study) bindRecords(ctx, objective, clone);
  const find = (selector) => viewer.querySelector(selector);
  find(".mp-studies select")?.addEventListener(
    "change",
    (event) => {
      navigate(href("map", event.target.value));
    },
    { signal },
  );
  const action = (name) => find(`[data-act="${name}"]`);
  bindMapBookmark(
    ctx,
    action("save"),
    { slug: id, title: objective.title, author: objective.curator },
    () => bookmarkPosition,
  );

  if (!initial) return;

  const viewport = find(".mp-viewport");
  const inspector = find(".mp-inspector");
  const jump = find(".mp-jump select");

  for (const item of items)
    jump.add(new Option(`${item.number} · ${item.title}`, item.index));

  const compact = () =>
    getComputedStyle(viewer).getPropertyValue("--mp-compact").trim() === "1";
  const picker = find(".mp-direction select");
  const drawing = `path:${id}:connections`;

  const stage = mountMap(viewport, model, {
    signal,
    study,
    selected: initial,
    direction: ctx.pathDirection,
    list: params.get("view") === "list",
    focus:
      canFocus &&
      (params.get("focus") === "1" ||
        (items.length > 32 && !params.has("node") && !params.has("focus"))),
    overview,
    onSelect(item, cause) {
      if (cause !== "fold") showDetails = true;

      update();
    },
    onDraw: () => resolveNotice(drawing),
    onError() {
      passNotice(
        "Could not draw the connections. Showing the list instead.",
        "warning",
        { key: drawing },
      );
      update();
    },
  });

  if (picker) {
    for (const [value, label] of Object.entries(ctx.directions))
      picker.add(new Option(label, value));

    picker.addEventListener(
      "change",
      () => {
        if (!ctx.setPathDirection(picker.value)) {
          picker.value = stage.view.direction;
          return;
        }

        stage.change({ direction: picker.value });
        update();
      },
      { signal },
    );
  }

  function update() {
    const view = stage.view;
    const { selected } = stage;
    const query = { node: selected.id };

    if (selected.guide?.variant) query.variant = selected.guide.variant;
    if (view.focus) query.focus = "1";
    if (view.list) query.view = "list";
    if (view.overview) query.view = "overview";

    if (canOverview) {
      const button = action("overview");
      button.hidden = view.list;
      button.setAttribute("aria-pressed", String(view.overview));
      button.querySelector("span").textContent = view.overview
        ? "Zoom to item"
        : "Whole tree";
      viewer.classList.toggle("mp-overview", view.overview);
    }

    if (picker) {
      picker.value = view.direction;
      viewer.dataset.direction = view.direction;
      find(".mp-direction span").textContent = ctx.directions[view.direction];
    }

    bookmarkPosition = query;

    if (!study)
      find("[data-world]").href = href("map", "world", {
        route: id,
        node: selected.slug,
        variant: query.variant,
      });

    history.replaceState(
      history.state,
      "",
      href("map", id, { ...query, revision: pinned }),
    );
    viewer.classList.toggle("mp-show", Boolean(selected && showDetails));
    viewer.classList.toggle("mp-listing", view.list);
    const toggle = action("switch");
    viewport.setAttribute("aria-label", view.list ? "List" : "Map");
    toggle.title = view.list ? "View map" : "View list";
    toggle.setAttribute("aria-label", toggle.title);
    const [listIcon, mapIcon, toggleLabel] = toggle.children;
    listIcon.toggleAttribute("hidden", view.list);
    mapIcon.toggleAttribute("hidden", !view.list);
    toggleLabel.textContent = toggle.title;

    find(".mp-near-key").hidden = !stage.lines.has("near");

    if (canFocus) {
      const button = action("focus");
      button.setAttribute("aria-pressed", String(view.focus));
      button.title = view.focus
        ? "Show the whole path"
        : "Show this item and its immediate connections";
      button.querySelector("span").textContent = view.focus
        ? "Clear focus"
        : "Focus path";
    }
    action("prev").disabled = selected.index === 0;
    action("next").disabled = selected.index === items.length - 1;
    const position = `${selected.number} / ${number(items.length)}`;
    find(".mp-nav span").textContent = `${kind(selected)} ${position}`;
    find(".mp-jump b").textContent = position;
    jump.value = String(selected.index);
    find(".mp-count").textContent = view.focus
      ? `${view.shown} of ${items.length} shown`
      : "";
    const placement = { path: id, ...query };
    find(".mp-info").replaceChildren(
      details(
        clone,
        selected,
        placement,
        orders.size > 1,
        study,
        near.get(selected),
      ),
    );
    inspector.scrollTop = 0;
  }

  function updateZoom() {
    const { zoom } = stage.view;

    action("reset").textContent = `${zoom}%`;
    action("minus").disabled = zoom === minZoom;
    action("plus").disabled = zoom === 140;
  }

  function dismiss() {
    showDetails = false;
    viewer.classList.remove("mp-show");
    stage.center({ focus: true });
  }

  jump.addEventListener("change", () => stage.select(items[jump.value]), {
    signal,
  });
  viewer.addEventListener(
    "click",
    (event) => {
      const button = event.target.closest("button");

      if (!button || button.disabled) return;

      const { pick, act } = button.dataset;

      if (pick != null) {
        stage.select(items[pick]);

        if (!event.detail) find(".mp-detail h2").focus({ preventScroll: true });

        return;
      }

      if (act == null) return;

      const view = stage.view;

      switch (act) {
        case "prev":
          return stage.select(items[stage.selected.index - 1]);
        case "next":
          return stage.select(items[stage.selected.index + 1]);
        case "close":
          return dismiss();
        case "inspect":
          viewer.classList.add("mp-show");
          showDetails = true;
          find(".mp-detail h2").focus({ preventScroll: true });
          return;
        case "focus":
          stage.change({ focus: !view.focus });
          return update();
        case "overview":
          showDetails = false;
          stage.change({ overview: !view.overview });
          return update();
        case "switch":
          stage.change({ overview: false, list: !view.list });
          return update();
        case "minus":
        case "plus":
        case "reset":
          stage.zoomTo(
            act === "reset" ? 100 : view.zoom + (act === "plus" ? 10 : -10),
          );
          return updateZoom();
        case "center":
          stage.center({ animate: true });
      }
    },
    { signal },
  );
  viewer.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key !== "Escape" ||
        event.target.closest("dialog") ||
        !compact() ||
        !showDetails
      )
        return;

      event.preventDefault();
      dismiss();
    },
    { signal },
  );
  update();
  updateZoom();

  await stage.ready;
}
