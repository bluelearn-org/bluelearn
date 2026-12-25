import {
  firstSpace,
  islandBounds,
  islandGrid,
  unpackBoard,
} from "./desk-geometry.js";

export { FOLDED_ISLAND_SIZE, islandBounds } from "./desk-geometry.js";

export const DESK_HUES = [
  { hue: 207, name: "Blue" },
  { hue: 224, name: "Indigo" },
  { hue: 194, name: "Cyan" },
  { hue: 162, name: "Teal" },
  { hue: 145, name: "Sage" },
  { hue: 274, name: "Violet" },
  { hue: 12, name: "Terracotta" },
  { hue: 326, name: "Rose" },
  { hue: 26, name: "Amber" },
];

const STORE = "bp:desk";
const mediaKinds = new Set(["link", "video", "document"]);
const freshId = () => crypto.getRandomValues(new Uint32Array(2)).join("-");
const webAddress = (value) =>
  typeof value === "string" &&
  /^https?:\/\/\S+$/i.test(value) &&
  URL.parse(value);

export function classifyInput(raw) {
  const value = raw.trim();
  const url = value.split(/[\r\n]/, 1)[0].trimEnd();
  const parsed = webAddress(url);

  if (!parsed) {
    // enough: one line up to 280 characters; add a type override for longer questions.
    const question = value.length <= 280 && /^[^\r\n]*\?$/.test(value);

    return { kind: question ? "question" : "note", text: value };
  }

  const host = parsed.hostname.replace(/^www\./, "");
  const path = parsed.pathname;
  const text = value.slice(url.length).trim();
  const title = text.split(/[\r\n]/, 1)[0] || host + (path === "/" ? "" : path);
  const fields = { url, host, title, text };
  let videoId;

  if (host === "youtu.be") videoId = path.split("/")[1];
  else if (/(^|\.)youtube\.com$/.test(host)) {
    if (path === "/watch") videoId = parsed.searchParams.get("v");
    else if (path.startsWith("/shorts/")) videoId = path.split("/")[2];
  }

  if (videoId && /^[\w-]+$/.test(videoId))
    return {
      kind: "video",
      ...fields,
      thumb: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    };

  if (/(^|\.)vimeo\.com$/.test(host) && path !== "/")
    return { kind: "video", ...fields, thumb: "" };

  const ext = /\.(pdf|md|txt|docx?|pptx?|xlsx?)$/i.exec(path)?.[1].toLowerCase();
  const paper = host === "arxiv.org" && /^\/pdf(\/|$)/.test(path);

  if (
    ext ||
    paper ||
    host === "docs.google.com" ||
    host === "drive.google.com" ||
    /(^|\.)notion\.so$/.test(host)
  )
    return { kind: "document", ...fields, ext: ext ?? (paper ? "pdf" : "") };

  return { kind: "link", ...fields };
}

// Both JSON files and browser snapshots can supply clickable URLs and images.
function readBoard(board) {
  if (!unpackBoard(board)) return false;

  return board.nodes.every((node) => {
    if (!mediaKinds.has(node.kind)) return true;

    const parsed = webAddress(node.url);

    if (!parsed) return false;

    // Don't load arbitrary thumbnails or display a host different from the URL.
    if (node.thumb || (node.host && parsed.hostname.replace(/^www\./, "") !== node.host)) {
      const { thumb, host } = classifyInput(node.url);
      node.thumb = thumb;
      node.host = host;
    }

    return true;
  });
}

export function readMaps() {
  let raw;
  try {
    raw = localStorage.getItem(STORE);
  } catch (err) {
    if (!(err instanceof DOMException)) throw err;

    return {
      maps: [],
      message:
        "This browser blocked local storage. Allow it and reload to open or save your maps.",
    };
  }

  if (raw === null) return { raw, maps: [] };

  try {
    const value = JSON.parse(raw);

    if (validImport(value)) {
      return {
        raw,
        maps: [{ id: "imported", name: "My first map", board: value }],
        migrate: true,
      };
    }

    const maps = value?.canvases ?? value?.maps;

    if (
      Array.isArray(maps) &&
      maps.every(
        (map) =>
          typeof map?.id === "string" &&
          typeof map.name === "string" &&
          validImport(map.board),
      )
    )
      return { raw, maps };
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
  }

  return {
    maps: [],
    message: "Your maps couldn’t be read. Nothing was changed.",
  };
}

// Advance the caller’s snapshot only after a successful write.
export function writeMaps(stored, next) {
  if (stored.raw === undefined) return stored.message;

  try {
    if (localStorage.getItem(STORE) !== stored.raw)
      return "Your maps changed in another tab. Copy any unsaved text, then reload before editing.";

    // Grid-only clients must reject pixel boards rather than overwrite their positions.
    const json = JSON.stringify({ canvases: next });
    localStorage.setItem(STORE, json);
    stored.raw = json;
    stored.maps = next;
  } catch (err) {
    if (!(err instanceof DOMException)) throw err;

    return "Not saved. Check that this browser allows local storage and has space left.";
  }
}

