import { watchMedia } from "../../previews.js";
import { illustration } from "../../studies.js";
import {
  cardHeight,
  clamp,
  graphPlan,
  readingPlan,
  studyPlan,
} from "../../walkthrough.js";
import { get } from "../data/api.js";
import { categories } from "../data/categories.js";

const live = import.meta.env.BLUEPRINT_LIVE;
// The compact form: number, title and reading time.
const titleCard = { w: 200, h: 120 };
const rich = { w: 268, h: 236, stepX: 352, stepY: 320, inset: 14 };
// The same saved places, with room for the adjacent rows and columns on a phone.
const pocket = { w: 100, h: 62, stepX: 108, stepY: 76, inset: 5, reach: 23 };
const groupHeader = 62;
// A hint for a near guide that is far away on the paper.
// enough: a card shows hints for the first four far guides in the order of
// `near`, so the hints stay about as tall as the card. The caller lists the
// others. Add a way to see more hints when readers miss a link.
const ghost = { w: 240, h: 68, reach: 28, most: 4 };
// Two cards with at most this much paper between them sit beside each other.
const beside = 220;

function visiblePart(model, selected, focus) {
  const visible =
    focus && new Set([selected, ...selected.before, ...selected.after]);

  if (focus) {
    for (const { path, i } of selected.orders) {
      if (i > 0) visible.add(path[i - 1]);
      if (i + 1 < path.length) visible.add(path[i + 1]);
    }
  }

  const items = focus
    ? model.items.filter((item) => visible.has(item))
    : model.items;
  const edges = focus
    ? model.edges.filter(({ from, to }) => visible.has(from) && visible.has(to))
    : model.edges;
  const groups = [];

  if (!model.edges.length) {
    for (const [goal, path] of model.orders) {
      if (focus && !path.includes(selected)) continue;

      groups.push({
        goal,
        items: focus ? path.filter((item) => visible.has(item)) : path,
      });
    }
  }

  const loose = groups.length
    ? items.filter((item) => !item.orders.length)
    : items;

  if (loose.length) groups.push({ items: loose });

  return { items, edges, groups };
}

function studyHeight(item, { h, inset } = rich) {
  if (!item.members) return h;
  if (item.folded) return groupHeader;

  return groupHeader + item.members.length * (h + inset);
}

function treePlan({ items, edges }, size) {
  const boxes = [];
  const { w, stepX, stepY } = size;

  for (const item of items) {
    if (!item.position) continue;

    const h = studyHeight(item, size);
    const x = item.position.x * stepX - w / 2;
    const y = item.position.y * stepY - h / 2;
    boxes.push({ item, x, y, w, h });
  }

  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  let width = 0;
  let height = 0;

  for (const box of boxes) {
    box.x -= left;
    box.y -= top;
    width = Math.max(width, box.x + box.w);
    height = Math.max(height, box.y + box.h);
  }

  return { boxes, width, height, ...studyLinks(boxes, edges) };
}

// A near link is a straight dotted line between the edges of two cards, with
// no arrowhead.
function nearLine(a, b) {
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  const dx = b.x + b.w / 2 - ax;
  const dy = b.y + b.h / 2 - ay;
  // The part of the line between the centres that is inside the box.
  const inside = (box) =>
    Math.min(box.w / 2 / Math.abs(dx), box.h / 2 / Math.abs(dy));
  const start = inside(a);
  const end = 1 - inside(b);

  return `<path class="mp-near" d="M${ax + dx * start} ${ay + dy * start}L${ax + dx * end} ${ay + dy * end}"/>`;
}

function nearLines(boxes, near) {
  const byItem = new Map(boxes.map((box) => [box.item, box]));
  let lines = "";

  for (const { from, to } of near)
    lines += nearLine(byItem.get(from), byItem.get(to));

  return lines;
}

function tileBox(tile) {
  const { left, top, width, height } = tile.style;

  return {
    x: parseFloat(left),
    y: parseFloat(top),
    w: parseFloat(width),
    h: parseFloat(height),
  };
}

// The longer of the two gaps between two boxes, across and down.
function paperBetween(a, b) {
  return Math.max(
    Math.abs(b.x + b.w / 2 - a.x - a.w / 2) - (a.w + b.w) / 2,
    Math.abs(b.y + b.h / 2 - a.y - a.h / 2) - (a.h + b.h) / 2,
  );
}

function overlaps(a, b, pad = 0) {
  return (
    a.x - pad < b.x + b.w &&
    b.x < a.x + a.w + pad &&
    a.y - pad < b.y + b.h &&
    b.y < a.y + a.h + pad
  );
}

