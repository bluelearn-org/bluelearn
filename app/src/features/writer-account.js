import { href } from "../../shared.js";
import { accountRequest, getAccount, watchAccount } from "../data/account.js";
import { draftImages, uploadImages } from "../data/images.js";
import { setNotice } from "../primitives/notice.js";
import { openSignIn } from "./account-dialog.js";
import { referencedImages } from "./draftImages.js";

export const accountLink = (page, id) => href(page, "", { account: id });

// Holds the text that the account did not accept, so a reload cannot lose it.
// It stays in this tab and names its owner. Nobody else gets it back.
const unsaved = {
  key: (id) => `bp:unsaved:${id}`,

  read(id) {
    try {
      return JSON.parse(sessionStorage.getItem(this.key(id)));
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
    }
  },

  // enough: a tab holds about 5 MB. Without room for the new images, their
  // text still fits. Move the copy to IndexedDB if writers lose images here.
  keep(owner, version, draft, images) {
    for (const kept of [images, {}])
      try {
        const copy = { owner, version, draft: { ...draft, images: kept } };
        sessionStorage.setItem(this.key(draft.id), JSON.stringify(copy));
        return;
      } catch (error) {
        if (!(error instanceof DOMException)) throw error;
      }
  },

  drop(id) {
    try {
      sessionStorage.removeItem(this.key(id));
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
    }
  },
};

// A device draft can carry a private note and its map. Only public source
// context travels with the manuscript, never the whole local record.
function publicSource(source) {
  if (source?.kind === "guide") {
    const { kind, slug, variant, title, author, local } = source;
    return { kind, slug, variant, title, author, local };
  }

  if (source?.kind === "request") {
    const { kind, id, title, summary } = source;
    return { kind, id, title, summary };
  }
}

function manuscript(draft, images) {
  const {
    title,
    summary,
    body,
    tags,
    tagsEdited,
    placement,
    summarySuggested,
  } = draft;
  let choice;

  if (placement) {
    const { mode, first, second, variant, suggested } = placement;
    choice = { mode, first, second, variant, suggested };
  }

  return {
    title,
    summary,
    body,
    details: {
      images: Object.keys(images ?? {}),
      tags: tags?.map(({ slug, name }) => ({ slug, name })),
      tagsEdited,
      placement: choice,
      summarySuggested,
      source: publicSource(draft.source),
    },
  };
}

export function offerAccountCopy({ root, signal }, draft, images, save) {
  const button = root.querySelector("[data-account-save]");
  const label = button.querySelector("span");
  const notice = root.querySelector("[data-account-copy]");
  const confirm = notice.querySelector("[data-confirm-copy]");
  const cancel = notice.querySelector("[data-cancel-copy]");
  const link = notice.querySelector("a");
  let target;
  let upload;

  function reset() {
    upload?.abort();
    upload = target = null;
    button.disabled = false;
    label.textContent = "Save to my account";
    confirm.hidden = cancel.hidden = link.hidden = true;
    link.removeAttribute("href");
    setNotice(notice, "");
  }

  watchAccount((user) => {
    if (!target || user?.id === target.id) return;

    const sending = !!upload;
    reset();

    if (sending)
      setNotice(
        notice,
        "Account changed. Check Drafts before saving another copy.",
        "warning",
      );
  }, signal);
  window.addEventListener("pagehide", reset, { signal });
  cancel.onclick = () => {
    reset();
    button.focus();
  };

  button.onclick = async () => {
    reset();
    button.disabled = true;
    label.textContent = "Checking account…";
    let user;

    try {
      user = await getAccount();
    } catch (error) {
      if (!signal.aborted) {
        reset();
        setNotice(notice, error.message, "error");
      }

      return;
    }

    if (signal.aborted) return;

    user ??= await openSignIn();

    if (signal.aborted) return;

    reset();

    if (!user) return;

    target = user;
    const privateNote =
      draft.source?.kind === "note" ? " Your private note is not copied." : "";
    setNotice(
      notice,
      `Save a copy to @${user.username}? The original stays on this device.${privateNote}`,
      "info",
    );
    confirm.hidden = cancel.hidden = false;
    confirm.focus();
  };

  confirm.onclick = async () => {
    save();
    upload = new AbortController();
    const pending = AbortSignal.any([signal, upload.signal]);
    confirm.hidden = cancel.hidden = true;
    button.disabled = true;
    label.textContent = "Saving a copy…";
    setNotice(notice, `Saving to @${target.username}…`);
    const used = referencedImages(draft.body, images);
    const options = { signal: pending, userId: target.id };
    let result;

    try {
      await uploadImages(used, new Set(), options);
      result = await accountRequest("/drafts", {
        ...options,
        method: "POST",
        body: manuscript(draft, used),
      });
    } catch (error) {
      if (!pending.aborted) {
        reset();
        setNotice(notice, error.message, "error");
      }

      return;
    }

    if (pending.aborted) return;

    upload = null;
    button.disabled = false;
    label.textContent = "Save another copy";
    link.href = accountLink(
      root.querySelector(".bpw-check") ? "check" : "write",
      result.id,
    );
    link.hidden = false;
    setNotice(
      notice,
      `Copy saved to @${target.username}. You’re still editing the device draft.`,
      "success",
    );
  };
}

