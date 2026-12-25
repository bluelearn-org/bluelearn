import { href } from "../../shared.js";
import { setNotice } from "../primitives/notice.js";
import { words } from "./topic-fuzzy.js";
import { newMap, readMaps, withItem, writeMaps } from "./desk-maps.js";

function suggestMap(maps, draft) {
  if (!maps.length) return;

  const origin = maps.find((map) => map.id === draft.source?.mapId);

  if (origin)
    return {
      map: origin,
      reason: "You started this draft from a note on this map.",
    };

  const title = words(draft.title);
  const other = words(
    [
      draft.summary,
      draft.body.slice(0, 900),
      draft.source?.title,
      draft.source?.text,
    ].join(" "),
  );

  if (!title.size && !other.size) return;

  let best;

  function consider(map, text, name) {
    let score = 0;
    let match;

    for (const word of words(text)) {
      if (title.has(word)) {
        score += 3;
        match = word;
      } else if (word.length >= 4 && other.has(word)) {
        score++;
        match ??= word;
      }
    }

    if (!score) return;

    if (name) score++;

    if (best && score <= best.score) return;

    const where = name ? "The map name" : "A card on this map";
    best = { map, score, reason: `${where} mentions “${match}”, too.` };
  }

  for (const map of maps) {
    consider(map, map.name, true);

    for (const node of map.board.nodes) {
      const text = node.text ?? node.title;

      if (text) consider(map, text, false);
    }
  }

  return best;
}

export function draftMap(root, draft, save, signal) {
  const panel = root.querySelector("[data-draft-map]");
  const form = panel.querySelector("form");
  const { map: choice, mapName } = form.elements;
  const add = form.querySelector("button");
  const open = form.querySelector("a");
  const suggestion = panel.querySelector("[data-suggestion]");
  const use = suggestion.querySelector("button");
  const status = panel.querySelector(".notice");
  const error = (text) => setNotice(status, text, "error");
  const stored = readMaps();
  const hasDraft = (map) =>
    map.board.nodes.some(
      (node) => node.kind === "draft" && node.draftId === draft.id,
    );
  const selected = () => stored.maps.find((map) => map.id === choice.value);
  const option = (map) =>
    choice.add(new Option(map.name, map.id), choice.lastElementChild);
  let proposal;

  for (const map of stored.maps) option(map);

  choice.disabled = Boolean(stored.message);

  function showChoice() {
    const map = selected();
    const placed = Boolean(map && hasDraft(map));
    const creating = choice.value === "new";

    suggestion.hidden = !proposal || Boolean(choice.value);
    mapName.parentElement.hidden = !creating;
    mapName.disabled = !creating;
    add.disabled = !choice.value || placed;
    add.hidden = placed;
    open.hidden = !placed;

    if (stored.message) return error(stored.message);

    if (placed) {
      open.href = href("maps", map.id);
      setNotice(status, "This draft is on the map.", "info");
    } else {
      open.removeAttribute("href");
      setNotice(
        status,
        creating
          ? "The new map starts with this draft and stays in this browser."
          : map
            ? ""
            : "Private maps stay in this browser.",
        "info",
      );
    }
  }

  function refresh(placed = stored.maps.find(hasDraft)) {
    choice.options[0].textContent = placed
      ? "Don’t add to another map"
      : "No map";
    choice.value = placed?.id ?? "";
    proposal = !placed && suggestMap(stored.maps, draft);

    if (proposal) {
      suggestion.querySelector("span").textContent = proposal.reason;
      use.textContent = proposal.map.name;
      use.setAttribute("aria-label", `Use ${proposal.map.name}`);
    }

    showChoice();
  }

  choice.addEventListener("change", showChoice, { signal });
  use.addEventListener(
    "click",
    () => {
      choice.value = proposal.map.id;
      showChoice();
      choice.focus();
    },
    { signal },
  );

  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();

      if (add.disabled) return;

      const destination = selected();
      const name = mapName.value.trim();

      if (!destination && !name) {
        error("Give this map a name.");
        mapName.focus();
        return;
      }

      // A conflicting review can fork, even if its new map card can’t be saved.
      const originalId = draft.id;
      const saved = save();

      if (draft.id !== originalId) refresh();

      if (!saved) {
        error("The draft couldn’t be saved. Nothing was added to your maps.");
        return;
      }

      if (destination && hasDraft(destination)) return refresh(destination);

      const map = destination ?? newMap(name);
      const card = { kind: "draft", draftId: draft.id };
      const board = withItem(map.board, card, root.clientWidth);
      const next = { ...map, board };
      const message = writeMaps(
        stored,
        destination
          ? stored.maps.map((item) => (item === destination ? next : item))
          : [...stored.maps, next],
      );

      if (message) {
        error(message);
        return;
      }

      if (!destination) option(next);

      mapName.value = "";
      refresh(next);
      setNotice(status, `Added to “${next.name}”.`, "success");
      open.focus();
    },
    { signal },
  );

  refresh();

  return refresh;
}
