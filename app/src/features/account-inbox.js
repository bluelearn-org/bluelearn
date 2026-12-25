import { href } from "../../shared.js";
import { accountRequest, getAccount, watchAccount } from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";

const labels = {
  guide_upvotes: "Upvotes on my guides",
  guide_downvotes: "Downvotes on my guides",
  variant_created: "New variants of my guides",
  variant_edited: "Edits to my variants",
  guide_review_decision: "Review decisions on my guides",
  variant_review_decision: "Review decisions on my variants",
  review_assignment: "New review assignments",
  review_deadline: "Review deadlines",
};

export function mountAccountInbox(root, signal, stamp) {
  const section = root.querySelector("[data-account-inbox]");
  const columns = section.parentElement;
  const heading = section.querySelector("h2 span");
  const status = section.querySelector("[data-account-status-line]");
  const error = section.querySelector("[data-account-error]");
  const open = section.querySelector("[data-account-open]");
  const mailbox = section.querySelector("[data-mailbox]");
  const template = section.querySelector("[data-inbox]");
  let session;

  watchAccount((user, failure) => {
    session?.abort();
    mailbox.replaceChildren();
    setNotice(error, "");
    status.hidden = Boolean(user || failure);
    open.hidden = Boolean(user);
    heading.textContent = user ? `For @${user.username}` : "From Bluelearn";

    if (!user) {
      columns.append(section);
      status.textContent = "Sign in to see your account notifications.";
      open.textContent = failure ? "Try again" : "Sign in";
      open.setAttribute("aria-haspopup", failure ? "false" : "dialog");
      open.onclick = () => openSignIn();

      if (failure) {
        setNotice(error, failure.message);
        open.onclick = async () => {
          try {
            await getAccount();
          } catch (problem) {
            if (!signal.aborted) setNotice(error, problem.message);
          }
        };
      }
      return;
    }

    columns.prepend(section);
    mailbox.append(template.content.cloneNode(true));
    session = new AbortController();
    const lifetime = AbortSignal.any([signal, session.signal]);
    const request = (path, options) =>
      accountRequest(`/notices${path}`, {
        ...options,
        signal: lifetime,
        userId: user.id,
      });

    // Only invalidate other views. No message, identity or count goes into
    // browser storage or across tabs.
    const changes = new BroadcastChannel("bluelearn:notices");
    lifetime.addEventListener("abort", () => changes.close(), { once: true });
    const inbox = { mailbox, signal: lifetime, request, changes };
    mountFeed(inbox, stamp);
    mountPreferences(inbox);
  }, signal);
}

