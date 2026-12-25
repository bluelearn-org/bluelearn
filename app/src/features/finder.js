import { setNotice } from "../primitives/notice.js";
import { catalogueSearch } from "./catalogue-search.js";
import { bindSearch, search } from "./search.js";
import { href } from "../../shared.js";

export function mountFinder({ dialog, quick, loadCatalogue }) {
  const input = dialog.querySelector("input");
  const results = dialog.querySelector(".search-finder-results");
  const status = dialog.querySelector(".notice");

  let opening;

  function cancelLoad() {
    const previous = opening;
    opening = undefined;
    previous?.abort();
  }

  function close() {
    cancelLoad();
    dialog.close();
  }

  quick.onclick = async () => {
    if (dialog.open) return;

    cancelLoad();
    const current = new AbortController();
    const { signal } = current;
    let catalogue;
    opening = current;
    input.value = "";
    setNotice(status, "Loading suggestions…", "info");
    dialog.showModal();
    input.focus();

    const binding = bindSearch({
      input,
      signal,
      source: () => catalogue?.candidates() ?? [],
      onInput: (q) => catalogue?.load(q),
      list: results,
      inline: true,
      limit: 10,
      allResults: (q) => href("explore", "", { q }),
    });
    let lists;

    try {
      lists = await loadCatalogue(signal);
    } catch {
      if (!signal.aborted)
        setNotice(
          status,
          "Couldn’t load suggestions. Reopen search to try again.",
          "error",
        );

      return;
    }

    if (signal.aborted) return;

    catalogue = catalogueSearch(lists, binding.refresh);
    catalogue.load(input.value.trim());
    setNotice(status, "");
    binding.refresh();
  };

  dialog.querySelector("button").onclick = close;
  dialog.querySelector("form").onsubmit = (event) => {
    search(event);

    if (!dialog.open) cancelLoad();
  };
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("close", () => {
    // A queued close event can arrive after a new opening.
    if (!dialog.open) cancelLoad();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target.closest("a") || event.target === dialog) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;

    if (
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "k" &&
      !document.querySelector("dialog[open]")
    ) {
      event.preventDefault();
      quick.click();
    }
  });

  return { close };
}
