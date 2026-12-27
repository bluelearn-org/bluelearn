import { navigate } from "astro:transitions/client";
import { href } from "../../shared.js";
import {
  accountRequest,
  getAccount,
  publicRequest,
  watchAccount,
} from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";
import { canvasGestures } from "./desk-canvas.js";
import { deskCovers } from "./desk-covers.js";
import { cardHeight, cardWidth } from "./desk-geometry.js";
import {
  accountBoard,
  islandBounds,
  newMap,
  openAccountBoard,
  readMaps,
  writeMaps,
} from "./desk-maps.js";
import { strokeWithMid } from "./desk-wires.js";

const names = {
  guide: "Guide",
  map: "Path",
  link: "Link",
  video: "Video",
  document: "Document",
};
const template = (part) => document.getElementById(`desk-${part}`).content;
const copy = (part) => template(part).cloneNode(true);
const label = (node) => node.title || node.host || node.url;
const kindName = (node) =>
  node.kind === "map" && node.slug === "world" ? "Map" : names[node.kind];
const kindText = (node) =>
  kindName(node) + (node.kind === "guide" && node.variant ? " · Alternate" : "");

// The server already leaves private cards out. Select again here, so a copy can
// never carry a note, a draft or a reference to the owner's browser.
function publicBoard({ nodes, links, islands = [] }) {
  const shown = nodes
    .filter((node) => Object.hasOwn(names, node.kind) && !node.local)
    .map((node) => ({ ...node, text: "" }));
  const ids = new Set(shown.map((node) => node.id));
  const frames = new Set(shown.map((node) => node.islandId));
  const board = accountBoard({
    nodes: shown,
    links: links.filter(({ from, to }) => ids.has(from) && ids.has(to)),
    islands: islands.filter((island) => frames.has(island.id)),
  });

  return openAccountBoard(board) ? board : null;
}

function address(node) {
  if (node.edition) return href("community", "", { edition: node.edition });

  const { path, focus, view, variant, route, planet, island } = node;

  return href(node.kind, node.slug, {
    path,
    node: node.node,
    focus,
    view,
    variant,
    route,
    planet,
    island,
  });
}

function showKind(badge, node) {
  badge.prepend(copy(`kind-${node.kind}`), kindText(node));
}

function mediaLink(node) {
  const link = copy("external").firstElementChild;
  link.href = node.url;
  link.title = node.url;
  link.firstElementChild.textContent =
    [node.ext?.toUpperCase(), node.host].filter(Boolean).join(" · ") || node.url;
  link.setAttribute("aria-label", `Open ${label(node)} in a new tab`);

  return link;
}

function thumbnail(node) {
  const image = document.createElement("img");
  image.className = "dp-thumb";
  image.alt = "";
  image.loading = "lazy";
  image.referrerPolicy = "no-referrer";
  image.onerror = () => image.remove();
  image.src = node.thumb;

  return image;
}

// Related cards have no order. Visit each card once, even inside a loop.
function readingOrder({ nodes, links }) {
  const parents = new Map(nodes.map((node) => [node.id, []]));
  for (const { from, to, kind } of links) {
    if (kind !== "related") parents.get(to).push(from);
  }

  const visited = new Set();
  const order = new Set();

  function visit(id) {
    if (visited.has(id)) return;

    visited.add(id);
    parents.get(id).forEach(visit);
    order.add(id);
  }

  for (const id of parents.keys()) visit(id);

  return order;
}

function gate(section, text, tone = "info", action, run) {
  setNotice(section.querySelector(".notice"), text, tone);
  const button = section.querySelector("[data-retry]");
  button.hidden = !action;
  button.textContent = action ?? "";
  button.onclick = run ?? null;
}

export function renderShared(ctx) {
  const { root, params, signal } = ctx;
  const token = params.get("share");
  const id = params.get("shared");
  const section = copy("account-gate").firstElementChild;
  section.querySelector("h1").textContent = "Shared map";
  root.replaceChildren(section);

  // Anyone with the link can read it, so this request names no account.
  if (token) {
    const path = `/shared?${new URLSearchParams({ share: token })}`;

    return open(ctx, section, () => publicRequest(path, { signal }));
  }

  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) {
    gate(section, "This shared map link is invalid.", "error");
    return;
  }

  gate(section, "Opening shared map…");
  let owner;
  let session;

  // An invitation belongs to one account. Remove its map when that changes.
  watchAccount((user, error) => {
    if (user && user.id === owner) return;

    session?.abort();
    session = new AbortController();
    owner = user?.id;
    root.replaceChildren(section);

    if (error) {
      gate(section, error.message, "error", "Try again", () => location.reload());
      return;
    }

    if (!user) {
      gate(section, "Sign in to open a map shared with you.", "info", "Sign in", () =>
        openSignIn(),
      );
      return;
    }

    const current = AbortSignal.any([signal, session.signal]);
    open({ ...ctx, signal: current }, section, () =>
      accountRequest(`/shared/${id}`, { userId: user.id, signal: current }),
    );
  }, signal);
}

