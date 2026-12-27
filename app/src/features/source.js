// Explore can show the verified catalogue or the Community guides. The address
// holds the choice. Without one, the source is verified. Every other screen,
// the world map included, ignores it.
export function sourceOf(page, params) {
  if (page === "explore" && params.get("source") === "community")
    return "community";
}

// `linkTo(source)` gives the address of this screen with the other source.
export function showSources(root, source = "", linkTo) {
  for (const link of root.querySelectorAll("[data-source]")) {
    const own = link.dataset.source;
    link.href = linkTo(own);

    if (own === source) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}
