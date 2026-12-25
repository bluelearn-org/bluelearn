import { navigate } from "astro:transitions/client";
import { href } from "./shared.js";
import { watchAccount } from "./src/data/account.js";
import { openSignIn } from "./src/features/account-dialog.js";
import {
  newMap,
  readMaps,
  withItem,
  writeMaps,
} from "./src/features/desk-maps.js";
import { openDraft } from "./src/features/drafts.js";
import {
  chooseAnswer,
  communityRequests,
  mountRequestForm,
} from "./src/features/request-account.js";
import { bindSearch, candidate } from "./src/features/search.js";
import { setNotice } from "./src/primitives/notice.js";

const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const catalogueName = import.meta.env.BLUEPRINT_LIVE
  ? "Live catalogue"
  : "Sample catalogue";
const template = (name) =>
  document.getElementById(`requests-${name}-template`).content.cloneNode(true);

export function render({
  root,
  requests,
  requestsUnavailable,
  params,
  signal,
}) {
  const initial = params.get("request");
  const community = initial
    ? initial.startsWith("local-")
    : params.get("board") === "community";
  const board = template("board").firstElementChild;
  const catalogue = board.querySelector("[data-catalogue]");
  const local = board.querySelector("[data-community]");
  const status = board.querySelector("[role=status]");
  const layout = board.querySelector(".rq-layout");
  const search = board.querySelector(".rq-search");
  const empty = board.querySelector(".rq-empty");
  const action = empty.querySelector("button");
  const link = empty.querySelector("a");
  const notice = board.querySelector("[data-board-notice]");
  catalogue.textContent = catalogueName;
  catalogue.href = href("requests");
  local.href = href("requests", "", { board: "community" });
  (community ? local : catalogue).setAttribute("aria-current", "page");
  search.hidden = true;
  root.replaceChildren(board);
  mountRequestForm(board, signal);

  function unavailable(title, label, target) {
    status.textContent = "";
    empty.hidden = false;
    empty.querySelector("h2").textContent = title;
    const control = typeof target === "function" ? action : link;
    control.hidden = false;
    control.textContent = label;

    if (control === action) action.onclick = target;
    else link.href = target;
  }

  function show(rows, lifetime, userId) {
    if (initial && !rows.some((row) => row.id === initial)) {
      unavailable(
        community
          ? "This community request is unavailable."
          : "This request is not open in this catalogue.",
        "Browse requests",
        community ? local.href : catalogue.href,
      );
      return;
    }
    if (!rows.length) {
      unavailable(
        community ? "No community requests yet" : "No open requests",
        community ? "Browse the catalogue" : "Browse community requests",
        community ? catalogue.href : local.href,
      );
      return;
    }

    layout.hidden = search.hidden = false;
    inbox(board, rows, params, lifetime, userId);
  }

  if (!community) {
    if (requestsUnavailable) {
      unavailable("The catalogue is unavailable.", "Try again", () =>
        location.reload(),
      );
      return;
    }

    const open = requests
      .filter((row) => row.status === "open")
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    show(open, signal);
    return;
  }

  let session;
  status.textContent = "Checking account…";
  watchAccount(async (user, error) => {
    session?.abort();
    layout.hidden =
      search.hidden =
      empty.hidden =
      action.hidden =
      link.hidden =
        true;
    board.querySelector(".rq-inbox ol").replaceChildren();
    board.querySelector(".rq-brief").replaceChildren();
    search.querySelector("input").value = "";

    if (notice.dataset.tone !== "warning") setNotice(notice, "");

    if (error) {
      unavailable("Couldn’t check your account.", "Try again", () =>
        location.reload(),
      );
      return;
    }
    if (!user) {
      unavailable("Sign in to see community requests.", "Sign in", openSignIn);
      return;
    }

    status.textContent = "Loading community requests…";
    session = new AbortController();
    const lifetime = AbortSignal.any([signal, session.signal]);
    let rows;

    try {
      rows = await communityRequests(user.id, lifetime);
    } catch (error) {
      if (lifetime.aborted) return;

      unavailable("Couldn’t load community requests.", "Try again", () =>
        location.reload(),
      );
      setNotice(notice, error.message, "error");
      return;
    }

    if (!lifetime.aborted) show(rows, lifetime, user.id);
  }, signal);
}

function summary(request) {
  if (request.resolved_edition_id) return "Resolved";
  if (request.answers) {
    const n = request.answers.length;

    return n ? `${n} answer${n === 1 ? "" : "s"}` : "Awaiting answers";
  }

  const n = request.claim_count;

  return n ? `${n} claim${n === 1 ? "" : "s"}` : "Unclaimed";
}

function ticketCaption(request, caption) {
  if (request.mine) {
    caption.textContent = "My request";
    return;
  }

  if (request.username) {
    caption.textContent = `@${request.username}`;
    caption.toggleAttribute("data-in-brief", true);
    return;
  }

  const topic =
    request.subjects[0]?.name ||
    request.objectives[0]?.title ||
    request.guide_title;
  caption.textContent = topic || date.format(new Date(request.created_at));
  caption.toggleAttribute("data-in-brief", !topic);
}