async function open(ctx, section, request) {
  const { signal } = ctx;
  gate(section, "Opening shared map…");

  let map;
  try {
    map = await request();
  } catch (error) {
    if (signal.aborted) return;

    if (error.status === 404)
      gate(
        section,
        "This map is unavailable. Its owner may have stopped sharing it.",
        "error",
      );
    else
      gate(section, error.message, "error", "Try again", () =>
        open(ctx, section, request),
      );
    return;
  }

  if (signal.aborted) return;

  const board = publicBoard(map.board);

  if (board) show(ctx, map.name, board);
  else gate(section, "This map contains an invalid card or link.", "error");
}

function offerCopy(shell, name, board, signal) {
  const button = shell.querySelector("[data-copy-map]");
  const destination = shell.querySelector("[data-map-location]");
  const notice = shell.querySelector("[data-desk-error]");

  watchAccount((user, error) => {
    if (error) destination.textContent = "Read-only";
    else
      destination.textContent = `Read-only · Copies to ${user ? `@${user.username}` : "this browser"}`;
  }, signal);

  button.onclick = async () => {
    button.disabled = true;
    setNotice(notice, "");

    try {
      const user = await getAccount();

      if (signal.aborted) return;

      if (user) {
        const saved = await accountRequest("/boards", {
          method: "POST",
          body: { name, board: accountBoard(board) },
          userId: user.id,
          signal,
        });

        if (!signal.aborted) navigate(href("maps", "", { account: saved.id }));
        return;
      }

      const stored = readMaps();
      const map = { ...newMap(name), board };
      const message = writeMaps(stored, [...stored.maps, map]);

      if (!message) return navigate(href("maps", map.id));

      setNotice(notice, message);
    } catch (error) {
      if (signal.aborted) return;

      setNotice(notice, error.message);
    }

    // A finished copy opens at once, so only a failure can be tried again.
    button.disabled = false;
  };
}

