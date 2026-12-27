import { accountRequest, getAccount, watchAccount } from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";
import { subjectLink } from "./search.js";
import { href } from "../../shared.js";

export function mountSubjectFollows({ root, subjects, signal }) {
  const panel = root.querySelector(".subject-follows");
  const select = panel.querySelector("select");
  const list = panel.querySelector(".follow-list");
  const heading = panel.querySelector("[data-heading]");
  const login = panel.querySelector("[data-sign-in]");
  const button = panel.querySelector("[data-follow]");
  const notice = panel.querySelector(".notice");
  const retry = notice.querySelector("button");
  const published = new Set(subjects.map(({ slug }) => slug));
  let watching = false;
  let account;
  let lifetime;
  let available;
  let selected;
  let saving;

  function updateButton(control, slug) {
    control.hidden = !available || !slug;

    if (control.hidden) {
      control.textContent = "";
      control.removeAttribute("aria-label");
      return;
    }

    const subject = available.get(slug);
    control.disabled = !subject || !!saving;
    const action = subject?.following ? "Unfollow" : "Follow";
    control.textContent = !subject
      ? "Not available to follow"
      : saving === slug
        ? "Saving…"
        : action;
    control.setAttribute(
      "aria-label",
      subject
        ? `${action} ${subject.name} · @${account.username}`
        : control.textContent,
    );
  }

  function updateControls() {
    panel.hidden = !select && !selected;
    updateButton(button, selected);

    if (!select) return;

    select.disabled = !!saving;
    for (const tile of root.querySelectorAll("[data-follow-slug]"))
      updateButton(tile, tile.dataset.followSlug);
  }

  function showList() {
    if (!list) return;

    list.replaceChildren();
    for (const subject of available.values()) {
      if (!subject.following) continue;

      const entry = document.createElement("span");

      const local = !published.has(subject.slug);
      const link = document.createElement("a");
      link.className = "text-link";
      link.href = local
        ? href("explore", "", { local: "1", subject: subject.slug })
        : subjectLink(subject);
      link.textContent = local ? `${subject.name} · Local only` : subject.name;
      entry.append(link);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "text-link";
      remove.dataset.followSlug = subject.slug;
      entry.append(" · ", remove);
      list.append(entry);
    }

    if (!list.childElementCount) list.textContent = "No subjects followed yet.";

    list.hidden = false;
  }

  async function load(user, error) {
    lifetime?.abort();
    lifetime = new AbortController();
    const request = AbortSignal.any([signal, lifetime.signal]);
    account = user;
    available = undefined;
    saving = undefined;
    login.hidden = !!user || !!error;
    setNotice(notice, error?.message ?? "");

    if (select) {
      heading.textContent = user ? `Following · @${user.username}` : "";
      list.replaceChildren();
      list.hidden = true;
      select.hidden = true;
      select.replaceChildren();
      selected = "";
    }

    updateControls();

    if (!user) return;

    try {
      const rows = await accountRequest("/follows", {
        userId: user.id,
        signal: request,
      });

      if (request.aborted) return;

      available = new Map(rows.map((subject) => [subject.slug, subject]));

      if (select) {
        select.add(new Option("Choose a subject", ""));

        for (const { slug, name } of rows) {
          const label = published.has(slug) ? name : `${name} · Local only`;
          select.add(new Option(label, slug));
        }

        select.hidden = !rows.length;

        if (!rows.length)
          heading.textContent = "No subjects available to follow.";
        else showList();
      }

      updateControls();
    } catch (error) {
      if (!request.aborted) setNotice(notice, error.message);
    }
  }

  async function toggle(slug, control = button) {
    const subject = available?.get(slug);

    if (!subject || saving) return;

    const request = AbortSignal.any([signal, lifetime.signal]);
    const position = list?.contains(control)
      ? Array.from(list.children).indexOf(control.parentElement)
      : -1;
    saving = slug;
    setNotice(notice, "");
    updateControls();

    try {
      await accountRequest(`/follows/${encodeURIComponent(slug)}`, {
        method: subject.following ? "DELETE" : "PUT",
        userId: account.id,
        signal: request,
      });

      if (request.aborted) return;

      subject.following = !subject.following;
      showList();
    } catch (error) {
      if (request.aborted) return;

      if (error.status === 404) {
        available.delete(slug);
        showList();
      }

      setNotice(
        notice,
        error.status === 404
          ? "This subject is no longer available. Reload your subjects."
          : error.message,
      );
      notice.scrollIntoView({ block: "nearest" });
    } finally {
      if (!request.aborted) {
        saving = undefined;
        updateControls();

        if (document.activeElement === document.body) {
          const next = list?.children[position] || list?.lastElementChild;
          const target =
            position < 0 ? control : next?.querySelector("button") || select;
          target?.focus({ preventScroll: true });
        }
      }
    }
  }

  login.onclick = () => openSignIn();
  retry.onclick = async () => {
    if (account) return load(account);

    try {
      await getAccount();
    } catch (error) {
      if (!signal.aborted) setNotice(notice, error.message);
    }
  };
  button.onclick = () => toggle(selected);

  if (select) {
    select.onchange = () => choose(select.value);
    root.addEventListener(
      "click",
      (event) => {
        const tile = event.target.closest("[data-follow-slug]");

        if (tile) toggle(tile.dataset.followSlug, tile);
      },
      { signal },
    );
  }

  function choose(slug) {
    selected = slug;

    if (!watching && (select || slug)) {
      watching = true;
      watchAccount(load, signal);
    }

    updateControls();
  }

  function refresh() {
    if (account) load(account);
  }

  if (select) choose("");

  return { choose, refresh, updateButton };
}
