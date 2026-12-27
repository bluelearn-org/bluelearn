import { href } from "../../shared.js";
import { accountRequest, getAccount, watchAccount } from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";
import { accountBoard, openAccountBoard } from "./desk-maps.js";
import { guardEdits } from "./guard-edits.js";

const address = (id) => href("maps", "", { account: id });
const errors = {
  400: "Check the map and try again.",
  404: "This map is unavailable. Check your account or go back to My maps.",
  409: "This map changed elsewhere. Reopen it before editing or removing it.",
  413: "This map is too large to save. Reduce it to less than 2 MB.",
  422: "Check the map name and links. Unlink any unavailable drafts before saving.",
};
const message = (error) => errors[error.status] || error.message;

// Discard the previous account's DOM and cancel its requests on identity change.
function watchOwner(signal, render) {
  let session;
  let owner;

  watchAccount((user, error) => {
    if (user && user.id === owner) return;

    session?.abort();
    owner = user?.id;
    session = new AbortController();
    render(user, error, AbortSignal.any([signal, session.signal]));
  }, signal);
}

function gate(section, text, action, run, tone = "info") {
  setNotice(section.querySelector(".notice"), text, tone);
  const button = section.querySelector("[data-retry]");
  button.hidden = !action;
  button.textContent = action || "";
  button.onclick = run || null;
}

function signedIn(section, user, error) {
  if (error) {
    gate(section, error.message, "Try again", () => location.reload(), "error");
  } else if (!user) {
    gate(section, "Sign in to open your account maps.", "Sign in", () => openSignIn());
  }

  return Boolean(user);
}

export function mountAccountMap(ctx, start) {
  const { root, params, signal } = ctx;
  const id = params.get("account");
  const panel = document.getElementById("desk-account-gate").content.cloneNode(true);
  const section = panel.firstElementChild;
  root.replaceChildren(panel);

  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) || ctx.id) {
    gate(section, "This account map link is invalid.", null, null, "error");
    return;
  }

  window.addEventListener("pagehide", () => root.replaceChildren(), { signal });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  }, { signal });

  gate(section, "Opening account map…");
  watchOwner(signal, async (user, error, current) => {
    root.replaceChildren(section);

    if (!signedIn(section, user, error)) return;

    gate(section, "Opening account map…");
    let map;
    try {
      map = await accountRequest(`/boards/${id}`, { userId: user.id, signal: current });
    } catch (failure) {
      if (!current.aborted)
        gate(section, message(failure), failure.status === 404 ? null : "Try again", () => location.reload(), "error");
      return;
    }

    if (current.aborted) return;
    if (!openAccountBoard(map.board)) {
      gate(section, "This map contains an invalid card or link.", null, null, "error");
      return;
    }

    const account = { user, map };

    if (map.board.nodes.some((node) => node.accountDraftId)) {
      try {
        account.drafts = await accountRequest("/drafts", { userId: user.id, signal: current });
      } catch (failure) {
        account.draftError = failure.message;
      }
    }

    if (!current.aborted) start({ ...ctx, id, signal: current }, account);
  });
}

export function accountIndex({ section, signal, dialog, nameMap, removeMap, row }) {
  const list = section.querySelector("ul");
  const heading = section.querySelector("[data-owner]");
  const count = section.querySelector(".dp-count");
  const shared = section.cloneNode(true);
  shared.querySelector("[data-owner]").textContent = "Shared with me";
  shared.hidden = true;
  section.after(shared);

  async function loadShared(options) {
    gate(shared, "Loading shared maps…");
    try {
      const maps = await accountRequest("/shared", options);
      if (options.signal.aborted) return;

      shared.querySelector(".dp-count").textContent = String(maps.length).padStart(2, "0");
      gate(shared, maps.length ? "" : "No maps have been shared with you yet.");
      const records = shared.querySelector("ul");
      for (const map of maps) {
        const record = row(map, href("maps", "", { shared: map.id }), map.count);
        record.querySelector(".dp-actions").remove();
        records.append(record);
      }
    } catch (error) {
      if (!options.signal.aborted)
        gate(shared, message(error), "Try again", () => loadShared(options), "error");
    }
  }

  watchOwner(signal, (user, error, current) => {
    list.replaceChildren();
    count.textContent = "";
    heading.textContent = user ? `@${user.username}` : "My account";
    shared.hidden = !user;
    shared.querySelector("ul").replaceChildren();
    shared.querySelector(".dp-count").textContent = "";

    if (!signedIn(section, user, error)) return;

    const options = { signal: current, userId: user.id };
    loadShared(options);
    let editing;
    current.addEventListener("abort", () => {
      if (editing && dialog.contains(editing)) dialog.close();
    }, { once: true });

    async function change(map, form, name) {
      if (current.aborted) return;

      const submit = form.querySelector('[type="submit"]');

      if (submit.disabled) return;

      submit.disabled = true;
      try {
        await accountRequest(`/boards/${map.id}`, {
          ...options,
          method: name ? "PATCH" : "DELETE",
          body: { version: map.version, name },
        });
      } catch (error) {
        if (current.aborted) return;

        submit.disabled = false;
        if (dialog.contains(form)) setNotice(form.querySelector(".notice"), message(error), "error");
        else gate(section, message(error), "Refresh", load, "error");
        if (error.status === 409 || error.status === 404) load();
        return;
      }

      if (current.aborted) return;
      if (dialog.contains(form)) dialog.close();
      load();
    }

    async function load() {
      list.replaceChildren();
      count.textContent = "";
      gate(section, "Loading account maps…");
      let maps;
      try {
        maps = await accountRequest("/boards", options);
      } catch (error) {
        if (!current.aborted) gate(section, message(error), "Try again", load, "error");
        return;
      }

      if (current.aborted) return;

      count.textContent = String(maps.length).padStart(2, "0");
      gate(section, maps.length ? "" : "Open a map on this device and choose Save to my account.");
      for (const map of maps) {
        const record = row(map, address(map.id), map.count);
        const rename = record.querySelector("[data-rename]");
        const remove = record.querySelector("[data-remove]");
        rename.onclick = () => {
          nameMap(map, null, (form, name) => change(map, form, name));
          editing = dialog.querySelector("form");
        };
        remove.onclick = () => {
          removeMap(map, (form) => change(map, form));
          editing = dialog.querySelector("form");
        };
        list.append(record);
      }
    }

    load();
  });
}