export function newMap(name) {
  return { id: freshId(), name, board: { nodes: [], links: [], islands: [] } };
}

function nextNodeId(nodes) {
  // Imported cards need not be in creation order.
  return nodes.reduce((last, node) => Math.max(last, node.id), 0) + 1;
}

export function withItem(board, item, width, origin, exactPos) {
  const id = nextNodeId(board.nodes);
  const { x, y } =
    exactPos ?? firstSpace(board.nodes, width, origin, board.islands);

  return {
    ...board,
    nodes: [...board.nodes, { ...item, id, x, y }],
    active: id,
  };
}

function wrapIsland(board, id, opts) {
  const island = {
    id,
    title: opts.title || "New island",
    hue: opts.hue ?? 207,
    x: 0,
    y: 0,
    folded: false,
  };
  const { x, y } = islandBounds(island, board.nodes);
  island.x = x;
  island.y = y;

  return {
    board: { ...board, islands: [...(board.islands ?? []), island] },
    island,
  };
}

export function createIsland(board, nodeIds, opts = {}) {
  const islandId = `isl-${freshId()}`;
  const ids = new Set(nodeIds);
  const nodes = board.nodes.map((node) =>
    ids.has(node.id) ? { ...node, islandId } : node,
  );

  return wrapIsland({ ...board, nodes }, islandId, opts);
}

function updateIsland(board, id, change) {
  return {
    ...board,
    islands: board.islands.map((island) =>
      island.id === id ? { ...island, ...change(island) } : island,
    ),
  };
}

export function toggleIslandFold(board, islandId) {
  return updateIsland(board, islandId, (island) => {
    if (island.folded) return { folded: false };

    const { x, y } = islandBounds(island, board.nodes);

    return { x, y, folded: true };
  });
}

export function renameIsland(board, islandId, title) {
  return updateIsland(board, islandId, () => ({ title }));
}

export function tintIsland(board, islandId, hue) {
  return updateIsland(board, islandId, () => ({ hue }));
}

export function moveIsland(board, islandId, dx, dy) {
  const offset = ({ x, y }) => ({ x: x + dx, y: y + dy });

  return {
    ...updateIsland(board, islandId, offset),
    nodes: board.nodes.map((node) =>
      node.islandId === islandId ? { ...node, ...offset(node) } : node,
    ),
  };
}

export function dissolveIsland(board, islandId) {
  return {
    ...board,
    islands: board.islands.filter((island) => island.id !== islandId),
    nodes: board.nodes.map((node) =>
      node.islandId === islandId ? { ...node, islandId: null } : node,
    ),
  };
}

function copyIsland(board, payload) {
  const { guides, edges = [] } = payload;
  const place = islandGrid(board, guides.length);
  const islandId = `isl-${freshId()}`;
  const first = nextNodeId(board.nodes);
  const ids = new Map();
  const nodes = board.nodes.slice();

  for (const [i, guide] of guides.entries()) {
    const id = first + i;
    ids.set(guide.slug, id);
    nodes.push({ ...guide, kind: "guide", id, islandId, ...place(i) });
  }

  const links = edges.length ? board.links.slice() : board.links;
  for (const [a, b] of edges) {
    const from = ids.get(a);
    const to = ids.get(b);

    if (from && to && from !== to) links.push({ from, to, kind: "order" });
  }

  return wrapIsland({ ...board, nodes, links, active: first }, islandId, payload)
    .board;
}

export function copyFromWorldToMap(stored, target, payload) {
  if (stored.message) return { ok: false, message: stored.message };

  const existing = stored.maps.find((map) => map.id === target.mapId);
  const name = target.newMapName?.trim();

  if (!existing && !name)
    return {
      ok: false,
      message: target.mapId
        ? "That map is no longer available."
        : "Give this map a name.",
    };

  const map = existing ?? newMap(name);
  let board = map.board;

  if (payload.type === "guide") {
    const { guide } = payload;
    const pin = board.nodes.find(
      (node) =>
        node.kind === "guide" &&
        node.slug === guide.slug &&
        (node.variant || "") === (guide.variant || "") &&
        !node.local &&
        (node.edition || "") === (guide.edition || ""),
    );

    if (pin) {
      if (board.islands?.some((i) => i.id === pin.islandId && i.folded))
        board = toggleIslandFold(board, pin.islandId);

      board = { ...board, active: pin.id };
    } else board = withItem(board, { ...guide, kind: "guide" });
  } else if (payload.type === "island" && payload.guides?.length) {
    board = copyIsland(board, payload);
  } else return { ok: false, message: "There are no guides to copy." };

  const next = { ...map, board };
  const message = writeMaps(
    stored,
    existing
      ? stored.maps.map((item) => (item === existing ? next : item))
      : [...stored.maps, next],
  );

  if (message) return { ok: false, message };

  return {
    ok: true,
    mapId: map.id,
    mapName: map.name,
    addedCount: board.nodes.length - map.board.nodes.length,
  };
}