function show(ctx, name, board) {
  const { root, signal } = ctx;
  const shell = copy("shared").firstElementChild;
  const work = shell.querySelector(".dp-work");
  const surface = shell.querySelector(".dp-surface");
  const detail = shell.querySelector(".dp-detail");
  const zoom = shell.querySelector(".dp-camera");
  const fit = shell.querySelector('[data-zoom="fit"]');
  const index = new Map(board.nodes.map((node) => [node.id, node]));
  let selected;
  let view;

  shell.querySelector("h1").textContent = name;
  shell.style.setProperty("--dp-w", `${cardWidth}px`);
  shell.style.setProperty("--dp-h", `${cardHeight}px`);
  root.replaceChildren(shell);
  offerCopy(shell, name, board, signal);

  if (!board.nodes.length) {
    shell.querySelector(".dp-tools").remove();
    surface.replaceChildren(copy("shared-empty"));
    detail.remove();
    return;
  }

  const covers = deskCovers(ctx, surface);
  const camera = canvasGestures(work, { signal });
  const cardFor = (id) => surface.querySelector(`[data-node="${id}"]`);

  function islandPlate(island) {
    const part = copy("shared-island").firstElementChild;
    const members = board.nodes.filter((node) => node.islandId === island.id);
    // A reader can't unfold a frame, so every frame is open here.
    const { x, y, w, h } = islandBounds({ ...island, folded: false }, members);

    part.style.setProperty("--bp-hue", island.hue);
    part.style.left = `${x}px`;
    part.style.top = `${y}px`;
    part.style.width = `${w}px`;
    part.style.height = `${h}px`;
    part.querySelector("h2").textContent = island.title;
    part.querySelector("[data-card-count]").textContent =
      `${members.length} ${members.length === 1 ? "card" : "cards"}`;

    return part;
  }

  function drawBoard() {
    const canvas = copy("canvas").firstElementChild;
    const wires = canvas.querySelector(".dp-lines");
    const tile = template("tile").firstElementChild;

    for (const island of board.islands)
      canvas.insertBefore(islandPlate(island), wires);

    for (const node of board.nodes) {
      const card = tile.cloneNode(true);
      const badge = card.querySelector(".dp-node-kind");
      const author = card.querySelector(".dp-node-author");
      card.removeAttribute("aria-keyshortcuts");
      card.style.left = `${node.x}px`;
      card.style.top = `${node.y}px`;
      card.dataset.node = node.id;
      card.querySelector(".dp-node-title").textContent = label(node);
      badge.replaceChildren();
      showKind(badge, node);

      if (node.hue != null) {
        card.classList.add("dp-washed");
        card.style.setProperty("--bp-hue", node.hue);
      }

      if (node.author) author.textContent = node.author;
      else author.remove();

      if (node.thumb) badge.after(thumbnail(node));

      covers.decorate(card, node);
      canvas.append(card);

      if (node.url) {
        // Keep the external anchor beside, never nested inside, the card button.
        const link = mediaLink(node);
        link.style.left = `${node.x + 12}px`;
        link.style.top = `${node.y + cardHeight - 35}px`;
        canvas.append(link);
      }
    }

    for (const { from, to, kind, label: text } of board.links) {
      const { d, mid } = strokeWithMid(index.get(from), index.get(to), board.nodes);
      const line = document.createElementNS(wires.namespaceURI, "path");
      line.dataset.from = from;
      line.dataset.to = to;
      line.setAttribute("d", d);

      if (kind === "related") line.classList.add("dp-related");
      else line.setAttribute("marker-end", "url(#dp-arrow)");

      wires.append(line);

      if (!text) continue;

      const pill = document.createElement("span");
      pill.className = "dp-wire-pill";
      pill.dataset.labelled = "";
      pill.dataset.from = from;
      pill.dataset.to = to;
      pill.style.left = `${mid[0]}px`;
      pill.style.top = `${mid[1]}px`;
      pill.textContent = text;
      canvas.append(pill);
    }

    surface.replaceChildren(canvas);
    camera.mount(canvas, board.nodes, false);
    fit.click();
  }

  function drawList() {
    const content = copy("list");
    const list = content.querySelector("ol");
    const record = template("list-row");

    for (const id of readingOrder(board)) {
      const node = index.get(id);
      const row = record.cloneNode(true);
      const button = row.querySelector("button");
      const badge = row.querySelector(".eyebrow");
      button.dataset.node = id;
      showKind(badge, node);
      row.querySelector("[data-title]").textContent = label(node);

      if (node.author) badge.append(` · ${node.author}`);
      if (node.thumb) button.prepend(thumbnail(node));
      if (node.url) button.after(mediaLink(node));

      list.append(row);
    }

    surface.replaceChildren(content);
  }

  function inspect() {
    const node = index.get(selected);

    if (!node) {
      detail.replaceChildren(copy("shared-hint"));
      return;
    }

    const content = copy("shared-detail");
    const title = content.querySelector(".dp-name");
    const credit = content.querySelector(".dp-credit");
    const link = content.querySelector("[data-open]");
    const connections = content.querySelector("[data-connections]");
    content.querySelector(".dp-return span").textContent =
      view === "list" ? "Back to list" : "Back to map";
    showKind(content.querySelector(".dp-kind"), node);
    title.textContent = label(node);

    if (node.author) {
      credit.textContent = node.author;
      credit.href = href("teacher", node.author);
    } else credit.remove();

    if (node.summary) {
      const summary = content.querySelector(".dp-guide-summary");
      summary.textContent = node.summary;
      summary.hidden = false;
    }

    if (node.thumb) title.after(thumbnail(node));
    if (node.url) link.replaceWith(mediaLink(node));
    else {
      link.href = address(node);
      link.firstElementChild.textContent = `Open ${kindName(node).toLowerCase()}`;
    }

    for (const { from, to, kind, label: text } of board.links) {
      if (from !== selected && to !== selected) continue;

      const other = index.get(from === selected ? to : from);
      const row = copy("relation");
      const jump = row.querySelector("[data-jump]");
      let direction = from === selected ? "After this" : "Before this";

      if (kind === "related") direction = "Related";

      row.querySelector("[data-edit-wire]").remove();
      row.querySelector("[data-cut]").remove();
      jump.dataset.jump = other.id;
      jump.firstElementChild.textContent = [direction, text, kindText(other)]
        .filter(Boolean)
        .join(" · ");
      jump.lastElementChild.textContent = label(other);
      connections.append(row);
    }

    if (connections.childElementCount === 1) connections.remove();

    covers.inspect(content, node);
    detail.replaceChildren(content);
    detail.scrollTop = 0;
  }

  function select(id) {
    selected = id;

    for (const card of surface.querySelectorAll("[data-node]"))
      card.setAttribute("aria-pressed", Number(card.dataset.node) === selected);

    for (const wire of surface.querySelectorAll("[data-from]")) {
      const { from, to } = wire.dataset;
      const near = Number(from) === selected || Number(to) === selected;
      wire.dataset.light = near ? "near" : "quiet";
    }

    inspect();
  }

  function reveal() {
    const card = cardFor(selected);

    if (view === "canvas") camera.reveal(selected);

    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function paint(next) {
    const canvas = next === "canvas";
    view = next;
    camera.cancel();
    zoom.hidden = !canvas;
    surface.classList.toggle("dp-plane", canvas);
    surface.classList.toggle("grid-paper", canvas);

    for (const button of work.querySelectorAll(".dp-switch button"))
      button.setAttribute("aria-pressed", button.dataset.act === view);

    if (canvas) drawBoard();
    else drawList();

    covers.refresh();
    select(selected);
  }

  work.addEventListener(
    "click",
    (event) => {
      const button = event.target.closest("button");

      if (!button) return;

      const { node, jump, act } = button.dataset;

      if (node) {
        select(Number(node));

        // On a narrow screen the details sit below the map.
        if (detail.offsetTop > surface.parentElement.offsetTop) {
          detail.focus({ preventScroll: true });
          detail.scrollIntoView({ block: "start" });
        }
      } else if (jump) {
        select(Number(jump));
        reveal();
      } else if (act === "back") reveal();
      else if (act) paint(act);
    },
    { signal },
  );

  paint(shell.clientWidth < 600 ? "list" : "canvas");
}