function ticket(request, index) {
  const item = template("ticket").firstElementChild;
  const button = item.firstElementChild;
  button.dataset.request = index;
  ticketCaption(request, button.querySelector("span"));
  button.querySelector("strong").textContent = request.title;
  const detail = button.querySelector("small");
  detail.textContent = summary(request);
  detail.toggleAttribute("data-in-brief", !request.localId);

  return item;
}

function matchesFilter(request, filter) {
  switch (filter) {
    case "mine":
      return request.mine;
    case "answered":
      return request.answers.some((answer) => answer.mine);
    case "waiting":
      return request.status === "open" && !request.answers.length;
    case "open":
    case "resolved":
      return request.status === filter;
    default:
      return true;
  }
}

function inbox(board, rows, params, signal, userId) {
  const status = board.querySelector("[role=status]");
  const searchLabel = board.querySelector(".rq-search");
  const search = searchLabel.querySelector("input");
  const unclaimed = board.querySelector(".rq-unclaimed input");
  const filter = board.querySelector(".rq-inbox select");
  const list = board.querySelector(".rq-inbox ol");
  const listTitle = board.querySelector(".rq-tools h2");
  const panel = board.querySelector(".rq-brief");
  const layout = board.querySelector(".rq-layout");
  const candidates = rows.map((request) =>
    candidate("request", request, {
      url: null,
      action: "Show request",
      meta: summary(request),
      extra: request.answers?.flatMap((answer) => [
        answer.title,
        answer.username,
      ]),
    }),
  );
  let selected = params.get("request");
  let reveal = !!selected;
  let matches;
  search.value = params.get("q") ?? "";
  unclaimed.parentElement.hidden = !!userId;
  unclaimed.checked = !userId && params.get("unclaimed") === "1";
  filter.hidden = !userId;
  filter.value = params.get("filter") || "all";

  if (!filter.value || !userId) filter.value = "all";

  function remember() {
    const state = {
      board: userId && !selected ? "community" : null,
      q: search.value.trim(),
      unclaimed: unclaimed.checked ? 1 : null,
      filter: filter.value !== "all" ? filter.value : null,
      request: selected,
    };
    history.replaceState(history.state, "", href("requests", "", state));
  }

  function select(index) {
    const request = matches[index];
    selected = request?.id;
    remember();
    panel.hidden = !request;
    list
      .querySelector('[aria-pressed="true"]')
      ?.setAttribute("aria-pressed", "false");

    if (!request) return;

    const current = list.children[index].firstElementChild;
    current.setAttribute("aria-pressed", "true");
    panel.replaceChildren(brief(request, resolve));
    panel.scrollTop = 0;
    placePanel(current);
  }

  async function resolve(request, answer, notice, section) {
    const done = await chooseAnswer(
      request,
      answer,
      userId,
      signal,
      notice,
      section,
    );

    if (!done || signal.aborted) return;

    request.resolved_edition_id = answer.edition_id;
    request.status = "resolved";
    candidates[rows.indexOf(request)].meta = summary(request);

    if (selected === request.id && ["open", "waiting"].includes(filter.value))
      filter.value = "all";

    setNotice(
      board.querySelector("[data-board-notice]"),
      "Request resolved.",
      "success",
    );
    refresh();
  }

  function placePanel(current) {
    // Keep the same brief beside the inbox on wide screens and under its ticket on phones.
    if (getComputedStyle(layout).display === "grid") {
      if (panel.parentElement !== layout) layout.append(panel);
    } else if (current.nextElementSibling !== panel) current.after(panel);
  }

  function draw(hits, query) {
    matches = hits.map((hit) => hit.item);
    listTitle.textContent = query ? "Search results" : "Newest first";
    const count =
      matches.length === rows.length
        ? rows.length
        : `${matches.length} of ${rows.length}`;
    const noun = rows.length === 1 ? "request" : "requests";
    status.textContent = `${count} ${userId ? noun : `open ${noun}`}`;
    const items = matches.length
      ? document.createDocumentFragment()
      : template("no-matches");
    for (const [i, request] of matches.entries())
      items.append(ticket(request, i));

    if (panel.parentElement !== layout) layout.append(panel);
    list.replaceChildren(items);

    // Keep the chosen request through an empty pass. Meaning search can return it later.
    if (!matches.length) {
      panel.hidden = true;
      remember();
      return;
    }

    const index = Math.max(
      0,
      matches.findIndex((r) => r.id === selected),
    );
    select(index);

    if (panel.parentElement === layout)
      list.children[index].scrollIntoView({
        block: "nearest",
        container: "nearest",
      });
    else if (reveal && index > 0)
      list.children[index].firstElementChild.scrollIntoView({ block: "start" });

    reveal = false;
  }

  function choose({ item }) {
    const index = matches.indexOf(item);
    const inline = getComputedStyle(layout).display !== "grid";

    select(index);
    list.children[index].firstElementChild.scrollIntoView({
      block: inline ? "start" : "nearest",
    });
  }

  list.onclick = (event) => {
    const button = event.target.closest("button[data-request]");

    if (!button) return;

    const inline = getComputedStyle(layout).display !== "grid";
    const close = inline && button.getAttribute("aria-pressed") === "true";
    select(close ? -1 : Number(button.dataset.request));
    button.scrollIntoView({ block: inline ? "start" : "nearest" });

    if (!inline && !event.detail) panel.focus({ preventScroll: true });
  };

  const { refresh } = bindSearch({
    input: search,
    signal,
    source: () => {
      if (unclaimed.checked)
        return candidates.filter(({ item }) => !item.claim_count);
      if (filter.value === "all") return candidates;

      return candidates.filter(({ item }) => matchesFilter(item, filter.value));
    },
    onResults: draw,
    onSelect: choose,
    anchor: searchLabel,
  });
  unclaimed.onchange = filter.onchange = refresh;

  const resize = new ResizeObserver(() => {
    const current = list.querySelector('[aria-pressed="true"]');

    if (current) placePanel(current);
    else if (matches.length && getComputedStyle(layout).display === "grid")
      select(0);
  });
  resize.observe(layout);
  signal.addEventListener(
    "abort",
    () => {
      resize.disconnect();
      list.onclick = unclaimed.onchange = filter.onchange = null;
      layout.append(panel);
    },
    { once: true },
  );
}

