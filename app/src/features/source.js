// Explore and the world map can show the verified catalogue or the Community
// guides. The address holds the choice. Without one, the source is verified.
export function sourceOf(page, id, params) {
  if (page !== "explore" && !(page === "map" && id === "world")) return;
  if (params.get("source") === "community") return "community";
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