function mountFeed({ mailbox, signal, request, changes }, stamp) {
  const list = mailbox.querySelector("[data-feed]");
  const template =
    mailbox.querySelector("[data-letter]").content.firstElementChild;
  const category = mailbox.querySelector("select");
  const unreadOnly = mailbox.querySelector("[data-unread-only]");
  const all = mailbox.querySelector("[data-read-all]");
  const more = mailbox.querySelector("[data-more]");
  const reload = mailbox.querySelector("[data-reload]");
  const status = mailbox.querySelector("[data-feed-status]");
  const error = mailbox.querySelector("[data-feed-error]");
  let cursor;
  let through;
  let unread = 0;
  let pending = false;
  let invalidated = false;
  let focused;

  function busy(value) {
    if (value) focused = document.activeElement;

    pending = value;
    category.disabled =
      unreadOnly.disabled =
      reload.disabled =
      more.disabled =
        value;
    all.disabled = value || !unread || !through;
    for (const button of list.querySelectorAll("button:not([hidden])"))
      button.disabled = value;
  }

  function finish() {
    busy(false);

    if (document.activeElement === document.body && mailbox.contains(focused)) {
      if (focused.hidden || focused.disabled) reload.focus();
      else focused.focus();
    }
    if (invalidated) load();
  }

  function describe() {
    status.textContent =
      list.childElementCount || !more.hidden
        ? `${unread} unread`
        : unreadOnly.checked
          ? "No unread notifications."
          : "No notifications here yet.";
  }

  async function load(append = false) {
    if (pending) {
      invalidated = true;
      return;
    }

    invalidated = false;
    busy(true);
    setNotice(error, "");
    status.textContent = "Loading notifications…";
    const params = new URLSearchParams({
      filter: unreadOnly.checked ? "unread" : "all",
    });

    if (category.value) params.set("category", category.value);
    if (append) {
      params.set("before", cursor.occurred_at);
      params.set("before_id", cursor.id);
    } else {
      list.replaceChildren();
      through = undefined;
      more.hidden = true;
      all.textContent = category.value
        ? "Mark category as read"
        : "Mark all as read";
    }

    try {
      const page = await request(`?${params}`);

      if (signal.aborted) return;

      const rows = page.notifications.map(letter);
      list.append(...rows);
      through ??= page.notifications[0]?.occurred_at;
      cursor = page.notifications.at(-1);
      more.hidden = !page.has_more;
      unread = page.unread;
      describe();

      if (append) rows[0]?.focus();
    } catch (problem) {
      if (signal.aborted) return;

      status.textContent = "";
      setNotice(error, problem.message);
    } finally {
      if (!signal.aborted) finish();
    }
  }

  function letter(item) {
    const row = template.cloneNode(true);
    const time = row.querySelector("time");
    const action = row.querySelector("a");
    time.dateTime = item.occurred_at;
    time.textContent = stamp.format(new Date(item.occurred_at));
    setNotice(row.querySelector(".notice"), message(item, stamp));
    showReadState(row, Boolean(item.read_at));
    const read = row.querySelector("button");
    read.onclick = () => mark(item, row);

    if (item.title) {
      read.setAttribute("aria-label", `Mark as read: ${item.title}`);
      action.setAttribute("aria-label", `Open guide: ${item.title}`);
    }

    if (item.base_slug && item.variant_slug) {
      action.href = href("guide", item.base_slug, {
        variant: item.variant_slug,
        local: "1",
      });
      action.hidden = false;
    }

    return row;
  }

  function showReadState(row, read) {
    row.toggleAttribute("data-new", !read);
    row.querySelector("span").textContent = read ? "Read" : "Unread";
    row.querySelector("button").hidden = read;
  }

  async function mark(item, row) {
    const path = item ? `/${item.id}/read` : "/read-all";
    const body = item
      ? { occurred_at: item.occurred_at }
      : { through, category: category.value || undefined };
    busy(true);
    setNotice(error, "");

    try {
      await request(path, { method: "POST", body });

      if (signal.aborted) return;

      changes.postMessage("read");

      if (!item) {
        invalidated = true;
        return;
      }

      unread = Math.max(0, unread - 1);
      if (unreadOnly.checked) {
        const next = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        if (!next && !more.hidden) invalidated = true;
        next?.focus();
      } else {
        showReadState(row, true);
        row.focus();
      }
      describe();
    } catch (problem) {
      if (signal.aborted) return;

      const stale = problem.status === 409 || problem.status === 404;
      setNotice(
        error,
        stale
          ? "This notification changed. Refresh the list and try again."
          : problem.message,
      );
    } finally {
      if (!signal.aborted) {
        finish();
        if (document.activeElement === document.body && !pending)
          reload.focus();
      }
    }
  }

  category.onchange = unreadOnly.onchange = () => load();
  reload.onclick = () => {
    changes.postMessage("refresh");
    load();
  };
  more.onclick = () => load(true);
  all.onclick = () => mark();
  changes.addEventListener("message", ({ data }) => {
    if (data === "read") load();
  });
  load();
}

