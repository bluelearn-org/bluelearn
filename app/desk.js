import { navigate } from "astro:transitions/client";
import {
  passNotice,
  resolveNotice,
  setNotice,
} from "./src/primitives/notice.js";
import { href } from "./shared.js";
import { cardWidth, cardHeight, freeRegion } from "./src/features/desk-geometry.js";
import {
  DESK_HUES,
  classifyInput,
  createIsland,
  dissolveIsland,
  exportMapJson,
  islandBounds,
  moveIsland,
  newMap,
  parseImportedMap,
  readMaps,
  renameIsland,
  tintIsland,
  toggleIslandFold,
  withItem,
  writeMaps,
} from "./src/features/desk-maps.js";
import { draftKey, openDraft, readDrafts } from "./src/features/drafts.js";
import { accountRequest } from "./src/data/account.js";
import { sameWork } from "./src/data/shelf.js";
import {
  accountEdits,
  accountIndex,
  mountAccountMap,
  offerBoardCopy,
} from "./src/features/desk-account.js";
import { mountShare } from "./src/features/desk-share.js";
import { renderShared } from "./src/features/desk-shared.js";
import { canvasGestures } from "./src/features/desk-canvas.js";
import { strokeWithMid } from "./src/features/desk-wires.js";
import { deskCovers } from "./src/features/desk-covers.js";
import { bindSearch, candidate } from "./src/features/search.js";

const names = {
  note: "Note",
  question: "Question",
  draft: "Draft",
  guide: "Guide",
  map: "Path",
  link: "Link",
  video: "Video",
  document: "Document",
};
const isMedia = ({ kind }) =>
  kind === "link" || kind === "video" || kind === "document";
const cardCount = (count) => `${count} ${count === 1 ? "card" : "cards"}`;
const kindLabel = (item) =>
  item.kind === "map" && item.slug === "world" ? "Map" : names[item.kind];
const kindName = (item) => kindLabel(item).toLowerCase();
const kindText = (item, alternate = " · Alternate") =>
  kindLabel(item) + (item.kind === "guide" && item.variant && !item.local ? alternate : "");
const number = (n) => String(n).padStart(2, "0");
const template = (part) => document.getElementById(`desk-${part}`).content;
const copy = (part) => template(part).cloneNode(true);

function showKind(badge, item, alternate) {
  badge.prepend(copy(`kind-${item.kind}`), kindText(item, alternate));
}

// A pasted URL uses the first note line as its title.
function mediaNote(item) {
  const text = item.text ?? "";

  if (!item.title) return text;
  if (text === item.title) return "";

  const end = item.title.length;

  return text.startsWith(item.title) && /[\r\n]/.test(text[end])
    ? text.slice(end).trimStart()
    : text;
}

function mediaLink(item) {
  const link = copy("external").firstElementChild;
  const badge = [item.ext?.toUpperCase(), item.host].filter(Boolean).join(" · ");

  link.href = item.url;
  link.title = item.url;
  link.firstElementChild.textContent = badge || item.url;
  link.setAttribute("aria-label", `Open ${item.title || item.url} in a new tab`);

  return link;
}

function thumbnail(item) {
  const image = document.createElement("img");

  image.className = "dp-thumb";
  image.alt = "";
  image.loading = "lazy";
  image.referrerPolicy = "no-referrer";
  image.onerror = () => image.remove();
  image.src = item.thumb;

  return image;
}

function downloadMap(map) {
  const link = document.createElement("a");
  const file = new Blob([exportMapJson(map)], { type: "application/json" });

  link.download = `${map.name.replace(/[\\/:*?"<>|]/g, "-")}.json`;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

function showCredit(link, author) {
  if (!author) {
    link.remove();
    return;
  }

  link.href = href("teacher", author);
  link.textContent = author;
}

function address(item) {
  if (item.kind === "draft")
    return item.accountDraftId
      ? href("write", "", { account: item.accountDraftId })
      : href("write", item.draftId);
  if (item.edition) return href("community", "", { edition: item.edition });

  const params = {};
  for (const key of ["path", "node", "focus", "view", "variant", "route", "planet", "island", "local"]) {
    if (item[key]) params[key] = item[key];
  }
  return href(item.kind === "map" ? "map" : "guide", item.slug, params);
}

function reference(kind, record) {
  const { slug, title, author, curator, variant, path, node, focus, view, route, planet, island, local, edition } = record;
  return {
    kind,
    slug,
    title,
    author: author || curator,
    variant,
    path,
    node,
    focus,
    view,
    route,
    planet,
    island,
    local,
    edition,
  };
}

function starters(ctx) {
  const map = ctx.objectives.find(
    (item) => item.guides_total > 1 && item.guides_total <= 5,
  );
  const picks = ctx.guides.slice(0, 2).map((item) => reference("guide", item));
  if (map) picks.splice(1, 0, reference("map", map));
  return picks;
}

// Only order edges enter the parent index. A public island may contain
// conflicting prerequisites from several paths; visit each card once.
function readingOrder(parents, through) {
  const order = new Set();
  const visited = new Set();

  function visit(id) {
    if (visited.has(id)) return;

    visited.add(id);
    parents.get(id).forEach(visit);
    order.add(id);
  }

  if (through === undefined) {
    for (const id of parents.keys()) visit(id);
  } else visit(through);

  return order;
}

function boardSnapshot(mapId, board, selectedIds, activeNode, index) {
  const activeIsland = activeNode?.islandId
    ? board.islands.find((island) => island.id === activeNode.islandId)
    : undefined;
  const neighbors = [];

  if (activeNode) {
    for (const [edgeId, link] of board.links.entries()) {
      const outgoing = link.from === activeNode.id;

      if (!outgoing && link.to !== activeNode.id) continue;

      const node = index.get(outgoing ? link.to : link.from);
      neighbors.push({ edgeId, link, node, outgoing });
    }
  }

  return { mapId, selectedIds, activeNode, activeIsland, neighbors, board };
}

function washes(host, value, clear = false) {
  function dot(hue, name) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.hue = hue ?? "";
    button.title = name;
    button.setAttribute("aria-label", name);
    button.setAttribute("aria-pressed", value === hue);

    if (hue !== null) button.style.setProperty("--bp-hue", hue);

    host.append(button);
  }

  host.replaceChildren();

  for (const { hue, name } of DESK_HUES) dot(hue, `${name} wash`);

  if (clear) dot(null, "Clear wash");
}

function lantern(trail, before, after) {
  const here = trail.at(-1);
  const choices = after.get(here);
  const light = new Map();
  const previous = new Map();

  for (const next of choices) {
    for (const branch of after.get(next)) light.set(branch, "branch");
  }

  // An exit can also be a neighbour, or lead back into the walked route.
  for (const [i, step] of trail.entries()) {
    previous.set(step, trail[i - 1]);
    for (const exit of after.get(step)) light.set(exit, "quiet");
    light.set(step, "trail");
  }

  for (const id of before.get(here)) light.set(id, "near");
  for (const id of choices) light.set(id, "near");
  light.set(here, "near");

  function wire(from, to) {
    if (previous.get(to) === from) return "trail";
    if (from === here || to === here) return "near";
    if (!light.has(from) || !light.has(to) || light.get(from) === "branch")
      return;
    if (light.get(to) === "branch")
      return choices.has(from) ? "branch" : undefined;

    return "quiet";
  }

  return { light, wire };
}

function guideCount(start, index, after) {
  // A shared guide at a merge is one stop, however many ways lead there.
  const reached = new Set([start]);
  let count = 0;

  for (const id of reached) {
    if (index.get(id).kind === "guide") count++;

    for (const next of after.get(id)) reached.add(next);
  }

  return `${count} ${count === 1 ? "guide" : "guides"}`;
}

function remember(map, trail, view) {
  const state = history.state;
  const previous = state?.bpDesk;

  if (
    previous?.map === map &&
    previous.view === view &&
    previous.trail.length === trail.length &&
    trail.every((step, i) => previous.trail[i] === step)
  )
    return;

  history.replaceState({ ...state, bpDesk: { map, trail, view } }, "");
}

