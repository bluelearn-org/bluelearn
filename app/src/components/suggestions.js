import { esc, forward } from "../../shared.js";
import { portrait } from "../../previews.js";

const reasons = {
  spelling: "Similar spelling",
  meaning: "Related meaning",
};
const allResultsKey = Symbol("all results");
const gap = 6;
const edge = 8;
const minHeight = 160;
let sessions = 0;

/**
 * Lists ranked hits for one search input and owns their keyboard, pointer and
 * dismissal. The feature decides what a selection does. Aborting `signal`
 * removes the listeners and restores the input and the list.
 */
export function suggestionList({
  input,
  signal,
  anchor = input,
  list,
  inline = false,
  browse = false,
  onSelect,
  allResults,
  empty = "No matches.",
  highlight,
}) {
  const id = `search-options-${++sessions}`;
  const generated = !list;
  const borrowed = [
    "role",
    "aria-autocomplete",
    "aria-controls",
    "aria-expanded",
    "aria-haspopup",
    "aria-activedescendant",
    "autocomplete",
  ];
  const original = borrowed.map((name) => input.getAttribute(name));
  let hits = [];
  let q = "";
  let rows = [];
  let grid = false;
  let active;
  let shown = false;
  let dismissed = false;
  let tracking;
  let frame = 0;

  list ??= document.createElement("div");

  const style = list.getAttribute("style");

  // A label would activate its input when a row is clicked.
  if (generated) (anchor.closest("label") ?? anchor).after(list);

  if (!inline) {
    list.popover = "manual";
    list.hidden = false;
    list.classList.add("search-popover");
  }

  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", id);
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("autocomplete", "off");
  input.addEventListener("keydown", onKeydown, { signal });
  input.addEventListener("input", onInput, { signal });
  input.addEventListener("focus", sync, { signal });
  input.addEventListener("blur", sync, { signal });
  input.addEventListener("click", reopen, { signal });
  list.addEventListener("mousedown", keepFocus, { signal });
  list.addEventListener("click", onClick, { signal });
  signal.addEventListener("abort", release, { once: true });

  return { render, close: dismiss, list };

  function render(nextHits, nextQ) {
    const kept = active && { key: rows[active.row].key, cell: active.cell };

    setActive();

    hits = nextHits;
    q = nextQ.trim();
    grid = hits.some(opensSeparately);
    list.innerHTML = markup();
    rows = [...list.lastElementChild.children].map((row, index) => ({
      key: hits[index]?.key ?? allResultsKey,
      hit: hits[index],
      cells: [...row.children],
    }));

    if (grid) input.setAttribute("aria-haspopup", "grid");
    else input.removeAttribute("aria-haspopup");

    sync();

    const row = kept ? rows.findIndex((entry) => entry.key === kept.key) : -1;

    if (row < 0 || !pointing()) return;

    setActive(row, Math.min(kept.cell, rows[row].cells.length - 1));
  }

  function dismiss() {
    dismissed = true;
    sync();
  }

  function reopen() {
    dismissed = false;
    sync();
  }

  function sync() {
    const focused = document.activeElement === input;

    shown = !dismissed && hasContent() && (inline || focused);
    input.setAttribute("aria-expanded", String(shown));

    if (!pointing()) setActive();

    if (inline) list.hidden = !shown;
    else if (shown) open();
    else hide();
  }

  function hasContent() {
    const asked = q !== "" || browse;

    return asked && (rows.length > 0 || emptyMessage() !== "");
  }

  function pointing() {
    return shown && document.activeElement === input;
  }

  function setActive(row, cell = 0) {
    const previous = activeCell();

    if (previous) {
      previous.removeAttribute("data-active");
      selectionOf(previous).removeAttribute("aria-selected");
    }

    active = row === undefined ? undefined : { row, cell };

    const next = activeCell();

    if (!next) {
      input.removeAttribute("aria-activedescendant");
      return;
    }

    next.setAttribute("data-active", "");
    selectionOf(next).setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", next.id);
    next.parentElement.scrollIntoView({ block: "nearest" });
  }

  function activeCell() {
    return active && rows[active.row].cells[active.cell];
  }

  function selectionOf(cell) {
    return grid ? cell.parentElement : cell;
  }

  function onInput() {
    setActive();
    reopen();
  }

  function onKeydown(event) {
    if (event.isComposing || modified(event)) return;

    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        return moveRow(event);
      case "ArrowLeft":
      case "ArrowRight":
        return moveCell(event);
      case "Enter":
        return choose(event);
      case "Escape":
        return onEscape(event);
    }
  }

  function moveRow(event) {
    if (!shown) {
      reopen();

      if (shown) event.preventDefault();

      return;
    }

    if (!rows.length) return;

    event.preventDefault();

    // The input itself is the stop between the last row and the first.
    const stops = rows.length + 1;
    const step = event.key === "ArrowDown" ? 1 : -1;
    const from = active ? active.row : rows.length;
    const to = (from + step + stops) % stops;

    setActive(to === rows.length ? undefined : to);
  }

  function moveCell(event) {
    if (!active) return;

    const cell = active.cell + (event.key === "ArrowRight" ? 1 : -1);

    if (cell < 0 || cell >= rows[active.row].cells.length) return;

    event.preventDefault();
    setActive(active.row, cell);
  }

  function choose(event) {
    const cell = activeCell();

    if (!cell) return;

    event.preventDefault();

    if (!event.repeat) cell.click();
  }

  function onEscape(event) {
    if (shown) {
      event.preventDefault();
      dismiss();
      return;
    }

    // A native search input otherwise consumes the second Escape to erase its text.
    const dialog = input.closest("dialog[open]");

    if (!dialog) return;

    event.preventDefault();
    dialog.requestClose();
  }

  function onClick(event) {
    const cell = event.target.closest(".search-hit, .search-open, .search-all");

    if (!cell || cell.getAttribute("aria-disabled") === "true") return;

    if (cell.hasAttribute("href")) {
      if (!inline && !cell.target && !modified(event)) dismiss();

      return;
    }

    if (event.detail > 1) return;

    if (!inline) dismiss();

    onSelect(rows.find((entry) => entry.cells.includes(cell)).hit);
  }

  function open() {
    if (!list.matches(":popover-open")) list.showPopover();

    place();

    if (tracking) return;

    tracking = new AbortController();

    const options = { capture: true, passive: true, signal: tracking.signal };
    const resizes = new ResizeObserver(schedule);

    window.addEventListener("scroll", schedule, options);
    window.addEventListener("resize", schedule, options);
    visualViewport?.addEventListener("scroll", schedule, options);
    visualViewport?.addEventListener("resize", schedule, options);
    resizes.observe(anchor);
    tracking.signal.addEventListener("abort", () => resizes.disconnect());
  }

  function hide() {
    tracking?.abort();
    tracking = undefined;
    cancelAnimationFrame(frame);
    frame = 0;

    if (list.matches(":popover-open")) list.hidePopover();
  }

  function schedule() {
    if (frame) return;

    frame = requestAnimationFrame(() => {
      frame = 0;
      place();
    });
  }

  function place() {
    const field = anchor.getBoundingClientRect();
    const page = document.documentElement;
    const top = visualViewport?.offsetTop ?? 0;
    const bottom = visualViewport
      ? top + visualViewport.height
      : page.clientHeight;
    const below = bottom - field.bottom - gap - edge;
    const above = field.top - top - gap - edge;
    const upward = below < minHeight && above > below;
    const width = Math.min(field.width, page.clientWidth - 2 * edge);
    const left = Math.min(
      Math.max(field.left, edge),
      page.clientWidth - edge - width,
    );

    list.style.left = `${left}px`;
    list.style.width = `${width}px`;
    list.style.top = upward ? "auto" : `${field.bottom + gap}px`;
    list.style.bottom = upward
      ? `${page.clientHeight - field.top + gap}px`
      : "auto";
    list.style.maxHeight = `${Math.max(0, upward ? above : below)}px`;
  }

  function release() {
    if (!inline) hide();

    borrowed.forEach((name, index) => {
      if (original[index] === null) input.removeAttribute(name);
      else input.setAttribute(name, original[index]);
    });

    if (generated) {
      list.remove();
      return;
    }

    list.replaceChildren();
    list.hidden = true;

    if (inline) return;

    list.removeAttribute("popover");
    list.classList.remove("search-popover");

    if (style === null) list.removeAttribute("style");
    else list.setAttribute("style", style);
  }

  function primaryAction(hit) {
    if (hit.disabled) return "inert";
    if (onSelect && (!hit.url || hit.action)) return "select";
    if (hit.url) return "link";

    return "inert";
  }

  function opensSeparately(hit) {
    return Boolean(onSelect && hit.url && hit.action);
  }

  function emptyMessage() {
    return hits.length ? "" : empty;
  }

  function markup() {
    const message = emptyMessage();
    const note = message
      ? `<div class="search-empty">${esc(message)}</div>`
      : "";
    const more = q !== "" && allResults ? allResultsRow() : "";
    const role = grid ? "grid" : "listbox";

    return `${note}<div class="search-options" id="${id}" role="${role}" aria-label="Suggestions">${hits.map(hitRow).join("")}${more}</div>`;
  }

  function hitRow(hit, index) {
    const action = primaryAction(hit);
    const tag = action === "link" ? "a" : "div";
    const link =
      action === "link" ? ` href="${esc(hit.url)}" tabindex="-1"` : "";
    const inert = action === "inert" ? ' aria-disabled="true"' : "";
    const verb = hit.action
      ? `<span class="search-action">${esc(hit.action)}</span>`
      : "";
    const face = hit.portrait ? portrait(hit.portrait) : "";
    const primary = `<${tag} class="search-hit" id="${id}-${index}" role="${cellRole()}"${link}${inert}><span class="search-kind">${esc(capitalize(hit.kind))}</span>${face}${hitText(hit)}${verb}</${tag}>`;
    const open = opensSeparately(hit)
      ? `<a class="search-open" id="${id}-${index}-open" role="gridcell" href="${esc(hit.url)}" target="_blank" rel="noopener" tabindex="-1" aria-label="Open ${esc(hit.title)} in a new tab">Open</a>`
      : "";

    return row(primary + open);
  }

  function hitText(hit) {
    const person =
      hit.kind === "person"
        ? ` data-person-name="${esc(hit.item.username)}"`
        : "";
    const why = reasons[hit.reason]
      ? `<span class="search-why">${reasons[hit.reason]}</span>`
      : "";
    const meta = [hit.meta && highlight(hit.meta, q), why]
      .filter(Boolean)
      .join(" · ");
    const lines = [
      `<span class="search-title"${person}>${highlight(hit.title, q)}</span>`,
      meta && `<span class="search-meta">${meta}</span>`,
      hit.detail &&
        `<span class="search-detail">${highlight(hit.detail, q)}</span>`,
    ];

    return `<span class="search-text">${lines.filter(Boolean).join("")}</span>`;
  }

  function allResultsRow() {
    return row(
      `<a class="search-all" id="${id}-all" role="${cellRole()}" href="${esc(allResults(q))}" tabindex="-1">${forward(`All results for “${q}”`)}</a>`,
    );
  }

  function row(cells) {
    return `<div class="search-row" role="${grid ? "row" : "none"}">${cells}</div>`;
  }

  function cellRole() {
    return grid ? "gridcell" : "option";
  }
}

function capitalize(word) {
  return word[0].toUpperCase() + word.slice(1);
}

function modified(event) {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

// Rows never take focus, so the input keeps the caret and the keyboard.
function keepFocus(event) {
  event.preventDefault();
}