export function mountAccountWriter({ page, params, root, signal }, start) {
  const id = params.get("account");
  const template = document
    .getElementById(`${page}-template`)
    .content.querySelector(".bpw-gate");
  let owner;
  let session;
  let editor;
  let hidden;

  function gate(text, tone = "info", action) {
    const panel = template.content.cloneNode(true);
    setNotice(panel.querySelector(".notice"), text, tone);
    const button = panel.querySelector("button");

    if (action) {
      button.hidden = false;
      button.textContent = action;
      button.onclick =
        action === "Sign in" ? openSignIn : () => location.reload();
    }

    root.replaceChildren(panel);
  }

  function signedOut() {
    const kept = unsaved.read(id) || hidden;
    gate(
      kept
        ? "Sign in to open this account draft. Your unsaved changes are kept in this tab."
        : "Sign in to open this account draft.",
      "info",
      "Sign in",
    );
  }

  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) {
    gate("This account draft link is not valid.", "error");
    return;
  }

  if (new URLSearchParams(location.search).get("account") !== id) return;

  const url = accountLink(page, id);

  if (location.pathname + location.search + location.hash !== url)
    history.replaceState(history.state, "", url);

  // Leave no editor, preview, form state or live request in a cached page.
  const lifetime = new AbortController();
  const active = AbortSignal.any([signal, lifetime.signal]);
  window.addEventListener(
    "pagehide",
    () => {
      lifetime.abort();
      root.replaceChildren();
    },
    { signal },
  );
  window.addEventListener(
    "pageshow",
    (event) => {
      if (event.persisted) location.reload();
    },
    { signal },
  );

  gate("Opening account draft…");
  watchAccount(async (user, error) => {
    if (user && owner === user.id) {
      if (hidden) root.replaceChildren(hidden);

      hidden = null;
      return;
    }

    // The open editor holds the only copy of the unsaved text. It stays on
    // the page while nobody is signed in, and out of sight of anybody else.
    if (editor?.unsaved()) {
      if (user && !hidden) {
        hidden = document.createDocumentFragment();
        hidden.append(...root.childNodes);
      }
      if (user)
        gate(
          "This draft belongs to another account. Its unsaved changes stay in this tab until that person signs in again.",
          "warning",
        );
      else if (hidden) signedOut();

      return;
    }

    session?.abort();
    owner = user?.id;
    editor = hidden = null;

    if (error) return gate(error.message, "error", "Try again");
    if (!user) return signedOut();

    gate("Opening account draft…");
    session = new AbortController();
    const current = AbortSignal.any([active, session.signal]);
    const options = { userId: user.id, signal: current };
    let record;
    let images;

    try {
      record = await accountRequest(`/drafts/${id}`, options);
      images = await draftImages(id, record.details.images, options);
    } catch (failure) {
      if (!current.aborted)
        gate(
          failure.message,
          "error",
          failure.status === 404 ? null : "Try again",
        );

      return;
    }

    if (current.aborted) return;

    const { tags, tagsEdited, placement, summarySuggested, source } =
      record.details;
    const account = {
      user,
      signal: current,
      version: record.version,
      stored: Object.keys(images),
      restored: false,
      draft: {
        id,
        title: record.title ?? "",
        summary: record.summary ?? "",
        body: record.body ?? "",
        images,
        tags,
        tagsEdited,
        placement,
        summarySuggested,
        source: publicSource(source),
      },
    };
    const copy = unsaved.read(id);

    // The copy keeps the version that it started from. The first save then
    // finds out whether the draft changed elsewhere in the meantime.
    if (copy?.owner === user.id) {
      account.restored = true;
      account.version = copy.version;
      account.draft = {
        ...copy.draft,
        images: { ...images, ...copy.draft.images },
      };
    }

    editor = start(account);
  }, active);
}