// Phones use one hint per free side; the inspector lists any others.
// On desktop, prefer empty paper, then a side occupied only by quiet background cards.
function hintPlace(origin, count, taken, busy, hint) {
  const { w, h, reach } = hint;
  const height = count * (h - 1) + 1;
  const cx = origin.x + origin.w / 2;
  const cy = origin.y + origin.h / 2;
  const right = origin.x + origin.w;
  const bottom = origin.y + origin.h;
  const sides = [
    { x: right + reach, y: cy - height / 2, stub: `M${right} ${cy}h${reach}` },
    {
      x: origin.x - reach - w,
      y: cy - height / 2,
      stub: `M${origin.x} ${cy}h${-reach}`,
    },
    { x: cx - w / 2, y: bottom + reach, stub: `M${cx} ${bottom}v${reach}` },
    {
      x: cx - w / 2,
      y: origin.y - reach - height,
      stub: `M${cx} ${origin.y}v${-reach}`,
    },
  ];
  const free = (boxes) =>
    sides.find(
      ({ x, y }) => !boxes.some((box) => overlaps({ x, y, w, h: height }, box)),
    );

  return (
    free(taken) ??
    (hint === ghost ? free(busy) ?? sides[0] : null)
  );
}

// A lone guide sits in the middle. Its near guides take the sides, then below
// and above.
function nearPlan({ items, near }, size) {
  const w = size?.w ?? (live ? 240 : 220);
  const h = size?.h ?? cardHeight;
  const gap = 72;
  const sides = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  const place = (item, [sx, sy]) => ({
    item,
    x: sx * (w + gap),
    y: sy * (h + gap),
    w,
    h,
  });
  const lone = place(items[0], [0, 0]);
  const around = near.map(({ to }, i) => place(to, sides[i % sides.length]));
  const boxes = [lone, ...around];
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));

  for (const box of boxes) {
    box.x -= left;
    box.y -= top;
  }

  return {
    boxes,
    width: Math.max(...boxes.map((box) => box.x + w)),
    height: Math.max(...boxes.map((box) => box.y + h)),
    lines: nearLines(boxes, near),
  };
}

export function guideCount(count) {
  return `${count} ${count === 1 ? "guide" : "guides"}`;
}

function branchLabel(clone, { item, from, x, y, sx, sy }) {
  const button = clone("branch").firstElementChild;
  // The invitation starts at the arrowhead and grows into the destination's footprint.
  button.style.cssText = `left:${x}px;top:${y}px;transform:translate(${(sx - 1) * 50}%, ${(sy - 1) * 50}%)`;
  button.dataset.reveal = item.index;
  button.dataset.from = from.index;

  const count = button.querySelector("small");
  count.before(item.title);
  count.textContent = guideCount(item.guideCount);

  return button;
}

// Run straight to the destination centre when it faces the source. Otherwise turn in the gap.
function connector(vertical, start, end, from, to) {
  const point = (along, across) =>
    vertical ? `${across} ${along}` : `${along} ${across}`;
  const first = `M${point(start, from)}`;
  const last = `L${point(end, to)}`;

  if (from === to) return first + last;

  const mid = (start + end) / 2;
  const radius = Math.min(
    10,
    Math.abs(end - start) / 4,
    Math.abs(to - from) / 2,
  );
  const run = Math.sign(end - start) * radius;
  const turn = Math.sign(to - from) * radius;

  return `${first}L${point(mid - run, from)}Q${point(mid, from)} ${point(mid, from + turn)}L${point(mid, to - turn)}Q${point(mid, to)} ${point(mid + run, to)}${last}`;
}

function studyLinks(boxes, edges) {
  const byItem = new Map(boxes.map((box) => [box.item, box]));
  let branches;
  let lines = "";

  for (const { from, to } of edges) {
    const a = byItem.get(from);
    const b = byItem.get(to);
    const dx = b.x + b.w / 2 - (a.x + a.w / 2);
    const dy = b.y + b.h / 2 - (a.y + a.h / 2);
    const vertical =
      Math.abs(dy) - (a.h + b.h) / 2 > Math.abs(dx) - (a.w + b.w) / 2;
    const sign = Math.sign(vertical ? dy : dx);
    const start = vertical
      ? a.y + (sign > 0 ? a.h : 0)
      : a.x + (sign > 0 ? a.w : 0);
    const end = vertical
      ? b.y + (sign < 0 ? b.h : 0)
      : b.x + (sign < 0 ? b.w : 0);
    const source = vertical ? a.x + a.w / 2 : a.y + a.h / 2;
    const target = vertical ? b.x + b.w / 2 : b.y + b.h / 2;
    const room = (vertical ? a.w : a.h) / 2 - 24;
    const straight = Math.abs(target - source) <= room;
    const path = connector(
      vertical,
      start,
      end - sign * 6,
      straight ? target : source,
      target,
    );
    const x2 = vertical ? target : end;
    const y2 = vertical ? end : target;
    const angle = vertical ? sign * 90 : sign < 0 ? 180 : 0;

    if (to.position)
      (branches ??= []).push({
        item: to,
        from,
        x: x2,
        y: y2,
        sx: vertical ? 0 : sign,
        sy: vertical ? sign : 0,
      });

    lines += `<g class="mp-wire" data-from="${from.index}" data-to="${to.index}">
      <path class="mp-link" d="${path}"/>
      <g transform="translate(${x2} ${y2}) rotate(${angle})"><path class="mp-tip" d="M0 0l-9 -4.5v9z"/></g>
    </g>`;
  }

  return { lines, branches };
}

