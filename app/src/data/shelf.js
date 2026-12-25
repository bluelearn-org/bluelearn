import { accountRequest, getAccount, watchAccount } from "./account.js";

const pages = new Set([
  "home",
  "teacher",
  "guide",
  "community",
  "map",
  "library",
  "history",
  "settings",
]);
const catalogue = new URLSearchParams({
  catalogue: import.meta.env.BLUEPRINT_LIVE ? "live" : "seeded",
});
const changedOwner = new WeakSet();
const pending = new Map();

export function sameWork(a, b) {
  const kind = a.kind || "guide";

  if (kind !== (b.kind || "guide") || a.slug !== b.slug) return false;
  if (kind === "map") {
    if (a.slug !== "world") return true;
    if ((a.route || "") !== (b.route || "")) return false;
    if (a.node || b.node)
      return a.node === b.node && (a.variant || "") === (b.variant || "");

    return (
      (a.planet || "") === (b.planet || "") &&
      (a.island || "") === (b.island || "")
    );
  }

  return (
    (a.variant || "") === (b.variant || "") &&
    (a.local || "") === (b.local || "") &&
    (a.edition || "") === (b.edition || "")
  );
}

// The bookmark carries a public reference, not a device record or its metadata.
function reference(item) {
  const work = {
    kind: item.kind || "guide",
    slug: item.slug,
    title: item.title,
  };

  for (const key of [
    "author",
    "variant",
    "local",
    "edition",
    "path",
    "node",
    "view",
    "focus",
    "route",
    "planet",
    "island",
  ]) {
    if (item[key]) work[key] = item[key];
  }

  return work;
}

// The account sends no title for work that it cannot open, or for a mature
// guide. Every list still needs a name for the row.
function entry({ item, id, at, available }) {
  const noun = item.kind === "map" ? "path" : "guide";
  const title =
    item.title || `${available === false ? "Unavailable" : "Mature"} ${noun}`;

  return { ...item, title, entryId: id, at };
}

function explain(error) {
  if (error.status === 409)
    return "Your library or history changed. Reload the page before trying again.";
  if (error.status === 400 || error.status === 422)
    return "Bluelearn couldn’t save this reference. Reopen the guide or path and try again.";

  return error.message;
}

async function accountShelf(ctx, userId, notify) {
  const { signal } = ctx;
  const request = (path, options) =>
    accountRequest(`/shelf${path}?${catalogue}`, { userId, ...options });

  // A fast navigation to History can overtake the visit from the previous page.
  await pending.get(userId);
  signal.throwIfAborted();
  const shelf = await request("", { signal });
  signal.throwIfAborted();
  ctx.saved = shelf.saved.map(entry);
  ctx.history = shelf.history.map(entry);
  ctx.rememberHistory = shelf.rememberHistory;

  function write(path, method, body) {
    // Page navigation must not cancel an explicit save. The session and
    // expected account are checked again on every request.
    const task = request(path, { method, body });
    const settled = Promise.allSettled([pending.get(userId), task]);
    pending.set(userId, settled);
    settled.then(() => {
      if (pending.get(userId) === settled) pending.delete(userId);
    });

    return task;
  }

  let changing = false;

  async function change(run) {
    if (signal.aborted || changing) return;

    changing = true;
    try {
      return await run();
    } catch (error) {
      if (!signal.aborted) notify(explain(error));
    } finally {
      changing = false;
    }
  }

  ctx.toggleSave = (item) =>
    change(async () => {
      const index = ctx.saved.findIndex((saved) => sameWork(saved, item));

      if (index >= 0) {
        await write("", "DELETE", { id: ctx.saved[index].entryId });
        ctx.saved.splice(index, 1);

        return false;
      }

      const work = reference(item);
      const entryId = await write("", "PUT", work);
      ctx.saved.unshift({ ...work, entryId });

      return true;
    });

  ctx.setRememberHistory = (enabled) =>
    change(async () => {
      shelf.epoch = await write("/preference", "PUT", {
        enabled,
        epoch: shelf.epoch,
      });
      ctx.rememberHistory = enabled;

      return true;
    });

  ctx.forgetHistory = (item) =>
    change(async () => {
      const action = item
        ? { action: "remove", id: item.entryId }
        : { action: "clear" };
      [shelf.version, shelf.epoch] = await write("/history", "DELETE", {
        ...action,
        version: shelf.version,
      });
      ctx.history = item ? ctx.history.filter((visit) => visit !== item) : [];

      return true;
    });

  ctx.visit = async (item) => {
    if (!ctx.rememberHistory || signal.aborted) return;

    try {
      await write("/history", "PUT", {
        epoch: shelf.epoch,
        item: reference(item),
      });
    } catch (error) {
      if (!signal.aborted)
        notify(`Couldn’t update reading history. ${explain(error)}`);
    }
  };
}

export async function attachShelf(ctx, reset, device, notify) {
  const { page, root, signal } = ctx;
  ctx.saved = [];
  ctx.history = [];

  if (!pages.has(page)) {
    if (page === "maps") device(ctx);

    return !signal.aborted;
  }

  // Changing identity remounts the view, but is not a new read. Never
  // record an open article for the person who next signs in or signs out.
  let user;
  let failure;
  try {
    user = await getAccount();
  } catch (error) {
    failure = error;
  }

  if (signal.aborted) return false;

  watchAccount((current, error) => {
    if (
      current?.id !== user?.id ||
      (page !== "settings" && current?.username !== user?.username) ||
      !!failure !== !!error
    ) {
      changedOwner.add(root);
      reset();
    }
  }, signal);

  if (signal.aborted) return false;

  const browser =
    ["library", "history", "settings"].includes(page) &&
    ctx.params.get("scope") === "browser";
  ctx.shelfAccount = user ? `@${user.username}` : "";
  ctx.shelfDevice = browser || (!user && !failure);
  ctx.shelfLabel = ctx.shelfDevice ? "This browser" : ctx.shelfAccount;

  try {
    if (ctx.shelfDevice) device(ctx);
    else if (failure) throw failure;
    else await accountShelf(ctx, user.id, notify);
  } catch (error) {
    if (signal.aborted) return false;

    const message = `Couldn’t open your library and history. ${explain(error)}`;

    if (page === "library" || page === "history") throw new Error(message);

    ctx.shelfUnavailable = true;
    ctx.shelfLabel ||= "Account unavailable";
    ctx.toggleSave = () => {
      notify(message);
    };
    notify(message);
  }

  const visit = ctx.visit;
  ctx.visit = (item) => {
    if (signal.aborted || changedOwner.has(root) || ctx.shelfUnavailable)
      return;

    return visit(item);
  };

  return !signal.aborted;
}
