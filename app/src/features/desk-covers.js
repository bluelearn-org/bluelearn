import { preview, watchMedia } from "../../previews.js";

export function deskCovers(ctx, surface) {
  const guides = new Map(ctx.guides.map((guide) => [guide.slug, guide]));
  const refreshMedia = import.meta.env.BLUEPRINT_LIVE
    ? watchMedia(ctx, surface)
    : null;

  function guideFor(n) {
    // A saved alternate carries the main guide's slug, not its media or summary.
    return n.kind === "guide" && !n.variant && !n.local && !n.edition
      ? guides.get(n.slug)
      : undefined;
  }

  return {
    decorate(card, n) {
      card.dataset.kind = n.kind;

      if (n.kind !== "guide") return;

      const guide = guideFor(n);
      const badge = card.querySelector(".dp-node-kind");

      card.title = n.title;
      badge.insertAdjacentHTML(
        "afterend",
        preview(guide ?? { title: n.title }),
      );

      if (guide?.duration_minutes && card.dataset.light !== "branch") {
        const duration = document.createElement("span");
        duration.className = "dp-node-duration";
        duration.textContent = `${guide.duration_minutes} min`;
        badge.insertBefore(
          duration,
          badge.classList.contains("dp-handle") ? badge.lastElementChild : null,
        );
      }
    },

    refresh() {
      refreshMedia?.();
    },

    inspect(content, n) {
      const summary = guideFor(n)?.summary?.trim();

      if (!summary) return;

      const lead = content.querySelector(".dp-guide-summary");
      lead.textContent = summary;
      lead.hidden = false;
    },
  };
}