function highlightRoute(viewport, routes, selected) {
  let line = "";
  let tips = "";

  for (const route of routes.get(selected) ?? []) {
    line += route.line;
    tips += route.tip;
  }

  viewport.querySelector("#mp-route").setAttribute("d", line);
  viewport.querySelector(".mp-selection .mp-tip").setAttribute("d", tips);
}

// Where one card gets two levels, the stronger level wins.
const strength = { branch: 1, quiet: 2, route: 3, trail: 4, near: 5 };

function lightTree(viewport, model, selected, overview, clone, route, mobile) {
  const { items, near = [] } = model;
  // Guides inside a group share its connections, not its selection.
  const here = selected.parent ?? selected;
  const light = new Map([[here, "near"]]);
  const raise = (node, level) => {
    if ((strength[light.get(node)] ?? 0) < strength[level])
      light.set(node, level);
  };
  const shown = (node) => {
    const level = light.get(node);

    return overview || (level != null && level !== "branch");
  };

  for (const next of here.after) {
    raise(next, "near");
    for (const branch of next.after) raise(branch, "branch");
  }

  // Every prerequisite leads back to a start. Keep the other exits at every fork.
  const trail = new Set();
  const steps = [here];

  for (const step of steps) {
    for (const previous of step.before) {
      if (trail.has(previous)) continue;

      trail.add(previous);
      steps.push(previous);
      raise(previous, step === here ? "near" : "trail");
    }
  }

  for (const previous of trail) {
    for (const exit of previous.after) {
      if (exit !== here && !trail.has(exit)) raise(exit, "quiet");
    }
  }

  // The whole tree shows no near link. A current guide shows its own: a
  // dotted line to a card beside it, and a hint for a guide that is far away.
  const plate = viewport.querySelector(".mp-plate");
  const tileOf = (item) => plate.querySelector(`[data-item="${item.index}"]`);
  const origin = tileBox(tileOf(selected));
  const others = new Set();
  const far = [];
  let lines = "";

  for (const old of plate.querySelectorAll(".mp-ghost, .mp-near")) old.remove();
  for (const tile of plate.querySelectorAll(".is-covered"))
    tile.classList.remove("is-covered");

  for (const { from, to } of overview ? [] : near) {
    const other = from === selected ? to : to === selected ? from : null;

    // The guides of one group already sit together.
    if (
      !other ||
      others.has(other) ||
      (other.parent && other.parent === selected.parent)
    )
      continue;

    others.add(other);

    const box = tileBox(tileOf(other) ?? tileOf(other.parent));

    if (paperBetween(origin, box) > (mobile ? 40 : beside)) {
      if (far.length < ghost.most) far.push(other);
    } else {
      raise(other.parent ?? other, "near");
      lines += nearLine(origin, box);
    }
  }

  // The wider map has room for unconnected neighbours as well as hints.
  if (!overview && !mobile) {
    for (const tile of plate.querySelectorAll("[data-item]")) {
      const node = items[tile.dataset.item];

      if (paperBetween(origin, tileBox(tile)) <= beside)
        raise(node.parent ?? node, "quiet");
    }
  }

  // The guides of a route stay in sight wherever the reader goes.
  for (const item of route?.items ?? []) raise(item, "route");

  plate.classList.toggle("mp-routed", Boolean(route));

  for (const button of viewport.querySelectorAll(
    "[data-item], [data-fold], [data-reveal]",
  )) {
    const { item, fold, reveal } = button.dataset;
    const node = items[item ?? fold ?? reveal];
    const level = light.get(node.parent ?? node);

    // Several links can reach one card. Only a link from a near card shows its label.
    if (reveal != null) {
      button.hidden =
        overview ||
        level !== "branch" ||
        light.get(items[button.dataset.from]) !== "near";
      continue;
    }

    button.hidden = !overview && (!level || level === "branch");
    button.dataset.light = overview ? "rest" : (level ?? "rest");

    if (item != null) {
      const current = node === selected;
      button.classList.toggle("is-route", Boolean(route?.items.has(node)));
      button.setAttribute("aria-current", String(current));
      button.tabIndex = current ? 0 : -1;
    }
  }

  for (const wire of viewport.querySelectorAll(".mp-wire")) {
    const from = items[wire.dataset.from];
    const to = items[wire.dataset.to];
    const level = light.get(to);
    const invites = level === "branch" && light.get(from) === "near";

    wire.toggleAttribute("hidden", !shown(from) || !(shown(to) || invites));
    wire.classList.toggle("is-current", from === here || to === here);
    wire.classList.toggle(
      "is-route",
      Boolean(route?.links.has(`${from.index} ${to.index}`)),
    );
    wire.dataset.light = trail.has(to)
      ? "trail"
      : overview
        ? "rest"
        : (level ?? "rest");
  }

  if (far.length) {
    const taken = [];
    const busy = [];
    const quietTiles = [];

    for (const tile of plate.querySelectorAll("[data-item]:not([hidden])")) {
      const node = items[tile.dataset.item];

      if (node === selected || node === selected.parent) continue;

      const box = tileBox(tile);
      taken.push(box);

      if (tile.dataset.light === "quiet") quietTiles.push({ tile, box });
      else busy.push(box);
    }

    const hint = mobile ? pocket : ghost;
    const { w, h } = hint;
    const placed = [];
    let place;

    for (const item of far) {
      if (mobile || !place) {
        place = hintPlace(origin, mobile ? 1 : far.length, taken, busy, hint);

        if (!place) break;

        lines += `<path class="mp-near" d="${place.stub}"/>`;
      }

      const button = clone("ghost").firstElementChild;
      button.dataset.ghost = item.index;
      button.style.cssText = `left:${place.x}px;top:${place.y}px;width:${w}px;height:${h}px`;
      button.title = item.title;
      button.firstElementChild.textContent = item.title;
      plate.append(button);

      const box = { x: place.x, y: place.y, w, h };
      placed.push(box);

      if (mobile) {
        taken.push(box);
        busy.push(box);
      } else place.y += h - 1;
    }

    if (!mobile && placed.length) {
      for (const { tile, box } of quietTiles) {
        if (placed.some((ghostBox) => overlaps(ghostBox, box, 6)))
          tile.classList.add("is-covered");
      }
    }
  }

  plate.firstElementChild.insertAdjacentHTML("beforeend", lines);
}

