import { render } from "../../personal.js";
import { href } from "../../shared.js";
import {
  accountRequest,
  profileChanged,
  watchAccount,
} from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";
import { mountAccountSecurity } from "./account-security.js";
import { mountTypography } from "./typography.js";

export function renderSettings(ctx) {
  const { root, params, signal } = ctx;
  const welcome = params.get("welcome") === "1";

  if (welcome) {
    const template = document.getElementById("welcome-template");
    root.append(template.content.cloneNode(true));
  } else {
    render(ctx);
    mountTypography(root, signal);
    mountAccountSecurity(root, signal);
  }

  const gate = root.querySelector("[data-profile-gate]");
  const signIn = gate.querySelector("button");
  const member = root.querySelector("[data-member]");
  const content = root.querySelector("[data-profile-content]");
  let session;
  let ownerId;

  function clear() {
    session?.abort();
    content.replaceChildren();
  }

  signal.addEventListener("abort", clear, { once: true });
  watchAccount((user, error) => {
    if (user && user.id === ownerId) {
      const label = root.querySelector("[data-history-label]");

      if (label && !ctx.shelfDevice)
        label.textContent = `Remember reading history for @${user.username}`;

      return;
    }

    ownerId = user?.id;
    clear();

    if (!user) {
      signIn.hidden = false;
      signIn.textContent = error ? "Try again" : "Sign in";
      signIn.onclick = error ? () => location.reload() : openSignIn;
      setNotice(
        gate,
        error?.message ||
          (welcome
            ? "Sign in to finish setting up your account."
            : "Sign in to manage your profile and account."),
        error ? "error" : "info",
      );
      return;
    }

    setNotice(gate, "");
    session = new AbortController();
    const owner = { userId: user.id, signal: session.signal };
    content.append(member.content.cloneNode(true));
    mountBirthDate(
      content.querySelector("[data-age]"),
      owner,
      welcome,
      params.get("section") === "age",
    );

    if (!welcome) {
      mountProfile(content.querySelector("[data-overview]"), owner);
      mountActivity(content.querySelector("[data-activity]"), owner);
    }
  }, signal);
}

function mountProfile(panel, owner) {
  const summary = panel.querySelector("[data-summary]");
  const loading = panel.querySelector("[data-load]");
  const retry = loading.querySelector("button");
  const edit = panel.querySelector("[data-edit]");
  const form = edit.querySelector("form");
  const { username, display_name, bio } = form.elements;
  const submit = form.querySelector('[type="submit"]');
  const status = form.querySelector("[data-save]");
  const reload = status.querySelector("button");
  let profile;

  function populate() {
    username.value = profile.username;
    display_name.value = profile.display_name ?? "";
    bio.value = profile.bio ?? "";
    submit.disabled = true;
    reload.hidden = true;
    setNotice(status, "");
  }

  function show(saved) {
    profile = saved;
    populate();
    panel.querySelector("[data-name]").textContent =
      profile.display_name || profile.username;
    panel.querySelector("[data-member-since]").textContent =
      `@${profile.username} · Joined ${new Date(profile.created_at).toLocaleDateString()}`;
    const about = panel.querySelector("[data-bio]");
    about.hidden = !profile.bio;
    about.textContent = profile.bio;
    panel.querySelector("[data-community]").href = href("community", "", {
      author: profile.username,
    });
    panel.querySelector("[data-catalogue]").href = href("explore", "", {
      local: 1,
      author: profile.username,
    });
    summary.hidden = false;
  }

  async function load() {
    retry.hidden = true;
    setNotice(loading, "Loading your profile…", "info");

    try {
      const { profile, roles, stats } = await accountRequest("/profile", owner);

      if (owner.signal.aborted) return;

      show(profile);
      const badges = panel.querySelector("[data-roles]");
      badges.hidden = !roles.length;
      badges.textContent = `Active roles: ${roles.join(", ")}`;
      for (const value of panel.querySelectorAll("[data-stat]"))
        value.textContent = stats[value.dataset.stat].toLocaleString();
      setNotice(loading, "");
    } catch (error) {
      if (owner.signal.aborted) return;

      retry.hidden = false;
      setNotice(loading, error.message, "error");
    }
  }

  function changes() {
    const body = {};

    for (const field of [username, display_name, bio]) {
      if (field.value !== (profile[field.name] ?? ""))
        body[field.name] = field.value || null;
    }

    return body;
  }

  retry.onclick = load;
  reload.onclick = () => {
    summary.hidden = true;
    load();
  };
  form.oninput = () => {
    if (!reload.hidden) return;

    setNotice(status, "");
    submit.disabled = !Object.keys(changes()).length;
  };

  const cancel = form.querySelector("[data-cancel]");
  cancel.onclick = () => {
    populate();
    edit.open = false;
    edit.querySelector("summary").focus();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();

    if (submit.disabled) return;

    const body = { ...changes(), expected_updated_at: profile.updated_at };
    const fromButton = document.activeElement === submit;
    submit.disabled = cancel.disabled = true;
    username.readOnly = display_name.readOnly = bio.readOnly = true;
    setNotice(status, "Saving profile…", "info");

    try {
      const saved = await accountRequest("/profile", {
        ...owner,
        method: "PATCH",
        body,
      });

      if (owner.signal.aborted) return;

      show(saved);

      setNotice(status, "Profile saved.", "success");

      if ("username" in body || "display_name" in body) profileChanged();
    } catch (error) {
      if (owner.signal.aborted) return;

      const stale = error.status === 412;
      reload.hidden = !stale;
      submit.disabled = stale;
      setNotice(
        status,
        stale
          ? "Your profile changed elsewhere. Copy any edits before you load the saved profile."
          : error.status === 409
            ? "That username is taken. Choose another."
            : error.message,
        "error",
      );
    } finally {
      cancel.disabled = false;
      username.readOnly = display_name.readOnly = bio.readOnly = false;

      if (!owner.signal.aborted) {
        if (fromButton && document.activeElement === document.body) {
          const target = !reload.hidden ? reload : submit.disabled ? cancel : submit;
          target.focus({ preventScroll: true });
        }

        status.scrollIntoView({ block: "nearest" });
      }
    }
  };
  load();
}