function draftTitle(id) {
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey(id)));

    if (typeof draft?.title === "string" && draft.id === id)
      return draft.title.trim() || "Untitled guide";
  } catch (err) {
    if (!(err instanceof DOMException || err instanceof SyntaxError)) throw err;
  }

  return null;
}

function shelf(ctx, work, chooseMap) {
  const { root, signal, shelfDevice, shelfLabel, shelfAccount } = ctx;
  const isHistory = ctx.page === "history";
  const browser = { scope: "browser" };
  root.querySelector("[data-private]").textContent = shelfDevice
    ? "Shared in this browser"
    : `Private · ${shelfLabel}`;

  if (shelfDevice && shelfAccount) {
    const sibling = isHistory ? "library" : "history";
    root.querySelector(".page-head a.btn").href = href(sibling, "", browser);
  }

  const dates =
    isHistory &&
    new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  const record = template("shelf-row");

  function paint(focus) {
    const entries = isHistory ? ctx.history : ctx.saved;
    const content = copy("shelf");
    const list = content.querySelector("ul");
    const scope = content.querySelector("[data-scope]");
    const empty = content.querySelector(".dp-shelf > .dp-explain");
    content.querySelector(".dp-count").textContent = number(entries.length);

    if (shelfAccount) {
      scope.textContent = shelfDevice ? `View ${shelfAccount}` : "View this browser";
      scope.href = href(ctx.page, "", shelfDevice ? {} : browser);
    } else scope.remove();

    if (isHistory) {
      const remember = content.querySelector("[data-record]");
      const clear = content.querySelector("[data-clear]");
      const status = content.querySelector("[data-history-state]");
      const destination = shelfDevice
        ? "in this browser"
        : `for ${shelfLabel} across devices`;
      const scope = shelfDevice ? `${destination} when signed out` : destination;
      remember.textContent = ctx.rememberHistory
        ? "Pause history"
        : "Turn on history";
      status.textContent = ctx.rememberHistory
        ? `Keeping the last 100 guides you open ${scope}.`
        : `History is off ${scope}.`;
      clear.hidden = !entries.length;
      content.querySelector("[data-confirm-text]").textContent =
        `This removes every entry ${destination}. Your library will stay as it is.`;

      if (!ctx.rememberHistory)
        empty.textContent = "Turn on history to keep the guides you open next.";
    }

    if (entries.length) empty.remove();
    else list.remove();

    for (const [index, entry] of entries.entries()) {
      const item = isHistory ? reference("guide", entry) : entry;
      const row = record.cloneNode(true);
      const saved = !isHistory || ctx.saved.some((s) => sameWork(s, item));
      const path =
        item.path && ctx.objectives.find((map) => map.slug === item.path);
      const at = isHistory && entry.at;
      const badge = row.querySelector(".dp-kind");
      showKind(badge, item);
      if (item.edition) badge.append(" · Community edition");
      if (at && Number.isFinite(new Date(at).getTime()))
        badge.append(` · ${dates.format(at)}`);

      const title = row.querySelector(".dp-title");
      title.href = address(item);
      title.textContent = item.title;
      const byline = row.querySelector(".dp-byline");

      if (item.author || path) {
        const credit = byline.querySelector(".dp-credit");

        if (item.local && item.author) credit.textContent = item.author;
        else showCredit(credit, item.author);

        const link = byline.querySelector("[data-path]");

        if (path) {
          if (item.author) link.before(" · ");
          link.href = address({
            kind: "map",
            slug: item.path,
            node: item.node,
            focus: item.focus,
            view: item.view,
            route: item.route,
            variant: item.variant,
          });
          link.textContent = path.title;
        } else link.remove();
      } else byline.remove();

      const place = row.querySelector("[data-place]");
      place.dataset.place = index;
      const placeLabel = shelfDevice ? "Add to map" : "Add to browser map";
      place.querySelector("span").textContent = placeLabel;
      place.setAttribute("aria-label", `${placeLabel}: ${item.title}`);
      const bookmark = row.querySelector("[data-save]");
      const action = saved
        ? `Remove ${kindName(item)} from library`
        : `Save ${kindName(item)} to library`;
      bookmark.dataset.save = index;
      bookmark.title = `${action} · ${shelfLabel}`;
      bookmark.setAttribute("aria-label", `${bookmark.title}: ${item.title}`);
      bookmark.setAttribute("aria-pressed", saved);

      if (isHistory) {
        const forget = row.querySelector("[data-forget]");
        forget.dataset.forget = index;
        forget.title = "Remove from history";
        forget.setAttribute("aria-label", `${forget.title}: ${item.title}`);
      }

      list.append(row);
    }

    work.replaceChildren(content);

    if (!focus) return;

    const target = work.querySelector(focus) || work.querySelector(".dp-browse");
    target.focus({ preventScroll: true });
  }

  async function update(button, action, focus) {
    const buttons = work.querySelectorAll("button");
    for (const control of buttons) control.disabled = true;

    const result = await action();

    if (signal.aborted) return;
    if (result !== undefined) return paint(focus);

    for (const control of buttons) control.disabled = false;
    button.focus({ preventScroll: true });
  }

  work.addEventListener(
    "click",
    (event) => {
      const button = event.target.closest("button");

      if (!button || button.closest("dialog")) return;

      const entries = isHistory ? ctx.history : ctx.saved;
      const { place, save, forget } = button.dataset;

      if (place !== undefined) {
        const entry = entries[place];
        chooseMap(reference(entry.kind || "guide", entry));
      } else if (save !== undefined) {
        const item = isHistory
          ? reference("guide", entries[save])
          : entries[save];
        update(button, () => ctx.toggleSave(item), `[data-save="${save}"]`);
      } else if (forget !== undefined) {
        update(
          button,
          () => ctx.forgetHistory(entries[forget]),
          `[data-forget="${forget}"]`,
        );
      } else if (button.hasAttribute("data-record")) {
        update(
          button,
          () => ctx.setRememberHistory(!ctx.rememberHistory),
          "[data-record]",
        );
      } else if (button.hasAttribute("data-clear")) {
        const confirm = work.querySelector("[data-confirm-clear]");
        confirm.returnValue = "";
        confirm.onclose = () => {
          if (!signal.aborted && confirm.returnValue === "clear")
            update(button, () => ctx.forgetHistory(), "[data-record]");
        };
        confirm.showModal();
      }
    },
    { signal },
  );

  paint();
}

export async function render(ctx) {
  if (ctx.page === "maps" && (ctx.params.has("share") || ctx.params.has("shared")))
    return renderShared(ctx);
  if (ctx.page === "maps" && ctx.params.has("account"))
    return mountAccountMap(ctx, renderDesk);

  renderDesk(ctx);
}