function brief(request, resolve) {
  const content = template("brief");
  const time = content.querySelector("time");
  time.dateTime = request.created_at;
  time.textContent = date.format(new Date(request.created_at));
  content.querySelector("h2").textContent = request.title;
  content.querySelector("[data-state]").textContent =
    request.resolved_edition_id ? "Resolved" : "Open request";
  const byline = content.querySelector("[data-byline]");

  if (request.username)
    byline.textContent = `Requested by @${request.username}`;
  else if (!request.localId) byline.textContent = summary(request);

  byline.hidden = !byline.textContent;

  if (request.summary) {
    const text = content.querySelector("[data-summary]");
    text.hidden = false;
    text.textContent = request.summary;
  }

  sources(content, request);
  const notice = content.querySelector(".notice");
  const section = content.querySelector("[data-answers]");
  for (const answer of request.answers || []) {
    section.hidden = false;
    const item = template("answer").firstElementChild;
    const link = item.querySelector("a");
    link.href = href("community", "", { edition: answer.edition_id });
    link.textContent = answer.title;
    item.querySelector("p").textContent =
      `${answer.credit} · Edition ${answer.number} · ${date.format(new Date(answer.published_at))}`;
    item.querySelector("strong").hidden =
      request.resolved_edition_id !== answer.edition_id;

    if (request.mine && !request.resolved_edition_id) {
      const button = item.querySelector("button");
      button.hidden = false;
      button.onclick = () => resolve(request, answer, notice, section);
    }
    section.append(item);
  }

  const { id, title, summary: description } = request;
  const draft = content.querySelector("[data-draft]");
  draft.hidden = request.status !== "open";
  draft.setAttribute("aria-label", `Start a draft for ${title}`);
  draft.onclick = () =>
    openDraft((error) => setNotice(notice, error), {
      kind: "request",
      id,
      title,
      summary: description,
    });
  content.querySelector("[data-question]").onclick = () => {
    const stored = readMaps();

    if (stored.message) return setNotice(notice, stored.message);

    const map = newMap(title);
    map.board = withItem(map.board, {
      kind: "question",
      requestId: id,
      text: description ? `${title}\n\n${description}` : title,
    });
    const error = writeMaps(stored, [...stored.maps, map]);

    if (error) return setNotice(notice, error);

    navigate(href("maps", map.id));
  };

  return content;
}

function sources(content, request) {
  const topics = content.querySelector(".rq-topics");
  for (const tag of request.subjects) {
    topics.hidden = false;
    const label = tag.slug
      ? template("topic").firstElementChild
      : document.createElement("span");

    if (tag.slug) label.href = href("explore", "", { subject: tag.slug });

    label.textContent = tag.name;
    topics.append(label);
  }

  const section = content.querySelector("[data-origins]");

  function origin(type, title, slug) {
    if (!title) return;

    section.hidden = false;
    // A local catalogue slug must never open a different upstream work.
    if (!slug) {
      const text = document.createElement("p");
      text.textContent = `${title} · Local ${type}`;
      section.append(text);
      return;
    }

    const link = template(`${type}-source`).firstElementChild;
    link.href = href(type, slug);
    link.querySelector(".bp-forward").textContent = title;
    section.append(link);
  }

  for (const path of request.objectives) origin("map", path.title, path.slug);
  if (!request.objectives.length)
    origin("map", request.objective_title, request.objective_slug);
  origin("guide", request.guide_title, request.guide_slug);
}
