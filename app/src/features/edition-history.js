import { setNotice } from "../primitives/notice.js";
import { readEdition, renderMath } from "./community-article.js";
import { articleChanges, markWords, mountBlocks } from "./edition-changes.js";
import {
  editionLabel,
  editionLink,
  publishedOn,
  showDate,
} from "./editions.js";

const clone = (name) =>
  document
    .getElementById(`community-${name}`)
    .content.firstElementChild.cloneNode(true);

// The API lists the newest edition first.
export function showHistory(nav, history, current, compared) {
  if (history.length < 2) return;

  const [latest] = history;
  nav.hidden = false;
  const newest = nav.querySelector("[data-newest]");
  newest.hidden = current === latest;
  newest.href = editionLink(latest.id);
  newest.textContent = `Read latest (edition ${latest.number})`;
  nav.querySelector("summary span").textContent = `History (${history.length})`;

  const list = nav.querySelector("ol");
  const form = nav.querySelector("form");
  const select = form.querySelector("select");
  form.querySelector("[name=edition]").value = current.id;
  select.setAttribute(
    "aria-label",
    `Compare with (reading edition ${current.number})`,
  );

  for (const edition of history) {
    const row = clone("edition");
    const link = row.querySelector("a");
    link.href = editionLink(edition.id);
    link.querySelector("[data-label]").textContent = editionLabel(edition);
    link.querySelector("[data-latest]").hidden = edition !== latest;
    showDate(link.querySelector("time"), edition.published_at);
    list.append(row);

    if (edition === current) {
      link.setAttribute("aria-current", "page");
      continue;
    }

    select.add(
      new Option(
        `Edition ${edition.number} · ${publishedOn(edition.published_at)}`,
        edition.id,
      ),
    );
  }

  // Start with the edition just before this one, or just after the first.
  const index = history.indexOf(current);
  const nearest = history[index + 1] ?? history[index - 1];
  select.value = (compared ?? nearest).id;
}

export function markVerified(root, edition) {
  const label = root.querySelector(
    '.community-history [aria-current="page"] [data-label]',
  );

  if (label) label.textContent = editionLabel(edition);
}

function showSide(node, blocks, label) {
  node.hidden = !blocks.length;

  if (node.hidden) return;

  node.querySelector("p").textContent = label;
  node.setAttribute("aria-label", label);
  const prose = node.querySelector(".prose");
  mountBlocks(prose, blocks);
  renderMath(prose);
}

function changeRow({ label, before, after }, older, newer) {
  const row = clone("change");
  row.querySelector("h3").textContent = label;
  const both = before.length > 0 && after.length > 0;
  const sameWords = both
    ? !markWords(before, after)
    : !before.length && !after.length;
  row.querySelector("[data-format]").hidden = !sameWords;
  const [left, right] = row.querySelectorAll('[role="group"]');
  showSide(
    left,
    before,
    both
      ? `Before · Edition ${older.number}`
      : `Removed in edition ${newer.number}`,
  );
  showSide(
    right,
    after,
    both
      ? `After · Edition ${newer.number}`
      : `Added in edition ${newer.number}`,
  );

  return row;
}

function showChanges(panel, older, newer) {
  const found = articleChanges(older.article, newer.article);
  const from = older.edition.number;
  const to = newer.edition.number;
  panel.querySelector("[data-result]").textContent = found.length
    ? `${found.length} ${found.length === 1 ? "change" : "changes"}`
    : `No changes between editions ${from} and ${to}.`;
  const list = panel.querySelector("ol");
  for (const change of found)
    list.append(changeRow(change, older.edition, newer.edition));
}

// The article is already on the page. A failure here stays in this panel.
export function mountComparison(
  { root, signal },
  article,
  edition,
  compared,
  confirmed,
) {
  const panel = root.querySelector(".community-comparison");
  const heading = panel.querySelector("h2");
  const notice = panel.querySelector(".notice");
  const retry = notice.querySelector("[data-retry]");
  panel.hidden = false;
  panel.querySelector("[data-close]").href = editionLink(edition.id);
  panel.querySelector("[data-skip]").onclick = () => {
    const text = root.querySelector(".community-article > .prose");
    text.tabIndex = -1;
    text.focus();
  };

  if (!compared) {
    retry.hidden = true;
    setNotice(notice, "Choose two different editions of this guide.", "error");
    return;
  }

  const [from, to] =
    compared.number < edition.number
      ? [compared, edition]
      : [edition, compared];
  heading.textContent = `Editions ${from.number} and ${to.number}`;

  async function load() {
    retry.hidden = true;
    setNotice(notice, `Loading edition ${compared.number}…`, "info");

    let result;
    try {
      result = await readEdition(compared.id, signal, confirmed);
    } catch (error) {
      if (signal.aborted) return;

      const missing = error.status === 404;
      retry.hidden = missing;
      setNotice(
        notice,
        missing
          ? `Edition ${compared.number} is no longer available.`
          : `Couldn’t load edition ${compared.number}.`,
        "error",
      );
      return;
    }

    if (signal.aborted) return;

    // Text and HTML of the same guide differ everywhere.
    if (result.article.format !== article.format) {
      setNotice(
        notice,
        "These editions use different text formats, so their changes can’t be shown.",
        "warning",
      );
      return;
    }

    setNotice(notice, "", "info");
    const current = { article, edition };
    const other = { article: result.article, edition: compared };
    showChanges(
      panel,
      from === edition ? current : other,
      to === edition ? current : other,
    );

    // Leave a reader who has already moved on where they are.
    if ([document.body, root].includes(document.activeElement))
      heading.focus({ preventScroll: window.scrollY > 0 });
  }

  retry.onclick = async () => {
    await load();

    if (!signal.aborted && !retry.hidden) retry.focus();
  };
  load();
}
