import { attachShelf, sameWork } from "./shelf.js";

export function browserStorage(notify) {
  function readLocal(key, blocked = null) {
    try {
      return localStorage.getItem(`bp:${key}`);
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;

      notify("This browser blocked access to local data.");

      return blocked;
    }
  }

  function writeLocal(key, value) {
    try {
      localStorage.setItem(`bp:${key}`, value);
      return true;
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;

      notify(
        "Not saved. Check browser storage permissions and available space.",
      );
      return false;
    }
  }

  // Only a missing key means an empty list. Never overwrite data this tab
  // cannot read, even when the user next opens a guide.
  function storedList(key) {
    const raw = readLocal(key, false);

    if (raw === false) return null;
    if (raw === null) return [];

    try {
      const list = JSON.parse(raw);

      if (
        Array.isArray(list) &&
        list.every(
          (item) =>
            typeof item?.slug === "string" &&
            (key === "history" || item.kind === "guide" || item.kind === "map"),
        )
      )
        return list;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }

    notify(
      "Couldn’t read this browser’s library or history. The original data is still in this browser.",
    );

    return null;
  }

  function readList(key) {
    return storedList(key) ?? [];
  }

  function changed() {
    notify(
      "This browser’s library or history changed in another tab. Reload the page.",
    );

    return false;
  }

  function save(ctx, item) {
    const saved = storedList("saved");

    if (!saved) return;

    const index = saved.findIndex((entry) => sameWork(entry, item));
    const expected = ctx.saved.find((entry) => sameWork(entry, item));

    if (JSON.stringify(expected) !== JSON.stringify(saved[index])) {
      changed();
      return;
    }

    if (index < 0) saved.unshift(item);
    else saved.splice(index, 1);

    if (!writeLocal("saved", JSON.stringify(saved))) return;

    ctx.saved = saved;

    return index < 0;
  }

  function rememberHistory() {
    const setting = readLocal("rememberHistory", "false");

    return setting === null || setting === "true";
  }

  function visit(item) {
    if (!rememberHistory()) return;

    const history = storedList("history");

    if (!history) return;

    const recent = history.filter((entry) => !sameWork(entry, item));
    recent.unshift({ ...item, at: Date.now() });
    writeLocal("history", JSON.stringify(recent.slice(0, 100)));
  }

  function device(ctx) {
    ctx.saved = readList("saved");
    ctx.history = readList("history");
    ctx.rememberHistory = rememberHistory();
    ctx.toggleSave = (item) => save(ctx, item);
    ctx.visit = visit;
    ctx.setRememberHistory = (enabled) => {
      if (!writeLocal("rememberHistory", String(enabled))) return false;

      ctx.rememberHistory = enabled;

      return true;
    };
    ctx.forgetHistory = (item) => {
      const current = storedList("history");

      if (!current) return false;
      if (JSON.stringify(current) !== JSON.stringify(ctx.history))
        return changed();

      const next = item ? ctx.history.filter((entry) => entry !== item) : [];

      if (!writeLocal("history", JSON.stringify(next))) return false;

      ctx.history = next;

      return true;
    };
  }

  return {
    readLocal,
    writeLocal,
    readList,
    save,
    rememberHistory,
    visit,
    attachShelf: (ctx, reset) => attachShelf(ctx, reset, device, notify),
  };
}