function branchPan(viewport, frame, tile, margin) {
  let { left, right, top, bottom } = tile;

  for (const card of viewport.querySelectorAll(
    '.mp-card[data-light="near"], .mp-ghost',
  )) {
    const rect = card.getBoundingClientRect();
    left = Math.min(left, rect.left);
    right = Math.max(right, rect.right);
    top = Math.min(top, rect.top);
    bottom = Math.max(bottom, rect.bottom);
  }

  // Move only enough to fit the neighbourhood. If it doesn't fit, keep the selection in sight.
  function shift(start, end, centre, size, extent) {
    const low = end - extent + margin;
    const high = start - margin;
    const target = low <= high ? clamp(0, low, high) : (low + high) / 2;
    const room = Math.max(0, (extent - size) / 2 - margin);

    return clamp(target, centre - room, centre + room);
  }

  return {
    left: shift(
      left - frame.left,
      right - frame.left,
      tile.left - frame.left + (tile.width - viewport.clientWidth) / 2,
      tile.width,
      viewport.clientWidth,
    ),
    top: shift(
      top - frame.top,
      bottom - frame.top,
      tile.top - frame.top + (tile.height - viewport.clientHeight) / 2,
      tile.height,
      viewport.clientHeight,
    ),
  };
}

function neighbor(viewport, current, key) {
  const origin = current.getBoundingClientRect();
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  let nearest;
  let distance = Infinity;

  for (const tile of viewport.querySelectorAll("[data-item], [data-reveal]")) {
    if (tile.hidden) continue;

    const rect = tile.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - origin.left - origin.width / 2;
    const dy = rect.top + rect.height / 2 - origin.top - origin.height / 2;
    const forward = sign * (horizontal ? dx : dy);
    const across = Math.abs(horizontal ? dy : dx);

    if (forward <= 0 || across > forward) continue;

    const score = forward + 2 * across;

    if (score < distance) {
      nearest = tile;
      distance = score;
    }
  }

  return nearest;
}

function placeCard(button, { item, x, y, w, h }) {
  button.dataset.item = item.index;
  button.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
}

