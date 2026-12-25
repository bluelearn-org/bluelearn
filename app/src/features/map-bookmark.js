import { sameWork } from "../data/shelf.js";
import { passNotice } from "../primitives/notice.js";

export function bindMapBookmark(ctx, button, item, placement) {
  const { signal } = ctx;
  const world = item.slug === "world";
  const label = world ? "Map" : "Path";

  function unavailable() {
    if (!ctx.shelfUnavailable) return false;

    button.disabled = true;
    button.title = "Library unavailable. Reload to check your account before saving.";
    button.setAttribute("aria-label", button.title);
    button.removeAttribute("aria-pressed");

    return true;
  }

  function mark(saved) {
    const action = world
      ? saved
        ? "Remove bookmark"
        : "Bookmark map"
      : saved
        ? "Remove saved path"
        : "Save path";
    button.title = `${action} · ${ctx.shelfLabel}`;
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", String(saved));
  }

  const current = () => ({ kind: "map", ...item, ...placement() });

  function refresh() {
    if (unavailable()) return;

    const target = current();
    mark(ctx.saved.some((entry) => sameWork(entry, target)));
  }

  async function save() {
    if (unavailable()) return;

    button.disabled = true;

    try {
      const saved = await ctx.toggleSave(current());

      if (signal.aborted || saved === undefined) return;

      refresh();
      passNotice(
        saved ? `${label} saved to your library` : `${label} removed from your library`,
        "success",
      );
    } finally {
      if (!signal.aborted && !unavailable()) button.disabled = false;
    }
  }

  button.addEventListener("click", save, { signal });

  if (!world) refresh();

  return refresh;
}