function mountBirthDate(panel, owner, welcome, focus) {
  const path = "/profile/date-of-birth";
  const notice = panel.querySelector(".notice");
  const retry = notice.querySelector("button");
  const form = panel.querySelector("form");
  const field = form.elements.date_of_birth;
  const submit = form.querySelector('[type="submit"]');
  const clear = form.querySelector("[data-clear]");
  let saved;

  function update() {
    clear.hidden = !field.value;
    submit.disabled = !welcome && field.value === (saved.date_of_birth ?? "");
    setNotice(notice, "");
  }

  async function load() {
    retry.hidden = true;
    setNotice(notice, "Loading your date of birth…", "info");
    try {
      saved = await accountRequest(path, owner);

      if (owner.signal.aborted) return;

      form.hidden = false;
      field.max = new Date().toISOString().slice(0, 10);
      field.value = saved.date_of_birth ?? "";
      update();

      if (focus) field.focus();
    } catch (error) {
      if (owner.signal.aborted) return;

      setNotice(notice, error.message, "error");
      retry.hidden = false;
    }
  }

  retry.onclick = load;
  field.oninput = update;
  clear.onclick = () => {
    field.value = "";
    update();
    field.focus();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();

    if (submit.disabled) return;

    const date = field.value || null;

    if (welcome && date === saved.date_of_birth) {
      location.replace("/");
      return;
    }

    const hadFocus = form.contains(document.activeElement);
    field.disabled = submit.disabled = clear.disabled = true;
    setNotice(notice, "Saving…", "info");
    try {
      saved = await accountRequest(path, {
        ...owner,
        method: "PATCH",
        body: { date_of_birth: date, expected_updated_at: saved.updated_at },
      });

      if (owner.signal.aborted) return;
      if (welcome) {
        location.replace("/");
        return;
      }

      setNotice(
        notice,
        date ? "Date of birth saved." : "Date of birth removed.",
        "success",
      );
    } catch (error) {
      if (owner.signal.aborted) return;

      if (error.status === 412) {
        form.hidden = true;
        retry.hidden = false;
        retry.textContent = "Load saved date";
        setNotice(
          notice,
          "The saved date changed elsewhere. Load it before editing again.",
          "error",
        );
      } else {
        submit.disabled = false;
        setNotice(
          notice,
          error.status === 422
            ? "Enter a valid date of birth that is not in the future."
            : error.message,
          "error",
        );
      }
    } finally {
      field.disabled = clear.disabled = false;

      if (!owner.signal.aborted && hadFocus && document.activeElement === document.body) {
        const target = form.hidden ? retry : field;
        target.focus({ preventScroll: true });
        notice.scrollIntoView({ block: "nearest" });
      }
    }
  };

  if (focus || welcome) {
    panel.open = true;
    load();
  } else panel.addEventListener("toggle", load, { once: true });
}

function activityLink(item) {
  switch (item.kind) {
    case "edition":
    case "verification":
      return href("community", "", { edition: item.id });
    case "map":
      return href("maps", "", { account: item.id });
    case "guide":
      if (item.status === "draft")
        return href("write", "", { account: item.id });
      if (item.base_slug && item.variant)
        return href("guide", item.base_slug, {
          variant: item.variant,
          local: 1,
        });
  }
}

function mountActivity(panel, owner) {
  const notice = panel.querySelector(".notice");
  const list = panel.querySelector("ol");
  const more = panel.querySelector("button");
  let cursor = "";

  async function load() {
    more.disabled = true;
    setNotice(notice, "Loading activity…", "info");
    try {
      const page = await accountRequest(`/profile/activity${cursor}`, owner);

      if (owner.signal.aborted) return;

      for (const item of page.items) {
        const row = document.createElement("li");
        const meta = document.createElement("span");
        meta.textContent = `${new Date(item.at).toLocaleDateString()} · ${item.kind} · ${item.status}`;
        const url = activityLink(item);
        const title = document.createElement(url ? "a" : "p");
        title.textContent = item.title || "Untitled";

        if (url) {
          title.className = "text-link";
          title.href = url;
        }
        row.append(meta, title);
        list.append(row);
      }

      more.hidden = !page.more;

      if (page.more) {
        const { at, id, kind } = page.items.at(-1);
        cursor = `?${new URLSearchParams({ before: at, id, kind })}`;
        more.textContent = "Show more";
      }
      setNotice(
        notice,
        list.childElementCount ? "" : "No account activity yet.",
      );
    } catch (error) {
      if (owner.signal.aborted) return;

      setNotice(notice, error.message, "error");
      more.hidden = false;
      more.textContent = "Try again";
    } finally {
      more.disabled = false;
    }
  }

  more.onclick = load;
  panel.addEventListener("toggle", load, { once: true });
}