function studyCard(plate, clone, box, size) {
  const { item, x, y, w } = box;
  const { h, inset } = size;

  if (!item.members) {
    const button = clone("study-card").firstElementChild;
    placeCard(button, box);
    button.title = item.title;
    button.querySelector(".mp-card-title").textContent = item.title;
    const caption = button.querySelector(".mp-caption");

    if (size === pocket) caption.remove();
    else {
      caption.textContent = item.guide.summary;
      const figure = illustration(item.slug, item.category);

      if (figure) button.insertAdjacentHTML("afterbegin", figure);
    }

    plate.append(button);

    return;
  }

  const group = clone("group");
  const [button, fold] = group.children;
  const count = button.querySelector("small");
  // The branch label counts the whole branch. The card counts its own guides.
  const total = item.members.length || item.guideCount;
  placeCard(button, box);
  count.before(item.title);

  if (total) count.textContent = guideCount(total);
  else count.remove();

  if (!item.members.length) {
    fold.remove();
    plate.append(group);

    return;
  }

  fold.dataset.fold = item.index;
  fold.style.cssText = `left:${x + w - 40}px;top:${y + 10}px`;
  fold.setAttribute("aria-expanded", String(!item.folded));
  fold.setAttribute(
    "aria-label",
    `${item.folded ? "Expand" : "Collapse"} ${item.title}`,
  );
  fold.firstElementChild.toggleAttribute("hidden", !item.folded);
  fold.lastElementChild.toggleAttribute("hidden", Boolean(item.folded));
  plate.append(group);

  if (!item.folded) {
    for (let i = 0; i < item.members.length; i++) {
      studyCard(
        plate,
        clone,
        {
          item: item.members[i],
          x: x + inset,
          y: y + groupHeader + i * (h + inset),
          w: w - 2 * inset,
          h,
        },
        size,
      );
    }
  }
}

export function kind(item) {
  if (item.members) return "Group";

  return item.request_id
    ? "Request"
    : item.is_target
      ? "Target guide"
      : "Guide";
}

function card(clone, box, form) {
  const { item, h } = box;
  const publicGuide = live && item.guide && form !== "compact";
  const button = clone(publicGuide ? "public-card" : "card").firstElementChild;
  placeCard(button, box);
  button.title = item.title;
  button.querySelector(".mp-card-title").textContent = item.title;

  const duration = item.guide?.duration_minutes;
  const minutes = button.querySelector("[data-duration]");

  if (duration) minutes.textContent = `${duration} min`;
  else minutes.remove();

  // A near guide has no place in a reading order, so it has no number.
  const label = item.number ? `${item.number} / ${kind(item)}` : kind(item);

  if (publicGuide) {
    button.dataset.cover = item.slug;
    button.querySelector(".mp-card-meta").prepend(label);
    button.querySelector(".mp-caption").textContent =
      item.summary || item.guide.summary;
  } else {
    button.classList.toggle("mp-request", Boolean(item.request_id));
    button.classList.toggle("mp-solo", h > cardHeight);
    const slash = button.querySelector(".mp-slash");

    if (item.number) {
      slash.before(`${item.number} `);
      slash.after(` ${kind(item)}`);
    } else slash.replaceWith(label);
  }

  return button;
}

function itemList(clone, items, multiple, study) {
  const list = clone("list").firstElementChild;
  for (const item of items) {
    const meta = [kind(item)];

    if (item.guide?.author) meta.push(item.guide.author);
    if (item.parent) meta.push(`In ${item.parent.title}`);
    if (item.before.length)
      meta.push(
        `${study ? "From" : "Prerequisites"}: ${item.before.map((n) => n.number).join(", ")}`,
      );
    if (multiple) {
      for (const { goal, path, i } of item.orders)
        meta.push(`${i + 1} of ${path.length} to ${goal.title}`);
    }

    const row = clone("row").firstElementChild;
    row.firstElementChild.dataset.item = item.index;
    row.querySelector(".mp-ref").textContent = item.number;
    row.querySelector("strong").textContent = item.title;
    row.querySelector(".mp-line-meta").textContent = meta.join(" · ");
    list.append(row);
  }

  return list;
}

// A walkthrough has a start and a reading direction. An authored tree has neither.
export function isWalkthrough(model, study) {
  return !study?.tree && Boolean(model.orders.size || model.edges.length);
}

/**
 * Draws a map model inside `host`, which becomes the scrolling view. The stage
 * owns the plan and the drawing, the highlight, centring, scale, keyboard
 * movement between cards and folding. The caller keeps any heading, records
 * and details. The page must include the templates of MapCanvas.astro.
 *
 * `onSelect(item, cause)` runs before the stage draws a new current item. The
 * cause is "open" when the reader activates a card or a row, "fold" when a fold
 * makes a group current, and "move" for every other change. `onError(error)`
 * runs when the connections cannot be drawn: the stage then shows the list.
 * `onDraw()` runs after a map, not a fallback list, has been drawn.
 * With `roam`, a tree keeps a view of paper around its cards, so every card
 * can come to the centre. With `route`, a tree keeps the items of
 * `route.items` in sight and marks them, with each link of `route.links`
 * ("from-index to-index"). Abort `signal` to stop the stage. `destroy()` also
 * removes the drawing.
 */
