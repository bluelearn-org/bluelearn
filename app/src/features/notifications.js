import { markSeen, watchNotices } from "../data/device-notices.js";
import { resolveNotice, setNotice } from "../primitives/notice.js";
import { mountAccountInbox } from "./account-inbox.js";

const stamp = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function render({ root, params, signal }) {
  const template = document.getElementById("notifications-template");
  root.replaceChildren(template.content.cloneNode(true));

  // An old link to a review leads here, because no page shows a review yet.
  root.querySelector("[data-review]").hidden = !params.has("review");
  const heading = root.querySelector("#device-title");
  const list = root.querySelector("[data-device-list]");
  const empty = root.querySelector("[data-empty]");
  const problem = root.querySelector("[data-storage-problem]");
  const sample = root.querySelector("[data-entry]").content.firstElementChild;
  const rows = new Map();

  mountAccountInbox(root, signal, stamp);

  function create(entry) {
    const row = sample.cloneNode(true);
    const time = row.querySelector("time");
    const action = row.querySelector("a");
    const dismiss = row.querySelector("button");

    time.dateTime = entry.when;
    time.textContent = stamp.format(new Date(entry.when));
    setNotice(row.querySelector(".notice"), entry.message, entry.tone);

    if (entry.action) {
      action.href = entry.action.href;
      action.textContent = entry.action.label;
      action.hidden = false;
    }

    dismiss.onclick = (event) => {
      // Remove the saved subject, not just its current presentation.
      event.stopPropagation();

      if (!resolveNotice(entry.key)) problem.hidden = false;
    };

    return row;
  }

  watchNotices((entries) => {
    problem.hidden = entries !== null;
    empty.hidden = entries?.length !== 0;

    if (!entries) return;

    // Keep unchanged slips mounted: acknowledging a batch must not announce it
    // twice or move a keyboard user out of an action in another tab.
    const focused =
      list.contains(document.activeElement) &&
      document.activeElement.closest("li");
    const neighbor =
      focused && (focused.nextElementSibling || focused.previousElementSibling);
    const keys = new Set(entries.map((entry) => entry.key));

    for (const [key, row] of rows) {
      if (keys.has(key)) continue;

      rows.delete(key);
      row.remove();
    }

    let before = list.firstElementChild;

    for (const entry of entries) {
      let row = rows.get(entry.key);

      if (!row || row.querySelector("time").dateTime !== entry.when) {
        const next = create(entry);
        row?.replaceWith(next);
        if (before === row) before = next;
        rows.set(entry.key, next);
        row = next;
      }

      if (row !== before) list.insertBefore(row, before);
      before = row.nextElementSibling;
    }

    if (focused && !focused.isConnected) {
      const target = neighbor?.isConnected
        ? neighbor.querySelector("button")
        : heading;
      target.focus();
    }

    if (!document.hidden && !markSeen(entries)) problem.hidden = false;
  }, signal);
}