function renderDesk(ctx, account) {
  const { root, page, id, signal } = ctx;
  const stored = account ? null : readMaps();
  const { migrate, message } = stored ?? {};
  const isMaps = page === "maps";
  const entry = isMaps && id
    ? account?.map ?? stored.maps.find((map) => map.id === id)
    : null;
  const title = isMaps
    ? id
      ? (entry?.name ?? (message ? "Map unavailable" : "Map not found"))
      : "My maps"
    : page === "history"
      ? "Reading history"
      : "Library";

  root.replaceChildren(copy("shell"));
  const shell = root.firstElementChild;
  const dialog = shell.querySelector("dialog");
  const work = shell.querySelector(".dp-work");
  const pageError = shell.querySelector("[data-desk-error]");
  const create = isMaps ? shell.querySelector("[data-new-map]") : null;
  shell.querySelector("h1").textContent = title;

  if (isMaps && id) {
    shell.querySelector(".dp-crumb").hidden = false;
    shell.querySelector("[data-index-actions]").hidden = true;
  }

  if (entry) {
    shell.querySelector("[data-map-actions]").hidden = false;
    shell.classList.add("dp-map-editor");
    shell.style.setProperty("--dp-w", `${cardWidth}px`);
    shell.style.setProperty("--dp-h", `${cardHeight}px`);
  }

  const on = (target, type, handler) =>
    target.addEventListener(type, handler, { signal });
  const asideWidth = () =>
    parseInt(getComputedStyle(shell).getPropertyValue("--dp-aside"));
  const availableWidth = () => shell.clientWidth - asideWidth();

  function error(message) {
    const target = dialog.open
      ? dialog.querySelector("[data-desk-error]")
      : pageError;

    setNotice(target, message);
  }

  function saveMaps(next) {
    const message = writeMaps(stored, next);

    if (message) {
      error(message);
      return false;
    }

    setNotice(pageError, "");

    return true;
  }

  function updateMap(next) {
    return saveMaps(
      stored.maps.map((map) => (map.id === next.id ? next : map)),
    );
  }

  let modal;

  function popup(fields, title, actions) {
    const form = copy("dialog").firstElementChild;
    form.querySelector("h2").textContent = title;
    form.lastElementChild.before(copy(fields));

    actions.prepare?.(form);
    modal = actions;
    dialog.replaceChildren(form);

    if (!dialog.open) dialog.showModal();
    else form.querySelector("[autofocus]")?.focus();
  }

  on(dialog, "submit", (event) => {
    event.preventDefault();
    modal.submit?.(event.target);
  });
  on(dialog, "click", (event) => {
    const button = event.target.closest("button");

    if (!button) return;
    if (button.dataset.act === "close") dialog.close();
    else modal.click?.(button, button.form);
  });

  function endModal() {
    modal = undefined;
    dialog.replaceChildren();
  }

  on(dialog, "close", () => {
    if (!dialog.open) endModal();
  });
  signal.addEventListener(
    "abort",
    () => {
      dialog.close();
      endModal();
    },
    { once: true },
  );

  if (message) error(message);
  // Migrate in place so tabs still holding the old snapshot cannot overwrite it.
  if (migrate) saveMaps(stored.maps);

  function openMap(map, item) {
    dialog.close();
    const url = href("maps", map.id);

    if (item == null) navigate(url);
    else navigate(url, { state: { bpDesk: { map: map.id, trail: [item] } } });
  }

  function nameMap(map, item, rename) {
    popup("map-name", map ? "Rename map" : "New map", {
      prepare(form) {
        form.elements.mapName.value = map?.name ?? "";
        form.querySelector('[type="submit"]').textContent = map
          ? "Save name"
          : "Create map";

        if (!map) {
          const hint = form.querySelector(".dp-hint");
          hint.textContent = item
            ? `On this device · Starts with ${item.title}`
            : "Anyone using this browser profile can open this device map.";
          hint.hidden = false;
        }
      },
      submit(form) {
        const name = form.elements.mapName.value.trim();

        if (!name) return error("Give this map a name.");

        if (rename) return rename(form, name);
        if (map) {
          if (name !== map.name && !updateMap({ ...map, name })) return;

          dialog.close();
          paintIndex(map.id);
        } else {
          const next = newMap(name);

          if (item) next.board = withItem(next.board, item, availableWidth());

          if (saveMaps([...stored.maps, next]))
            openMap(next, next.board.active);
        }
      },
    });
  }

  function chooseMap(item) {
    const { maps } = stored;

    if (!maps.length) return nameMap(null, item);

    popup("choose-map", "Add to map", {
      prepare(form) {
        form.querySelector(".dp-excerpt").textContent = item.title;
        const choices = form.querySelector(".dp-picks");
        const record = template("map-choice");

        for (const [i, map] of maps.entries()) {
          const row = record.cloneNode(true);
          row.querySelector("button").dataset.destination = i;
          const name = row.querySelector("[data-map-name]");
          name.textContent = map.name;

          if (map.board.nodes.some((n) => sameWork(n, item))) {
            name.classList.add("bp-forward");
            row.querySelector("svg").remove();
            row.querySelector(".dp-added").hidden = false;
          }

          choices.append(row);
        }
      },
      click(button) {
        if (button.hasAttribute("data-create")) return nameMap(null, item);
        if (!button.hasAttribute("data-destination")) return;

        const map = maps[button.dataset.destination];
        const pin = map.board.nodes.find((n) => sameWork(n, item));

        if (pin) return openMap(map, pin.id);

        const board = withItem(map.board, item, availableWidth());

        if (updateMap({ ...map, board })) openMap(map, board.active);
      },
    });
  }

  function mapRow(map, url, count) {
    const row = copy("map-row");
    row.querySelector(".dp-map-title").href = url;
    row.querySelector("strong").textContent = map.name;
    row.querySelector(".dp-byline").textContent = cardCount(count);
    row.querySelector("[data-rename]").setAttribute("aria-label", `Rename map: ${map.name}`);
    row.querySelector("[data-remove]").setAttribute("aria-label", `Remove map: ${map.name}`);

    return row;
  }

  function removeMap(map, remove) {
    popup("remove-map", "Remove map?", {
      prepare(form) {
        form.querySelector(".dp-excerpt").textContent = map.name;
      },
      submit: remove,
    });
  }

  function paintIndex(focusId) {
    const { maps } = stored;
    const content = copy("index");
    const list = content.querySelector("ul");
    content.querySelector(".dp-count").textContent = number(maps.length);

    if (maps.length) content.querySelector(".dp-explain").remove();
    else list.remove();

    for (const [i, map] of maps.entries()) {
      const row = mapRow(map, href("maps", map.id), map.board.nodes.length);
      row.querySelector("[data-rename]").dataset.rename = i;
      row.querySelector("[data-remove]").dataset.remove = i;
      list.append(row);
    }

    work.replaceChildren(content);

    if (focusId) {
      const index = maps.findIndex((map) => map.id === focusId);

      work
        .querySelector(`[data-rename="${index}"]`)
        ?.focus({ preventScroll: true });
    }
  }

  if (!isMaps) return shelf(ctx, work, chooseMap);

  if (!entry) {
    if (id) {
      if (!message) work.replaceChildren(copy("missing-map"));
      return;
    }

    const section = copy("account-index").firstElementChild;
    work.after(section);
    accountIndex({ section, signal, dialog, nameMap, removeMap, row: mapRow });

    const importButton = shell.querySelector("[data-import-map]");
    const upload = shell.querySelector('input[type="file"]');

    if (message) {
      create.disabled = true;
      importButton.disabled = true;
      return;
    }

    on(importButton, "click", () => upload.click());
    on(upload, "change", async () => {
      const file = upload.files[0];

      if (!file) return;

      upload.value = "";
      let text;

      try {
        text = await file.text();
      } catch (err) {
        if (!(err instanceof DOMException)) throw err;

        return error("This file couldn’t be read. Choose another JSON file.");
      }

      if (signal.aborted) return;

      const result = parseImportedMap(text);

      if (!result.ok) return error(result.message);

      if (saveMaps([...stored.maps, result.map])) openMap(result.map);
    });
    on(create, "click", () => nameMap());
    on(work, "click", (event) => {
      const { maps } = stored;
      const rename = event.target.closest("[data-rename]");
      const remove = event.target.closest("[data-remove]");

      if (rename) return nameMap(maps[rename.dataset.rename]);
      if (!remove) return;

      const map = maps[remove.dataset.remove];

      removeMap(map, () => {
        if (!saveMaps(maps.filter((other) => other !== map))) return;

        dialog.close();
        paintIndex();
        create.focus({ preventScroll: true });
      });
    });

    paintIndex();
    return;
  }

  const titles = new Map();
  const draftField = account ? "accountDraftId" : "draftId";

  if (account) {
    if (account.draftError) error(account.draftError);
    for (const draft of account.drafts ?? [])
      titles.set(draft.id, draft.title?.trim() || "Untitled guide");
  } else {
    for (const node of entry.board.nodes) {
      if (node.kind === "draft" && node.draftId)
        titles.set(node.draftId, draftTitle(node.draftId));
    }
  }

  async function drafts() {
    const items = account
      ? await accountRequest("/drafts", { userId: account.user.id, signal })
      : readDrafts().items;

    titles.clear();
    for (const draft of items)
      titles.set(draft.id, draft.title?.trim() || "Untitled guide");

    return items;
  }

  async function pickDraft(original) {
    let items;

    try {
      items = await drafts();
    } catch (failure) {
      if (!signal.aborted)
        error(account ? failure.message : "This browser couldn’t read your drafts.");
      return;
    }

    if (signal.aborted) return;

    const linked = new Set(board.nodes.map((node) => node[draftField]));
    const choices = items.filter((draft) => !linked.has(draft.id));

    if (!choices.length)
      return error(`No other drafts available. Create a draft ${account ? "in this account" : "on this device"} first.`);

    popup("choose-draft", "Link draft", {
      prepare(form) {
        form.querySelector(".dp-hint").textContent = account
          ? `Drafts saved to @${account.user.username}`
          : "Drafts on this device";
        for (const draft of choices)
          form.elements.draft.add(new Option(titles.get(draft.id), draft.id));
      },
      submit(form) {
        const card = { kind: "draft", [draftField]: form.elements.draft.value };

        if (!original) return place(card);

        const nodes = board.nodes.map((node) =>
          node === original ? { ...node, ...card } : node,
        );

        if (save({ ...board, nodes, active: original.id })) finish(original.id);
      },
    });
  }

  function label(item) {
    if (item.kind === "draft")
      return item[draftField]
        ? titles.get(item[draftField]) ?? "Draft unavailable"
        : "Unlinked draft";

    return isMedia(item)
      ? item.title || item.host || item.url || names[item.kind]
      : item.text ?? item.title;
  }

  const recent = ctx.history.map((item) => reference("guide", item));
  const position = history.state?.bpDesk;
  const resume = position?.map === id ? position : null;
  let trail = resume?.trail.slice() ?? [];
  const requestedCard = ctx.params.get("card");
  let active = trail.at(-1) ?? (requestedCard ? Number(requestedCard) : entry.board.active);
  let view =
    resume?.view ??
    (entry.board.nodes.length && (shell.clientWidth || window.innerWidth) < 600
      ? "list"
      : "canvas");
  let board, index, before, after, startPicks, panel;
  let captureText = "";
  const selectedIds = new Set();
  const editor = copy("editor");
  const surface = editor.querySelector(".dp-surface");
  const stage = editor.querySelector(".dp-stage");
  const bar = editor.querySelector(".dp-selection-bar");
  const detail = editor.querySelector(".dp-detail");
  work.replaceChildren(editor);
  const covers = deskCovers(ctx, surface);
  const camera = canvasGestures(work, {
    signal,
    move: (node, x, y) => moveTo(node, x, y, "drag"),
    connect: linkItems,
    quickCreate: (x, y) => compose({ x, y }),
    selectMulti,
    moveIsland: (islandId, dx, dy) =>
      changeBoard(moveIsland(board, islandId, dx, dy)),
  });

  function useBoard(next) {
    board = next;
    index = new Map();
    before = new Map();
    after = new Map();

    for (const node of board.nodes) {
      index.set(node.id, node);
      before.set(node.id, []);
      after.set(node.id, new Set());
    }

    for (const { from, to, kind } of board.links) {
      if (kind === "related") continue;

      before.get(to).push(from);
      after.get(from).add(to);
    }

    // A disconnected edge, including an edit made while away, breaks the trail.
    let start = trail.length - 1;
    while (start > 0 && after.get(trail[start - 1])?.has(trail[start])) start--;

    if (start > 0) trail = trail.slice(start);
  }

  useBoard(entry.board);
  selectOne(index.has(active) ? active : board.nodes.at(-1)?.id);

  const controls = { shell, signal, entry, read: () => board };
  const edits = account
    ? accountEdits({ ...controls, user: account.user })
    : null;

  if (!account) offerBoardCopy({ ...controls, dialog, popup });
  mountShare({ root, account: Boolean(account), id, signal });

  function selectOne(nodeId) {
    active = nodeId;
    selectedIds.clear();

    if (nodeId !== undefined) selectedIds.add(nodeId);
  }

  function selectMulti(nodeId, additive) {
    if (!additive) selectOne(nodeId);
    else if (selectedIds.delete(nodeId)) {
      if (active === nodeId && selectedIds.size)
        active = selectedIds.values().next().value;
    } else {
      selectedIds.add(nodeId);
      active = nodeId;
    }

    paint();
    surface.querySelector(`[data-node="${nodeId}"]`)?.focus({ preventScroll: true });
  }

  function save(next) {
    if (!account && !updateMap({ ...entry, board: next })) return false;

    useBoard(next);
    if (edits) {
      setNotice(pageError, "");
      edits.refresh();
    }

    return true;
  }

  function changeBoard(next) {
    if (!save(next)) return false;

    paint();

    return true;
  }

  function place(item, point, nearCenter = false) {
    let origin = view === "canvas" ? camera.viewport() : undefined;
    const width = origin?.width ?? availableWidth();

    if (nearCenter) {
      const height = (width / surface.clientWidth) * surface.clientHeight;

      origin = {
        x: origin.x + (width - cardWidth) / 2,
        y: origin.y + (height - cardHeight) / 2,
      };
    }

    const next = withItem(board, item, width, origin, point);

    if (!save(next)) return false;

    finish(next.active);

    return true;
  }

  function finish(nodeId) {
    dialog.close();
    selectOne(nodeId);
    paint();

    if (nodeId !== undefined) reveal(true);
    else work.querySelector('[data-act="quick"]').focus();
  }

  function editMedia(original) {
    popup("write-link", "Edit link or media", {
      prepare(form) {
        form.elements.url.value = original.url;
        form.elements.text.value = original.text ?? "";
      },
      submit(form) {
        const url = form.elements.url.value.trim();
        const media = classifyInput(`${url}\n${form.elements.text.value}`);

        if (!url || media.url !== url) return error("Enter an http or https address.");

        const { id, x, y, islandId, hue } = original;
        const nodes = board.nodes.map((node) =>
          node === original ? { ...media, id, x, y, islandId, hue } : node,
        );

        if (save({ ...board, nodes, active: id })) finish(id);
      },
    });
  }

  function edit(original) {
    popup("write-note", "Edit note or question", {
      prepare(form) {
        form.elements.kind.value = original.kind;
        form.elements.text.value = original.text;
        form.querySelector('[type="submit"]').textContent = "Save changes";
      },
      submit(form) {
        const kind = form.elements.kind.value;
        const text = form.elements.text.value;

        if (!text.trim()) return error("Write something first.");

        const nodes = board.nodes.map((n) =>
          n.id === original.id ? { ...n, kind, text } : n,
        );

        if (save({ ...board, nodes, active: original.id })) finish(original.id);
      },
    });
  }

  function closePanel(restore = false) {
    if (!panel) return;

    const { form, lifetime, trigger } = panel;
    panel = undefined;
    lifetime.abort();
    form.remove();

    if (restore) {
      const target = trigger?.isConnected ? trigger : surface;

      target.focus({ preventScroll: true });
    }
  }

  function putAwayPanel() {
    if (panel?.form.elements.text) captureText = panel.form.elements.text.value;

    closePanel();
  }

  // Panels are siblings of the transformed paper. Zoom never shrinks a
  // text field or a touch target, and the drop point stays in world units.
  function openPanel(part, position) {
    putAwayPanel();

    const form = copy(part).firstElementChild;
    const lifetime = new AbortController();
    panel = { form, lifetime, trigger: document.activeElement };
    stage.append(form);
    form.onsubmit = (event) => event.preventDefault();

    if (position) {
      const left = Math.min(position.x, stage.clientWidth - form.offsetWidth - 8);
      const top = Math.min(position.y, stage.clientHeight - form.offsetHeight - 8);

      form.style.left = `${Math.max(8, left)}px`;
      form.style.top = `${Math.max(8, top)}px`;
      form.style.translate = "none";
    }

    return form;
  }

  signal.addEventListener("abort", () => closePanel(), { once: true });

  function compose(point, media = false) {
    if (panel?.form.elements.text) return panel.form.elements.text.focus();

    if (view !== "canvas") {
      view = "canvas";
      paint();
    }

    let position;

    if (point) {
      const origin = camera.viewport();
      const zoom = surface.clientWidth / origin.width;
      position = {
        x: (point.x - origin.x) * zoom,
        y: (point.y - origin.y) * zoom,
      };
    }

    const form = openPanel("composer", position);
    const input = form.elements.text;
    input.value = captureText;
    captureText = "";

    if (media)
      form.querySelector(".dp-hint").textContent =
        "Put a URL on the first line. Add notes below with Shift+Enter.";

    input.onkeydown = (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;

      event.preventDefault();
      form.requestSubmit();
    };
    form.onsubmit = (event) => {
      event.preventDefault();

      if (!input.value.trim()) return input.focus();

      if (place(classifyInput(input.value), point, !point)) closePanel();
    };
    input.focus();
  }

  function referenceButton(item) {
    const row = copy("reference").firstElementChild;

    row.querySelector(".eyebrow").textContent =
      kindText(item) + (item.author ? ` · ${item.author}` : "");
    row.querySelector("[data-title]").textContent = item.title;

    return row;
  }

  function pick() {
    const groups = {
      Saved: ctx.saved,
      Recent: recent,
      Guides: ctx.guides.map((g) => reference("guide", g)),
      Paths: ctx.objectives.map((m) => reference("map", m)),
    };
    const catalogue = {
      guide: new Map(ctx.guides.map((g) => [g.slug, g])),
      map: new Map(ctx.objectives.map((m) => [m.slug, m])),
    };
    const offers = new Map();

    function offer(ref) {
      const kind = ref.kind === "map" ? "path" : "guide";
      // Only the base explanation can borrow details from the catalogue.
      const listed = !ref.variant && !ref.local && !ref.edition && catalogue[ref.kind].get(ref.slug);
      const added = board.nodes.some((node) => sameWork(node, ref));

      return candidate(kind, listed || ref, {
        ref,
        url: null,
        action: added ? "Added" : "Add",
        disabled: added,
      });
    }

    function offered(name) {
      if (!offers.has(name)) offers.set(name, groups[name]?.map(offer) ?? []);

      return offers.get(name);
    }

    const form = openPanel("pick");
    const shelf = form.elements.shelf;

    for (const [name, items] of Object.entries(groups)) {
      if (items.length)
        shelf.add(new Option(`${name} (${items.length})`, name));
    }

    const results = bindSearch({
      input: form.elements.query,
      signal: panel.lifetime.signal,
      source: () => offered(shelf.value),
      onSelect({ ref }) {
        if (place(ref)) closePanel();
      },
      list: form.querySelector(".dp-results"),
      inline: true,
      browse: true,
      empty: "No matches here. Try another shelf or search.",
    });
    shelf.onchange = results.refresh;
    form.elements.query.focus();
  }

  function linked(a, b) {
    return board.links.some(
      ({ from, to }) => (a === from && b === to) || (a === to && b === from),
    );
  }

  function cycle(from, to) {
    if (!readingOrder(before, from).has(to)) return false;

    error("That would create a loop. Reverse the order or choose Related.");

    return true;
  }

  function linkItems(from, to, kind = "order") {
    const key = account ? "desk:account:link" : `desk:${id}:link`;

    if (from === to)
      return passNotice("Choose a different card.", "warning", { key });

    resolveNotice(key);

    if (linked(from, to)) return passNotice("Already connected.");
    if (kind === "order" && cycle(from, to)) return;

    const next = dialog.open ? active : to;
    const links = [...board.links, { from, to, kind }];

    if (save({ ...board, links, active: next })) finish(next);
  }

  function connect() {
    const options = board.nodes.filter(
      (n) => n.id !== active && !linked(n.id, active),
    );

    popup("connect", "Connect cards", {
      prepare(form) {
        form.querySelector(".dp-excerpt").textContent = label(index.get(active));

        for (const node of options) {
          form.elements.other.add(
            new Option(
              `${names[node.kind]} · ${label(node).slice(0, 100)}`,
              node.id,
            ),
          );
        }
      },
      submit(form) {
        const id = Number(form.elements.other.value);
        const side = form.elements.side.value;

        if (side === "after") linkItems(id, active);
        else linkItems(active, id, side === "related" ? "related" : "order");
      },
    });
  }

  function disconnect(link) {
    const links = board.links.filter((edge) => edge !== link);

    if (changeBoard({ ...board, links, active })) {
      closePanel();
      reveal(true);
    }
  }

  function editConnection(edgeId) {
    const link = board.links[edgeId];
    const other = link.from === active ? link.to : link.from;

    popup("edit-connection", "Edit connection", {
      prepare(form) {
        form.querySelector(".dp-excerpt").textContent =
          `${label(index.get(active))} · ${label(index.get(other))}`;
        form.elements.side.value = link.kind === "related"
          ? "related"
          : link.from === active ? "before" : "after";
        form.elements.label.value = link.label ?? "";
      },
      submit(form) {
        const side = form.elements.side.value;
        const from = side === "after" ? other : active;
        const to = side === "after" ? active : other;
        const kind = side === "related" ? "related" : "order";

        if (kind === "order" && (link.kind === "related" || from !== link.from)) {
          const parents = new Map(before);
          if (link.kind !== "related")
            parents.set(link.to, parents.get(link.to).filter((id) => id !== link.from));

          if (readingOrder(parents, from).has(to))
            return error("That would create a loop. Choose Related or keep the original order.");
        }

        const links = board.links.slice();
        links[edgeId] = { from, to, kind, label: form.elements.label.value.trim() };

        if (!save({ ...board, links, active })) return;

        dialog.close();
        paint();
        detail.querySelector(`[data-edit-wire="${edgeId}"]`)?.focus();
      },
    });
  }

  function editWire(button) {
    const edgeId = button.dataset.wire;
    const link = board.links[edgeId];
    const rect = button.getBoundingClientRect();
    const bounds = stage.getBoundingClientRect();
    const form = openPanel("wire", {
      x: rect.left - bounds.left,
      y: rect.bottom - bounds.top + 6,
    });

    form.elements.label.value = link.label ?? "";
    form.elements.kind.value = link.kind ?? "order";
    form.querySelector('[data-act="disconnect"]').onclick = () => disconnect(link);
    form.onsubmit = (event) => {
      event.preventDefault();
      const kind = form.elements.kind.value;
      const label = form.elements.label.value.trim();

      if (kind === "order" && link.kind === "related" && cycle(link.from, link.to))
        return;

      const links = board.links.map((edge) =>
        edge === link ? { ...edge, kind, label } : edge,
      );

      if (changeBoard({ ...board, links })) {
        closePanel();
        surface.querySelector(`[data-wire="${edgeId}"]`)?.focus();
      }
    };
    form.elements.label.focus();
  }

  function dropVacatedIslands(next, ids) {
    const vacated = new Set();

    for (const id of ids) {
      const { islandId } = index.get(id);

      if (islandId) vacated.add(islandId);
    }

    if (!vacated.size) return next;

    for (const node of next.nodes) vacated.delete(node.islandId);

    if (!vacated.size) return next;

    const islands = next.islands.filter(({ id }) => !vacated.has(id));

    return { ...next, islands };
  }

  function remove(ids) {
    const cards = board.nodes.filter((n) => ids.has(n.id));
    const multiple = cards.length > 1;
    const first = cards[0];
    const what = multiple ? cardCount(cards.length) : kindName(first);

    popup("remove-item", `Remove ${what}?`, {
      prepare(form) {
        form.querySelector(".dp-excerpt").textContent = cards.map(label).join("\n");
        form.querySelector("[data-description]").textContent =
          `This also removes ${multiple ? "their" : "its"} connections. ` +
          "Your library and drafts won’t change. This can’t be undone.";
      },
      submit() {
        const nodes = board.nodes.filter((n) => !ids.has(n.id));
        const links = board.links.filter(
          ({ from, to }) => !ids.has(from) && !ids.has(to),
        );
        const next = nodes.at(-1)?.id;

        const result = dropVacatedIslands({ ...board, nodes, links, active: next }, ids);

        if (save(result)) finish(next);
      },
    });
  }

  function empty() {
    const saved = ctx.saved.length > 0,
      visited = recent.length > 0;
    startPicks = (saved ? ctx.saved : visited ? recent : starters(ctx)).slice(
      0,
      3,
    );
    const start = copy("start");
    start.querySelector("h3").textContent = saved
      ? "From your library"
      : visited
        ? "Recently opened"
        : "From Explore";

    const picks = start.querySelector(".dp-picks");
    for (const [i, item] of startPicks.entries()) {
      const row = referenceButton(item);
      row.dataset.start = i;
      row.title = "Add to map";
      picks.append(row);
    }

    detail.replaceChildren(start);
  }

  function islandPlate(island, members, rect) {
    const part = copy(island.folded ? "folio" : "island").firstElementChild;
    const drag = island.folded ? part : part.querySelector("header");
    part.dataset.island = island.id;
    part.style.setProperty("--bp-hue", island.hue);
    part.style.left = `${rect.x}px`;
    part.style.top = `${rect.y}px`;
    part.style.width = `${rect.w}px`;
    part.style.height = `${rect.h}px`;
    part.querySelector("[data-card-count]").textContent = cardCount(members.length);
    drag.dataset.islandDrag = island.id;
    drag.setAttribute("aria-label", `${island.title} · Drag or use arrow keys to move`);

    if (island.folded) {
      part.querySelector("h3").textContent = island.title;
      const landmarks = part.querySelector(".dp-landmarks");

      for (const member of members.slice(0, 2)) {
        const slip = document.createElement("span");
        slip.textContent = label(member);
        landmarks.append(slip);
      }
    } else {
      const input = part.querySelector("input");
      input.defaultValue = island.title;
      washes(part.querySelector(".dp-washes"), island.hue);
    }

    return part;
  }

  function drawBoard() {
    const lamp = view === "focus" ? lantern(trail, before, after) : null;
    const canvas = copy("canvas").firstElementChild;
    const wires = canvas.querySelector(".dp-lines");
    const tile = template("tile").firstElementChild;
    const hidden = new Map();
    const proxies = [];

    if (!lamp && board.islands.length) {
      const groups = new Map(board.islands.map(({ id }) => [id, []]));

      for (const node of board.nodes) groups.get(node.islandId)?.push(node);

      for (const island of board.islands) {
        const members = groups.get(island.id);
        const rect = islandBounds(island, members);
        const part = islandPlate(island, members, rect);

        canvas.insertBefore(part, wires);

        if (!island.folded) continue;

        const proxy = { id: island.id, ...rect };
        proxies.push(proxy);

        for (const member of members) {
          hidden.set(member.id, proxy);
          selectedIds.delete(member.id);
        }
      }
    }

    const visible = lamp
      ? board.nodes.filter((n) => lamp.light.has(n.id))
      : hidden.size
        ? board.nodes.filter((n) => !hidden.has(n.id))
        : board.nodes;

    for (const n of visible) {
      const level = lamp?.light.get(n.id);
      const card = tile.cloneNode(true);
      const badge = card.querySelector(".dp-node-kind");
      const author = card.querySelector(".dp-node-author");
      card.style.left = `${n.x}px`;
      card.style.top = `${n.y}px`;
      card.dataset.node = n.id;
      card.setAttribute("aria-pressed", lamp ? n.id === active : selectedIds.has(n.id));
      card.querySelector(".dp-node-title").textContent = label(n);

      if (n.islandId) card.dataset.islandId = n.islandId;
      if (n.hue != null) {
        card.classList.add("dp-washed");
        card.style.setProperty("--bp-hue", n.hue);
      }

      if (lamp) {
        card.dataset.light = level;
        badge.firstElementChild.remove();
      } else badge.classList.add("dp-handle");

      if (level === "branch") {
        badge.append(
          copy("branch-icon"),
          n.kind === "draft"
            ? names.draft
            : guideCount(n.id, index, after) + (n.variant ? " · Alt." : ""),
        );
      } else showKind(badge, n, " · Alt.");

      const caption = isMedia(n) ? mediaNote(n) : n.author;

      if (caption) author.textContent = caption;
      else author.remove();

      if (n.kind === "video" && n.thumb) badge.after(thumbnail(n));

      covers.decorate(card, n);
      canvas.append(card);

      if (!lamp) {
        const port = copy("port").firstElementChild;
        port.dataset.port = n.id;

        if (n.islandId) port.dataset.islandId = n.islandId;

        port.setAttribute(
          "aria-label",
          `Connect from ${label(n).slice(0, 80)}`,
        );
        port.style.left = `${n.x + cardWidth}px`;
        port.style.top = `${n.y + cardHeight / 2}px`;
        canvas.append(port);
      }

      if (isMedia(n) && n.url) {
        // Keep the external anchor beside, never nested inside, the tile button.
        const link = mediaLink(n);
        link.dataset.media = n.id;
        link.style.left = `${n.x + 12}px`;
        link.style.top = `${n.y + cardHeight - 35}px`;
        canvas.append(link);
      }
    }

    const obstacles = proxies.length ? visible.concat(proxies) : visible;
    const walked = document.createDocumentFragment();

    for (const [i, link] of board.links.entries()) {
      const { from, to, kind, label: text } = link;

      if (lamp && kind === "related") continue;

      const level = lamp
        ? lamp.wire(from, to)
        : selectedIds.has(from) || selectedIds.has(to)
          ? "near"
          : "quiet";
      const a = hidden.get(from) ?? index.get(from);
      const b = hidden.get(to) ?? index.get(to);

      if (!level || a === b) continue;

      const { d, mid } = strokeWithMid(a, b, obstacles);
      const line = document.createElementNS(wires.namespaceURI, "path");
      line.dataset.from = a.id;
      line.dataset.to = b.id;
      line.dataset.light = level;
      line.setAttribute("d", d);

      if (kind === "related") line.classList.add("dp-related");
      else
        line.setAttribute(
          "marker-end",
          level === "trail" ? "url(#dp-walk)" : "url(#dp-arrow)",
        );

      (level === "trail" ? walked : wires).append(line);

      if (lamp && !text) continue;

      const pill = document.createElement(lamp ? "span" : "button");
      pill.className = "dp-wire-pill";
      pill.dataset.from = a.id;
      pill.dataset.to = b.id;
      pill.dataset.light = level;
      pill.style.left = `${mid[0]}px`;
      pill.style.top = `${mid[1]}px`;
      pill.textContent = text || (kind === "related" ? "···" : "→");
      pill.toggleAttribute("data-labelled", Boolean(text));

      if (!lamp) {
        pill.type = "button";
        pill.dataset.wire = i;
        const endpoints = `${label(index.get(from)).slice(0, 50)} ${kind === "related" ? "·" : "→"} ${label(index.get(to)).slice(0, 50)}`;
        pill.title = `Edit connection: ${text ? `${text} · ` : ""}${endpoints}`;
        pill.setAttribute("aria-label", pill.title);
      }

      canvas.append(pill);
    }

    // Routes can share a channel. Keep the walked edge on top.
    wires.append(walked);
    surface.replaceChildren(canvas);
    camera.mount(canvas, obstacles, !lamp);
  }

  function drawList() {
    const content = copy("list");
    const list = content.querySelector("ol");
    const record = template("list-row");

    for (const id of readingOrder(before)) {
      const n = index.get(id);
      const row = record.cloneNode(true);
      const button = row.querySelector("button");
      button.dataset.node = id;
      button.setAttribute("aria-pressed", id === active);
      const badge = row.querySelector(".eyebrow");
      showKind(badge, n);
      row.querySelector("[data-title]").textContent = label(n);

      if (n.author) badge.append(` · ${n.author}`);

      if (isMedia(n)) {
        const text = mediaNote(n);

        if (n.kind === "video" && n.thumb) button.prepend(thumbnail(n));
        if (text) {
          const snippet = document.createElement("small");
          snippet.textContent = text;
          button.lastElementChild.append(snippet);
        }

        if (n.url) button.after(mediaLink(n));
      }

      list.append(row);
    }

    surface.replaceChildren(content);
  }

  function selectionBar() {
    bar.hidden = view !== "canvas" || !selectedIds.size;

    if (bar.hidden) return;

    bar.querySelector("[data-selection-count]").textContent = cardCount(selectedIds.size);
    const first = selectedIds.values().next().value;
    let wash = index.get(first).hue ?? null;

    for (const nodeId of selectedIds) {
      if ((index.get(nodeId).hue ?? null) === wash) continue;

      wash = undefined;
      break;
    }

    washes(bar.querySelector(".dp-washes"), wash, true);
  }

  function paint() {
    camera.cancel();

    if (panel?.form.matches(".dp-wire-popover")) closePanel();
    if (!board.nodes.length) {
      trail = [];

      if (view === "focus") view = "canvas";
    } else if (trail.at(-1) !== active) trail = [active];

    remember(id, trail, view);
    work.querySelector(".dp-tools .dp-actions").hidden = view === "focus";
    work.querySelector('[data-act="focus"]').disabled = !board.nodes.length;
    work.querySelector('[data-zoom="fit"]').disabled =
      !board.nodes.length && !board.islands.length;
    for (const button of work.querySelectorAll(".dp-switch button"))
      button.setAttribute("aria-pressed", button.dataset.act === view);

    work.querySelector(".dp-camera").hidden = view === "list";
    surface.classList.toggle("dp-plane", view !== "list");
    surface.classList.toggle("grid-paper", view !== "list");
    surface.classList.toggle(
      "dp-unwritten",
      view === "canvas" && !board.nodes.length && !board.islands.length,
    );

    if (view === "list") drawList();
    else drawBoard();

    covers.refresh();
    selectionBar();
    inspector(boardSnapshot(id, board, selectedIds, index.get(active), index));
  }

  function inspector({ activeNode: n, activeIsland, neighbors, board }) {
    if (!n) return empty();

    const kind = kindName(n);
    const reading = view === "focus";
    const content = copy("detail");
    content.querySelector(".dp-return span").textContent =
      view === "list" ? "Back to list" : "Back to map";
    showKind(content.querySelector(".dp-kind"), n);

    const remove = content.querySelector('[data-act="remove"]');
    if (reading) remove.remove();
    else {
      remove.title = `Remove ${kind} from map`;
      remove.setAttribute("aria-label", remove.title);
    }

    const name = content.querySelector(".dp-name");
    const credit = content.querySelector(".dp-credit");
    const open = content.querySelector("[data-open]");
    const excerpt = content.querySelector(".dp-excerpt");
    const unreadable = content.querySelector("[data-unreadable-draft]");
    const actions = content.querySelector(".dp-actions");
    unreadable.hidden = n.kind !== "draft" || Boolean(titles.get(n[draftField]));
    content.querySelector('[data-act="relink"]').hidden = reading || unreadable.hidden;
    content.querySelector('[data-act="unlink"]').hidden =
      reading || n.kind !== "draft" || !n[draftField];

    if (activeIsland?.folded && view === "canvas") {
      const island = content.querySelector('[data-act="fold"]');
      island.hidden = false;
      island.dataset.island = activeIsland.id;
      island.textContent = `Open ${activeIsland.title} +`;
    }

    if (n.kind === "guide" || n.kind === "map" || n.kind === "draft") {
      name.textContent = label(n);
      showCredit(credit, n.author);
      actions.remove();

      excerpt.remove();

      if (!unreadable.hidden) open.remove();
      else {
        open.href = address(n);
        open.firstElementChild.textContent = `Open ${kind}`;
      }

      if (n.kind === "guide" && n.summary) {
        const summary = content.querySelector(".dp-guide-summary");
        summary.textContent = n.summary;
        summary.hidden = false;
      }
    } else if (isMedia(n)) {
      const text = mediaNote(n);
      name.textContent = label(n);
      credit.remove();
      if (reading) actions.remove();
      else actions.querySelector('[data-act="draft"]').remove();

      if (n.url) open.replaceWith(mediaLink(n));
      else open.remove();

      if (n.kind === "video" && n.thumb) name.after(thumbnail(n));
      if (text) excerpt.textContent = text;
      else excerpt.remove();
    } else {
      name.remove();
      credit.remove();
      if (n.requestId) {
        open.href = href("requests", "", { request: n.requestId });
        open.firstElementChild.textContent = "Open request";
      } else open.remove();

      if (account) actions.querySelector('[data-act="draft"] span').textContent = "Make a device draft";
      excerpt.textContent = n.text;
      if (reading) actions.remove();
    }

    const journey = content.querySelector(".dp-trail");
    if (reading && trail.length > 1) {
      const steps = journey.querySelector("ol");

      for (const id of trail) {
        const current = id === n.id;
        const step = copy(current ? "current-step" : "step");
        const text = step.querySelector(current ? "span" : "button");
        text.textContent = label(index.get(id));
        if (!current) text.dataset.jump = id;
        steps.append(step);
      }
    } else journey.remove();

    const connections = content.querySelector("[data-connections]");
    const hint = connections.querySelector(".dp-hint");

    const related = reading
      ? neighbors.filter(({ link }) => link.kind !== "related")
      : neighbors;

    if (reading || related.length >= board.nodes.length - 1)
      connections.querySelector('[data-act="connect"]').remove();

    if (related.length) {
      const relation = template("relation");

      for (const { edgeId, node: target, outgoing, link } of related) {
        const title = label(target);
        const row = relation.cloneNode(true);
        const jump = row.querySelector("[data-jump]");
        jump.dataset.jump = target.id;
        const direction =
          link.kind === "related" ? "Related" : outgoing ? "After this" : "Before this";
        jump.firstElementChild.textContent = [
          direction, link.label, kindText(target), target.author,
        ].filter(Boolean).join(" · ");
        jump.lastElementChild.textContent = title;
        const cut = row.querySelector("[data-cut]");
        const edit = row.querySelector("[data-edit-wire]");

        if (reading) {
          cut.remove();
          edit.remove();
        } else {
          edit.dataset.editWire = edgeId;
          edit.setAttribute("aria-label", `Edit connection to ${title.slice(0, 50)}`);
          cut.dataset.cut = edgeId;
          cut.setAttribute("aria-label", `Disconnect ${title.slice(0, 50)}`);
        }

        connections.append(row);
      }

      hint.remove();
    } else {
      hint.textContent = reading
        ? "No connections yet. Switch to Map to add one."
        : board.nodes.length < 2
          ? "Add another card to connect the two."
          : "Connect cards to set a reading order.";
    }

    if (view !== "canvas") content.querySelector("[data-nudges]").remove();
    else if (activeIsland?.folded) content.querySelector(".dp-nudge").remove();

    covers.inspect(content, n);

    detail.replaceChildren(content);
    detail.scrollTop = 0;
  }

  function reveal(focus) {
    if (active === undefined) return;

    let node = surface.querySelector(`[data-node="${active}"]`);
    let target = active;

    if (!node) {
      target = index.get(active).islandId;
      node = surface.querySelector(`[data-island="${CSS.escape(target)}"]`);
    }

    if (view !== "list") camera.reveal(target);
    if (focus) node.focus({ preventScroll: true });

    node.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function moveTo(n, x, y, control) {
    if (x === n.x && y === n.y) return;

    if (control === "drag") {
      const others = board.nodes.filter((node) => node !== n);
      const islands = board.islands.filter((island) => island.id !== n.islandId);
      ({ x, y } = freeRegion(others, islands, cardWidth, cardHeight, { x, y }));
    }

    const nodes = board.nodes.map((item) =>
      item.id === n.id ? { ...item, x, y } : item,
    );

    if (!save({ ...board, nodes, active: n.id })) return;

    selectOne(n.id);
    paint();

    if (control === "drag") return;

    if (control)
      detail
        .querySelector(`[data-move="${control}"]`)
        .focus({ preventScroll: true });

    reveal(!control);
  }

  function nudge(n, dir, control, step = 8) {
    const dx = { left: -1, right: 1 };
    const dy = { up: -1, down: 1 };

    moveTo(
      n,
      n.x + step * (dx[dir] || 0),
      n.y + step * (dy[dir] || 0),
      control,
    );
  }

  function focusNeighbor(origin, key) {
    const horizontal = key === "ArrowLeft" || key === "ArrowRight";
    const sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
    let nearest;
    let distance = Infinity;

    // Placement steers keyboard focus, never the path. Enter or Space takes a step.
    for (const tile of surface.querySelectorAll(".dp-node")) {
      const node = index.get(Number(tile.dataset.node));
      const dx = node.x - origin.x;
      const dy = node.y - origin.y;
      const forward = sign * (horizontal ? dx : dy);
      const across = Math.abs(horizontal ? dy : dx);

      if (forward <= 0 || forward + 2 * across >= distance) continue;

      nearest = tile;
      distance = forward + 2 * across;
    }

    nearest?.focus();
  }

  function islandElement(islandId) {
    return surface.querySelector(`[data-island="${CSS.escape(islandId)}"]`);
  }

  function recolor(islandId, value) {
    const hue = value === "" ? null : Number(value);
    let next;

    if (islandId) next = tintIsland(board, islandId, hue);
    else {
      const nodes = board.nodes.map((n) =>
        selectedIds.has(n.id) ? { ...n, hue } : n,
      );
      next = { ...board, nodes };
    }

    if (!changeBoard(next)) return;

    const host = islandId ? islandElement(islandId) : bar;
    host.querySelector(`[data-hue="${value}"]`).focus({ preventScroll: true });
  }

  function group() {
    const result = createIsland(board, selectedIds, {
      hue: index.get(active)?.hue,
    });
    const next = dropVacatedIslands(result.board, selectedIds);

    if (!changeBoard(next)) return;

    camera.reveal(result.island);
    const input = islandElement(result.island.id).querySelector("input");
    input.focus({ preventScroll: true });
    input.select();
  }

  function fold(islandId) {
    if (!changeBoard(toggleIslandFold(board, islandId))) return;

    const part = islandElement(islandId);
    camera.reveal(board.islands.find((island) => island.id === islandId));
    part.querySelector('[data-act="fold"]').focus({ preventScroll: true });
  }

  function typing(event) {
    const fields = "input, textarea, select, dialog, [contenteditable]";

    return (
      event.defaultPrevented ||
      document.activeElement?.closest(fields) ||
      event.target.closest?.(fields) ||
      document.querySelector("dialog:modal")
    );
  }

  on(document, "paste", (event) => {
    if (view !== "canvas" || typing(event)) return;

    const text = event.clipboardData?.getData("text/plain");

    if (!text?.trim()) return;

    event.preventDefault();
    place(classifyInput(text), undefined, true);
  });

  on(document, "keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || dialog.open) return;

    if (event.key === "Escape" && panel) {
      event.preventDefault();
      closePanel(true);

      return;
    }

    if (event.altKey || event.ctrlKey || event.metaKey || typing(event)) return;

    if (event.key.toLowerCase() === "n") {
      event.preventDefault();
      compose();
    }
  });

  on(surface, "change", (event) => {
    const input = event.target;

    if (!input.matches(".dp-island input")) return;

    const drag = input.closest("[data-island-drag]");
    const title = input.value.trim() || input.defaultValue;
    input.value = title;

    if (title === input.defaultValue) return;
    if (!save(renameIsland(board, drag.dataset.islandDrag, title))) return;

    input.defaultValue = title;
    drag.setAttribute("aria-label", `${title} · Drag or use arrow keys to move`);
  });

  function highlightWires(event) {
    const el = event.target.closest(".dp-node, .dp-folio");

    if (!el || el.contains(event.relatedTarget)) return;

    const endpoint = CSS.escape(el.dataset.node ?? el.dataset.island);
    const pills = surface.querySelectorAll(
      `.dp-wire-pill:is([data-from="${endpoint}"], [data-to="${endpoint}"])`,
    );

    for (const pill of pills)
      pill.toggleAttribute("data-hover", event.type === "pointerover");
  }

  on(surface, "pointerover", highlightWires);
  on(surface, "pointerout", highlightWires);

  on(work, "keydown", (event) => {
    const { key, target } = event;

    if (event.isComposing) return;

    if (target.matches(".dp-island input")) {
      if (key !== "Enter" && key !== "Escape") return;

      event.preventDefault();

      if (key === "Escape") target.value = target.defaultValue;

      target.blur();

      return;
    }

    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)
    )
      return;

    const step = event.shiftKey ? 1 : 8;
    const islandId = target.dataset.islandDrag;

    if (islandId) {
      event.preventDefault();
      const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
      const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;

      if (changeBoard(moveIsland(board, islandId, dx, dy)))
        surface
          .querySelector(`[data-island-drag="${CSS.escape(islandId)}"]`)
          .focus({ preventScroll: true });

      return;
    }

    const card = target.closest(".dp-node, .dp-linking [data-port]");

    if (!card) return;

    event.preventDefault();
    const node = index.get(Number(card.dataset.node ?? card.dataset.port));

    if (view === "focus" || card.closest(".dp-linking")) focusNeighbor(node, key);
    else nudge(node, key.slice(5).toLowerCase(), undefined, step);
  });

  on(work, "click", (event) => {
    const button = event.target.closest("button");

    if (!button) return;

    const { start, node, jump, cut, move, act, hue, wire } = button.dataset;
    const islandId = button.closest("[data-island]")?.dataset.island;

    if (start !== undefined) return place(startPicks[start]);
    if (hue !== undefined) return recolor(islandId, hue);
    if (wire !== undefined) return editWire(button);
    if (button.hasAttribute("data-edit-wire")) return editConnection(Number(button.dataset.editWire));
    if (cut !== undefined) return disconnect(board.links[cut]);
    if (move) return nudge(index.get(active), move, move);

    if (node || jump) {
      const target = Number(node || jump);
      const back = trail.indexOf(target);

      if (back >= 0) trail.length = back + 1;
      else if (after.get(active).has(target)) trail.push(target);
      else trail = [target];

      selectOne(target);
      paint();

      if (jump || view === "focus") reveal(true);
      else if (view === "canvas")
        surface
          .querySelector(`[data-node="${active}"]`)
          .focus({ preventScroll: true });
      else {
        detail.focus({ preventScroll: true });

        if (!asideWidth()) detail.scrollIntoView({ block: "start" });
      }

      return;
    }

    switch (act) {
      case "canvas":
      case "focus":
      case "list":
        putAwayPanel();
        view = act;
        selectOne(active);
        paint();
        return reveal(view === "focus" && !event.detail);
      case "back":
        return reveal(true);
      case "quick":
      case "media":
        return compose(undefined, act === "media");
      case "cancel-panel":
        return closePanel(true);
      case "edit": {
        const node = index.get(active);

        return isMedia(node) ? editMedia(node) : edit(node);
      }
      case "pick-draft":
        return pickDraft();
      case "relink":
        return pickDraft(index.get(active));
      case "unlink": {
        const nodes = board.nodes.map((node) => {
          if (node.id !== active) return node;

          const { id, x, y, hue, islandId } = node;

          return { kind: "draft", id, x, y, hue, islandId };
        });

        return changeBoard({ ...board, nodes, active });
      }
      case "draft": {
        const { text, requestId } = index.get(active);
        const source = { kind: "note", text, requestId, nodeId: active };

        if (!account) return openDraft(error, { ...source, mapId: id });
        if (edits.dirty())
          return error("Save your map changes before opening a draft.");

        return popup("device-draft", "Make a device draft?", {
          submit() {
            openDraft(error, source);
          },
        });
      }
      case "pick":
        return pick();
      case "connect":
        return connect();
      case "remove":
        return remove(new Set([active]));
      case "remove-selected":
        return remove(selectedIds);
      case "group":
        return group();
      case "fold":
        return fold(islandId);
      case "ungroup":
        return changeBoard(dissolveIsland(board, islandId));
      case "export":
        return downloadMap({ ...entry, board });
    }
  });

  paint();
  reveal(false);
}