export function offerBoardCopy({ shell, entry, signal, dialog, popup, read }) {
  const button = shell.querySelector("[data-account-map]");
  const notice = shell.querySelector("[data-map-status]");
  let target;
  let form;
  let sending = false;

  watchOwner(signal, (user) => {
    if (form && dialog.contains(form)) dialog.close();
    target = user;
    setNotice(notice, "");
  });

  button.onclick = async () => {
    let user;
    try {
      user = await getAccount();
    } catch (error) {
      if (!signal.aborted) setNotice(notice, error.message, "error");
      return;
    }

    if (signal.aborted) return;
    if (!user) return openSignIn();

    const board = read();
    popup("account-copy", `Save a private copy to @${user.username}?`, {
      prepare(fields) {
        form = fields;
        form.elements.mapName.value = entry.name;
        form.querySelector("[data-draft-warning]").hidden = !board.nodes.some((n) => n.kind === "draft");
      },
      async submit(fields) {
        const name = fields.elements.mapName.value.trim();
        const error = fields.querySelector(".notice");

        if (!name) return setNotice(error, "Give this map a name.");
        if (sending || target?.id !== user.id) return;

        sending = true;
        button.disabled = true;
        fields.querySelector('[type="submit"]').disabled = true;
        setNotice(error, "Saving a private copy…", "info");
        try {
          const saved = await accountRequest("/boards", {
            method: "POST",
            body: { name, board: accountBoard(board) },
            userId: user.id,
            signal,
          });

          if (signal.aborted || target?.id !== user.id) return;

          if (dialog.contains(fields)) dialog.close();
          const link = document.createElement("a");
          link.href = address(saved.id);
          link.textContent = "Open account copy";
          link.className = "text-link";
          const receipt = document.createDocumentFragment();
          receipt.append(`Saved to @${user.username}. You’re still editing the device map. `, link);
          setNotice(notice, receipt, "success");
        } catch (failure) {
          if (signal.aborted || target?.id !== user.id) return;

          setNotice(dialog.contains(fields) ? error : notice, message(failure), "error");
          fields.querySelector('[type="submit"]').disabled = false;
        } finally {
          sending = false;
          button.disabled = false;
        }
      },
    });
  };
}

export function accountEdits({ shell, signal, read, entry, user }) {
  const save = shell.querySelector("[data-account-map]");
  const state = shell.querySelector("[data-map-location]");
  const notice = shell.querySelector("[data-map-status]");
  let version = entry.version;
  let committed = entry.board;
  let saving = false;
  let conflict = false;

  function refresh() {
    const dirty = committed !== read();

    save.disabled = saving || !dirty || conflict;
    save.textContent = saving ? "Saving…" : "Save changes";
    state.textContent = `@${user.username} · ${dirty ? "Unsaved changes" : "Saved"}`;
  }

  guardEdits(signal, () => committed === read());
  refresh();
  save.onclick = async () => {
    const board = read();
    saving = true;
    setNotice(notice, "");
    refresh();

    try {
      const updated = await accountRequest(`/boards/${entry.id}`, {
        method: "PATCH",
        body: { version, board: accountBoard(board, { accountDrafts: true }) },
        userId: user.id,
        signal,
      });

      if (signal.aborted) return;

      version = updated.version;
      committed = board;
    } catch (error) {
      if (signal.aborted) return;

      conflict = error.status === 409 || error.status === 404;
      setNotice(notice, conflict
        ? `${message(error)} Export your changes before leaving this page.`
        : message(error), "error");
    } finally {
      saving = false;
      refresh();
    }
  };

  return { refresh, dirty: () => committed !== read() };
}