function message(item, stamp) {
  const { type, actor, title, count, feedback, base_slug, outcome, expires_at } =
    item;
  const who = actor ? `@${actor}` : "Someone";
  const guide = title ? `“${title}”` : "your guide";
  const work = title ? guide : "a guide";
  const decision = outcome === "approved" ? "approved" : "did not approve";
  const text = {
    guide_upvotes:
      count === 1
        ? `${who} upvoted ${guide}.`
        : `${count} upvotes on ${guide}.`,
    guide_downvotes: `${count} ${count === 1 ? "downvote" : "downvotes"} on ${guide}.`,
    variant_created: `${who} published a new variant${title ? `: ${guide}` : " of your guide"}.`,
    variant_edited: `${who} edited ${title ? guide : "your variant"}.`,
    guide_review_decision: `The review group ${decision} ${guide}.`,
    variant_review_decision: `The review group ${decision} ${title ? guide : "your variant"}.`,
    review_assignment: `You were assigned to review ${work}.`,
    review_deadline: `Your review of ${work} is due ${expires_at ? stamp.format(new Date(expires_at)) : "soon"}.`,
  };
  const copy = document.createDocumentFragment();
  copy.append(text[type]);

  if (!base_slug && !type.includes("review"))
    copy.append(" This guide is no longer available to open.");
  if (feedback?.length) {
    const reasons = document.createElement("ul");

    for (const { reason, note } of feedback) {
      if (!reason && !note) continue;

      const line = document.createElement("li");
      const label =
        reason === "prereq_gap"
          ? "prerequisite gap"
          : reason?.replaceAll("_", " ");
      line.textContent = [label, note].filter(Boolean).join(": ");
      reasons.append(line);
    }

    if (reasons.childElementCount) copy.append(reasons);
  }

  return copy;
}

function mountPreferences({ mailbox, request, signal, changes }) {
  const details = mailbox.querySelector("details");
  const options = details.querySelector("[data-options]");
  const template =
    details.querySelector("[data-option]").content.firstElementChild;
  const error = details.querySelector("[data-preference-error]");
  const status = details.querySelector("[data-saved]");
  const retry = details.querySelector("[data-retry-options]");
  let busy = false;
  let stale = true;

  async function load() {
    if (busy || !details.open || !stale) return;

    busy = true;
    stale = false;
    retry.hidden = true;
    options.replaceChildren();
    status.textContent = "Loading preferences…";
    setNotice(error, "");

    try {
      const preferences = await request("/preferences");

      if (signal.aborted) return;

      status.textContent = "";
      for (const { type, enabled } of preferences) {
        const label = template.cloneNode(true);
        const input = label.querySelector("input");
        label.querySelector("span").textContent = labels[type];
        input.checked = enabled;
        input.onchange = () => save(type, input);
        options.append(label);
      }
    } catch (problem) {
      if (signal.aborted) return;

      status.textContent = "";
      setNotice(error, problem.message);
      retry.hidden = false;
    } finally {
      busy = false;
      if (!signal.aborted && stale) load();
    }
  }

  async function save(type, input) {
    busy = true;
    const enabled = input.checked;
    const controls = options.querySelectorAll("input");
    for (const control of controls) control.disabled = true;
    status.textContent = "Saving…";
    setNotice(error, "");

    try {
      await request(`/preferences/${type}`, {
        method: "PUT",
        body: { enabled },
      });

      if (signal.aborted) return;

      status.textContent = "Preference saved.";
      changes.postMessage("preferences");
    } catch (problem) {
      if (signal.aborted) return;

      input.checked = !enabled;
      status.textContent = "";
      setNotice(error, problem.message);
    } finally {
      busy = false;
      if (!signal.aborted) {
        for (const control of controls) control.disabled = false;
        if (document.activeElement === document.body) input.focus();
        if (stale) load();
      }
    }
  }

  function invalidate() {
    stale = true;
    load();
  }

  retry.onclick = invalidate;
  details.ontoggle = load;
  changes.addEventListener("message", ({ data }) => {
    if (data === "preferences") invalidate();
  });
}