// A board can contain cards from imported files or richer device records.
// Select fields before the request, never serialize an entire stored card.
export function accountBoard(board, { accountDrafts = false } = {}) {
  const nodes = board.nodes.map((n) => {
    const { id, kind, x, y, hue, islandId } = n;
    const card = { id, kind, x, y, hue, islandId };

    if (kind === "draft") {
      if (accountDrafts && n.accountDraftId) card.accountDraftId = n.accountDraftId;
    } else if (kind === "note" || kind === "question") {
      card.text = n.text;
      if (n.requestId) card.requestId = n.requestId;
    } else if (mediaKinds.has(kind)) {
      card.url = n.url;
      card.text = n.text ?? "";
    } else {
      for (const key of [
        "slug", "title", "author", "summary", "path", "node", "focus",
        "view", "route", "planet", "island", "variant", "local", "edition",
      ]) {
        if (typeof n[key] === "string" && n[key]) card[key] = n[key];
      }
    }

    return card;
  });
  const links = board.links.map(({ from, to, kind = "order", label }) => ({
    from, to, kind, label,
  }));
  const islands = board.islands.map(({ id, title, hue, x, y, folded }) => ({
    id, title, hue, x, y, folded,
  }));

  return { nodes, links, islands, active: board.active };
}

export function openAccountBoard(board) {
  if (!validImport(board)) return false;

  for (const node of board.nodes) {
    if (!mediaKinds.has(node.kind)) continue;

    // Thumbnails and host labels always come from the actual destination.
    const fields = classifyInput(`${node.url}\n${node.text || ""}`);

    if (!mediaKinds.has(fields.kind)) return false;

    Object.assign(node, fields);
  }

  return true;
}

function unlinkDrafts(board) {
  if (!board.nodes.some((node) => node.kind === "draft")) return board;

  const nodes = board.nodes.map((node) => {
    if (node.kind !== "draft") return node;

    const { id, kind, x, y, hue, islandId } = node;

    return { id, kind, x, y, hue, islandId };
  });

  return { ...board, nodes };
}

export function exportMapJson({ name, board }) {
  return JSON.stringify(
    {
      format: "bluelearn-desk",
      version: 1,
      exportedAt: new Date().toISOString(),
      map: { name, board: unlinkDrafts(board) },
    },
    null,
    2,
  );
}

function validCard(node) {
  if (node.hue != null && !Number.isFinite(node.hue)) return false;

  for (const key of [
    "title", "text", "host", "ext", "author", "summary", "thumb", "requestId",
    "variant", "edition", "local", "path", "node", "view", "route", "planet", "island", "focus",
  ]) {
    if (node[key] != null && typeof node[key] !== "string") return false;
  }

  switch (node.kind) {
    case "note":
    case "question":
      return typeof node.text === "string";
    case "guide":
    case "map":
      return typeof node.slug === "string" && typeof node.title === "string";
    case "draft":
      return (node.draftId == null || typeof node.draftId === "string") &&
        (node.accountDraftId == null || typeof node.accountDraftId === "string");
    default:
      return mediaKinds.has(node.kind);
  }
}

function validImport(board) {
  if (board?.islands !== undefined && !Array.isArray(board.islands)) return false;
  if (!readBoard(board)) return false;

  const frames = new Set();
  for (const island of board.islands) {
    if (
      typeof island?.id !== "string" ||
      !island.id ||
      frames.has(island.id) ||
      typeof island.title !== "string" ||
      !Number.isFinite(island.hue) ||
      !Number.isFinite(island.x) ||
      !Number.isFinite(island.y) ||
      typeof island.folded !== "boolean"
    )
      return false;

    frames.add(island.id);
  }

  const ids = new Set();
  for (const node of board.nodes) {
    if (
      !Number.isSafeInteger(node.id) ||
      ids.has(node.id) ||
      frames.has(String(node.id)) ||
      (node.islandId != null && !frames.has(node.islandId)) ||
      !validCard(node)
    )
      return false;

    ids.add(node.id);
  }

  if (board.active != null && !ids.has(board.active)) return false;

  return board.links.every(
    (link) =>
      ids.has(link?.from) &&
      ids.has(link.to) &&
      link.from !== link.to &&
      (link.kind === undefined || link.kind === "order" || link.kind === "related") &&
      (link.label === undefined || typeof link.label === "string"),
  );
}

export function parseImportedMap(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;

    return { ok: false, message: "This file isn’t valid JSON." };
  }

  const packaged = value?.format !== undefined;

  if (packaged) {
    if (
      value.format !== "bluelearn-desk" ||
      (value.version !== undefined && value.version !== 1)
    )
      return { ok: false, message: "This map format isn’t supported." };

    value = value.map;
  }

  const named = packaged || value?.board !== undefined;
  const name = named ? value?.name : "Imported map";
  const board = named ? value?.board : value;

  if (typeof name !== "string" || !name.trim() || !validImport(board))
    return { ok: false, message: "This file doesn’t contain a valid map." };

  const map = newMap(name);
  // Never let an imported ID resolve to a draft in this browser profile.
  map.board = unlinkDrafts(board);

  return { ok: true, map };
}