export function accountAutosave(
  root,
  { user, signal, draft, version: revision, stored: linked, restored },
  images,
) {
  const status = root.querySelector(".bpw-status");
  const button = root.querySelector("[data-account-save]");
  const label = button.querySelector("span");
  const notice = root.querySelector("[data-draft-message]");
  const saved = `Saved to @${user.username}`;
  const uploaded = new Set(linked);
  let version = 0;
  let stored = 0;
  let timer;
  let pending;
  let failed = false;
  let stale = false;
  let signedIn = true;
  let abandoned = false;

  const dirty = () => version !== stored;
  const unsent = () => dirty() && !abandoned;
  status.textContent = saved;
  label.textContent = "Save changes";
  button.disabled = true;
  button.onclick = retry;
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      keep();
    },
    { once: true },
  );
  // A phone can drop a page in the background without any other event.
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) keep();
    },
    { signal },
  );
  document.addEventListener(
    "bluelearn:before-sign-out",
    (event) => {
      if (!signedIn || !dirty()) return;

      if (!window.confirm("Sign out and lose your unsaved changes?")) {
        event.preventDefault();
        return;
      }

      abandoned = true;
      unsaved.drop(draft.id);
    },
    { signal },
  );
  watchAccount((now) => {
    const back = !signedIn && now?.id === user.id;
    signedIn = now?.id === user.id;

    // A stale draft cannot be saved again, so its own notice stays.
    if (stale) return;
    if (back) retry();
    else if (!signedIn && unsent()) showSignedOut();
  }, signal);

  // While a request runs, the account may still accept the text. A copy of it
  // would then come back as a false conflict.
  function keep() {
    if (!failed || stale || !unsent()) return;

    const used = referencedImages(draft.body, images) ?? {};
    const added = Object.entries(used).filter(
      ([name]) => !linked.includes(name),
    );
    unsaved.keep(user.id, revision, draft, Object.fromEntries(added));
  }

  function showSignedOut() {
    failed = true;
    clearTimeout(timer);
    status.textContent = `Not saved · @${user.username}`;
    label.textContent = "Sign in to save";
    button.disabled = false;
    setNotice(
      notice,
      "You’re signed out. Your changes are still here. Sign in again to save them, or export them.",
      "warning",
    );
  }

  async function signInAgain() {
    try {
      if (!(await getAccount())) await openSignIn();
    } catch (error) {
      if (!signal.aborted) setNotice(notice, error.message, "error");
    }
  }

  function retry() {
    if (!signedIn) return signInAgain();

    failed = false;

    return flush();
  }

  function change() {
    version++;
    abandoned = false;

    if (failed || stale || pending) return;

    status.textContent = `Unsaved changes · @${user.username}`;
    button.disabled = false;
    clearTimeout(timer);
    timer = setTimeout(flush, 700);
  }

  // Serialize snapshots: edits made during a PATCH use its returned version,
  // not the version we just replaced.
  async function write() {
    button.disabled = true;
    status.textContent = `Saving to @${user.username}…`;

    try {
      while (dirty()) {
        const snapshot = version;
        const used = referencedImages(draft.body, images);
        const body = { ...manuscript(draft, used), version: revision };
        const options = { userId: user.id, signal };
        await uploadImages(used, uploaded, options);
        const result = await accountRequest(`/drafts/${draft.id}`, {
          ...options,
          method: "PATCH",
          body,
        });

        if (signal.aborted) return false;

        stored = snapshot;
        revision = result.version;
        linked = Object.keys(used ?? {});
        unsaved.drop(draft.id);
      }

      label.textContent = "Save changes";
      status.textContent = saved;
      setNotice(notice, "");

      return true;
    } catch (error) {
      if (signal.aborted) return false;

      if (!signedIn) {
        showSignedOut();
        return false;
      }

      failed = true;
      stale = error.status === 409;

      if (stale) unsaved.drop(draft.id);

      status.textContent = `Not saved · @${user.username}`;
      button.hidden = stale;
      button.disabled = false;
      label.textContent = "Retry save";
      setNotice(
        notice,
        stale
          ? "This draft changed elsewhere. Export your edits before opening the latest version from Drafts."
          : `${error.message} Your changes are still here. Export before leaving.`,
        "error",
      );

      return false;
    } finally {
      pending = null;
    }
  }

  function flush() {
    if (signal.aborted || failed || stale) return false;
    if (!dirty()) return true;

    clearTimeout(timer);

    return (pending ??= write());
  }

  if (restored) change();

  return {
    dirty,
    unsaved: unsent,
    change,
    flush,
    retry,
    revision: () => (dirty() ? null : revision),
  };
}