export function mountMap(host, model, options) {
  const { study, onSelect, onError, form, roam, route } = options;
  const size = form === "compact" ? titleCard : undefined;
  const lifetime = new AbortController();
  const signal = AbortSignal.any([options.signal, lifetime.signal]);
  const { items, orders, edges } = model;
  const tree = Boolean(study?.tree);
  const walkthrough = isWalkthrough(model, study);
  // Arrow keys follow the drawing where the cards have no reading order.
  const spatial = tree || Boolean(model.near?.length);
  const templates = document.getElementById("map-canvas-template").content;
  const clone = (name) =>
    templates.getElementById(`mp-${name}-template`).content.cloneNode(true);
  const observeCovers = live
    ? watchMedia({ signal, get: (path) => get(path, signal) }, host)
    : null;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let selected = options.selected ?? items[0];
  let direction = walkthrough ? options.direction : null;
  let list = Boolean(options.list);
  let focus = Boolean(options.focus);
  let overview = Boolean(options.overview);
  // The compact form chooses its scale when the first plan is drawn.
  let zoom = size ? null : tree ? 70 : 100;
  let drawingKey;
  let plan;
  let returnFocus = false;
  let pickedTile;
  let pan;

  if (selected.parent?.folded) selected.parent.folded = false;

  const compact = () =>
    getComputedStyle(host).getPropertyValue("--mp-compact").trim() === "1";
  // A host with a soft edge sets --mp-edge. The current card stays clear of it.
  const edge = () =>
    parseFloat(getComputedStyle(host).getPropertyValue("--mp-edge")) || 0;

  function neighbours() {
    const around = new Set([...selected.before, ...selected.after]);

    for (const { path, i } of selected.orders) {
      if (i > 0) around.add(path[i - 1]);
      if (i + 1 < path.length) around.add(path[i + 1]);
    }

    for (const { from, to } of model.near ?? []) {
      if (from === selected) around.add(to);
    }

    return around;
  }

  // The current card and its neighbours fill the clear part, from 70% to 100%.
  function fit() {
    const around = neighbours();
    const boxes = plan.boxes.filter(
      ({ item }) => item === selected || around.has(item),
    );
    const clear = 2 * edge() + 24;
    const width =
      Math.max(...boxes.map((box) => box.x + box.w)) -
      Math.min(...boxes.map((box) => box.x));
    const height =
      Math.max(...boxes.map((box) => box.y + box.h)) -
      Math.min(...boxes.map((box) => box.y));
    const ratio = Math.min(
      (host.clientWidth - clear) / width,
      (host.clientHeight - clear) / height,
    );

    return Math.round(clamp(ratio, 0.7, 1) * 100);
  }

  // Show the neighbourhood when it fits. The current card always stays clear of the edge.
  function aroundPan(frame, tile) {
    let { left, right, top, bottom } = tile;

    for (const item of neighbours()) {
      const card = host.querySelector(`[data-item="${item.index}"]`);

      if (!card) continue;

      const rect = card.getBoundingClientRect();
      left = Math.min(left, rect.left);
      right = Math.max(right, rect.right);
      top = Math.min(top, rect.top);
      bottom = Math.max(bottom, rect.bottom);
    }

    const margin = edge();

    return {
      left: clamp(
        (left + right) / 2 - frame.left - host.clientWidth / 2,
        tile.right - frame.right + margin,
        tile.left - frame.left - margin,
      ),
      top: clamp(
        (top + bottom) / 2 - frame.top - host.clientHeight / 2,
        tile.bottom - frame.bottom + margin,
        tile.top - frame.top - margin,
      ),
    };
  }

  function center(animate = false, followBranch = false) {
    const tile =
      pickedTile?.isConnected &&
      pickedTile.getAttribute("aria-current") === "true"
        ? pickedTile
        : host.querySelector('[aria-current="true"]');

    if (!tile) return;

    const frame = host.getBoundingClientRect();
    const rect = tile.getBoundingClientRect();
    const pan = followBranch
      ? branchPan(host, frame, rect, 12 + edge())
      : size
        ? aroundPan(frame, rect)
        : {
            left:
              rect.left + rect.width / 2 - frame.left - host.clientWidth / 2,
            top: rect.top + rect.height / 2 - frame.top - host.clientHeight / 2,
          };

    host.scrollBy({
      ...pan,
      behavior:
        animate &&
        !reducedMotion.matches &&
        Math.abs(pan.top) < frame.height * 2
          ? "smooth"
          : "instant",
    });

    if (returnFocus) {
      tile.focus({ preventScroll: true });
      returnFocus = false;
    }
  }

  function scale() {
    if (!plan) return;

    zoom ??= fit();

    const field = host.querySelector(".mp-field");
    // Each side keeps at least the soft edge, so every card can reach the clear part.
    const padding = Math.max(
      overview ? 16 : compact() ? 40 : study ? 50 : 72,
      2 * edge(),
    );
    const ratio = overview
      ? Math.min(
          (host.clientWidth - padding) / plan.width,
          (host.clientHeight - padding) / plan.height,
        )
      : compact()
        ? 1
        : zoom / 100;
    const roomy = roam && !overview;
    const across = roomy ? Math.max(padding, host.clientWidth) : padding;
    const down = roomy ? Math.max(padding, host.clientHeight) : padding;

    field.style.width = `${plan.width * ratio + across}px`;
    field.style.height = `${plan.height * ratio + down}px`;
    field.style.setProperty("--mp-scale", ratio);
  }

  function highlight(mobile) {
    if (tree && !list)
      return lightTree(host, model, selected, overview, clone, route, mobile);

    const current = selected.index;

    host.querySelectorAll("[data-item]").forEach((button) => {
      const active = Number(button.dataset.item) === current;
      button.setAttribute("aria-current", String(active));
      button.tabIndex = active || list ? 0 : -1;
    });

    if (plan?.routes) return highlightRoute(host, plan.routes, selected);

    host.querySelectorAll(".mp-wire, [data-station]").forEach((part) => {
      const { from, to, station } = part.dataset;
      const lit = [from, to, station].includes(String(current));

      part.classList.toggle("is-current", lit);

      if (lit && from != null) part.parentNode.append(part);
    });
  }

  async function draw(animate = false) {
    const width = host.clientWidth;

    if (!width || signal.aborted) return;

    const narrow = compact();
    const mobile = Boolean(roam && narrow);
    // Tree positions stay fixed when zooming brings the scrollbars back.
    const key = tree
      ? `tree:${list}:${mobile}`
      : `${list}:${narrow}:${width}:${direction}:${focus ? selected.index : "all"}`;
    const redraw = key !== drawingKey;
    // Folding replaces the field, which briefly loses its scroll range.
    const camera =
      redraw && tree && plan && !list && !overview
        ? { left: host.scrollLeft, top: host.scrollTop }
        : null;

    if (redraw) {
      drawingKey = key;
      const part = visiblePart(model, selected, focus);
      host.classList.toggle("grid-paper", !list);
      plan = undefined;

      if (list) {
        host.replaceChildren(
          itemList(clone, part.items, orders.size > 1, study),
        );
      } else {
        const studySize = mobile ? pocket : rich;
        let next;

        if (tree) next = treePlan(model, studySize);
        else if (model.near?.length) next = nearPlan(model, size);
        else if (study) {
          next = studyPlan(model, width, direction, narrow, studyHeight);
          next.lines = studyLinks(next.boxes, edges).lines;
        } else if (!part.edges.length)
          next = readingPlan(
            part.groups,
            width,
            direction ?? (narrow ? "DOWN" : "RIGHT"),
            narrow,
            size,
          );
        else {
          host.setAttribute("aria-busy", "true");
          try {
            next = await graphPlan(part, width, direction, narrow, size);
          } catch (error) {
            if (signal.aborted || drawingKey !== key) return;
            console.error("Map layout failed", error);
            list = true;
            onError?.(error);
            return draw();
          } finally {
            if (drawingKey === key) host.removeAttribute("aria-busy");
          }
        }

        if (signal.aborted || drawingKey !== key) return;

        plan = next;
        const field = clone("field").firstElementChild;
        const plate = field.firstElementChild;
        plate.classList.toggle("mp-pocket", mobile);
        plate.style.width = `${plan.width}px`;
        plate.style.height = `${plan.height}px`;
        const svg = plate.firstElementChild;
        svg.setAttribute("width", plan.width);
        svg.setAttribute("height", plan.height);
        svg.innerHTML = plan.lines;

        if (plan.labels) plate.insertAdjacentHTML("beforeend", plan.labels);
        if (plan.branches) {
          for (const branch of plan.branches)
            plate.append(branchLabel(clone, branch));
        }

        for (const box of plan.boxes) {
          if (study) studyCard(plate, clone, box, studySize);
          else plate.append(card(clone, box, form));
        }

        if (tree) {
          const labelsById = new Map(categories.map((c) => [c.id, c.title]));
          const sums = new Map();

          for (const box of plan.boxes) {
            const cat = box.item.category;

            if (!cat || !labelsById.has(cat)) continue;

            const entry = sums.get(cat) ?? { x: 0, y: 0, n: 0 };
            entry.x += box.x + box.w / 2;
            entry.y += box.y + box.h / 2;
            entry.n++;
            sums.set(cat, entry);
          }

          for (const [cat, { x, y, n }] of sums) {
            const badge = document.createElement("span");
            badge.className = "mp-region";
            badge.setAttribute("aria-hidden", "true");
            badge.textContent = labelsById.get(cat);
            badge.style.left = `${x / n}px`;
            badge.style.top = `${y / n}px`;
            plate.append(badge);
          }
        }

        if (walkthrough)
          plate.querySelector('[data-item="0"]')?.append(clone("start"));

        host.replaceChildren(field);
        options.onDraw?.();
      }

      observeCovers?.();
      host.removeAttribute("aria-busy");
    }

    if (redraw || tree) scale();
    if (camera) host.scrollTo(camera);

    highlight(mobile);
    center(animate, tree && animate && !list && !mobile);
  }

  function choose(item, cause, keyboard = false) {
    const animate = !overview;
    selected = item;
    overview = false;

    if (selected.parent?.folded) {
      selected.parent.folded = false;
      drawingKey = undefined;
    }

    returnFocus = keyboard;
    onSelect?.(selected, cause);

    return draw(animate);
  }

  function fold(group, keyboard) {
    group.folded = !group.folded;
    drawingKey = undefined;

    if (tree || selected.parent === group) selected = group;

    onSelect?.(selected, "fold");
    draw(tree && !overview);

    if (keyboard)
      host
        .querySelector(`[data-fold="${group.index}"]`)
        .focus({ preventScroll: true });
  }

  host.addEventListener(
    "click",
    (event) => {
      const button = event.target.closest("button");

      if (!button || button.disabled) return;

      const { item, fold: group, reveal, ghost: hint } = button.dataset;

      if (hint != null) return choose(items[Number(hint)], "move", true);
      if (reveal != null) return choose(items[Number(reveal)], "move", true);
      if (group != null) return fold(items[Number(group)], !event.detail);
      if (item == null) return;

      pickedTile = button;
      choose(items[Number(item)], "open", !event.detail);
    },
    { signal },
  );
  host.addEventListener(
    "keydown",
    (event) => {
      const tile = event.target.closest("[data-item], [data-reveal]");

      if (!tile || event.altKey || event.metaKey || event.ctrlKey) return;

      if (spatial && !list && event.key.startsWith("Arrow")) {
        event.preventDefault();
        const next = neighbor(host, tile, event.key);

        if (next)
          choose(
            items[Number(next.dataset.item ?? next.dataset.reveal)],
            "move",
            true,
          );

        return;
      }

      const offset = Number(tile.dataset.item ?? tile.dataset.reveal);
      const right = !list && direction === "LEFT" ? -1 : 1;
      const down = !list && direction === "UP" ? -1 : 1;
      const next = {
        ArrowRight: offset + right,
        ArrowDown: offset + down,
        ArrowLeft: offset - right,
        ArrowUp: offset - down,
        Home: 0,
        End: items.length - 1,
      }[event.key];

      if (next == null) return;

      event.preventDefault();
      choose(items[clamp(next, 0, items.length - 1)], "move", true);
    },
    { signal },
  );
  host.addEventListener(
    "pointerdown",
    (event) => {
      if (
        list ||
        event.pointerType !== "mouse" ||
        event.button ||
        event.target.closest("button")
      )
        return;

      pan = {
        x: event.clientX + host.scrollLeft,
        y: event.clientY + host.scrollTop,
      };
      host.setPointerCapture(event.pointerId);
      host.classList.add("mp-panning");
    },
    { signal },
  );
  host.addEventListener(
    "pointermove",
    (event) => {
      if (!pan) return;

      host.scrollTo(pan.x - event.clientX, pan.y - event.clientY);
    },
    { signal },
  );
  host.addEventListener(
    "lostpointercapture",
    () => {
      pan = undefined;
      host.classList.remove("mp-panning");
    },
    { signal },
  );
  host.addEventListener(
    "wheel",
    (event) => {
      if (
        list ||
        event.ctrlKey ||
        event.shiftKey ||
        event.deltaX ||
        host.scrollHeight > host.clientHeight ||
        host.scrollWidth <= host.clientWidth
      )
        return;

      event.preventDefault();
      host.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    },
    { signal, passive: false },
  );

  const observer = new ResizeObserver(() => draw());
  observer.observe(host);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });

  return {
    ready: draw(),
    get selected() {
      return selected;
    },
    // The kinds of line in the drawing, for a key outside the stage.
    get lines() {
      const kinds = new Set();

      // A tree draws the near links of the current item after this is read.
      if (
        tree
          ? !overview &&
            !list &&
            model.near?.some(
              ({ from, to }) => from === selected || to === selected,
            )
          : host.querySelector(".mp-near")
      )
        kinds.add("near");
      if (host.querySelector(".mp-wire, .mp-network")) kinds.add("connection");
      if (host.querySelector(".mp-order path")) kinds.add("order");

      return kinds;
    },
    get view() {
      const shown = focus
        ? visiblePart(model, selected, true).items.length
        : items.length;

      return { list, focus, overview, direction, zoom, shown };
    },
    select(item, keyboard = false) {
      return choose(item, "move", keyboard);
    },
    change(view) {
      ({ list, focus, overview, direction } = {
        list,
        focus,
        overview,
        direction,
        ...view,
      });

      return draw();
    },
    zoomTo(value) {
      zoom = value;
      scale();
      center();
    },
    center(options = {}) {
      returnFocus = Boolean(options.focus);
      center(options.animate);
    },
    destroy() {
      lifetime.abort();
      host.replaceChildren();
      host.classList.remove("grid-paper");
      host.removeAttribute("aria-busy");
    },
  };
}
