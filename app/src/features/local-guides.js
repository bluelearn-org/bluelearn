import { publicRequest } from "../data/account.js";
import { guideLink } from "./search.js";

// The local account database and the anonymous catalogue are independent.
// Even a matching slug does not identify the same edition across the two.
export async function renderLocalGuides({ root, signal, params }) {
  const guides = await publicRequest("/reader/guides", { signal });

  if (signal.aborted) return;

  const template = document.getElementById("local-guides");
  root.replaceChildren(template.content.cloneNode(true));

  const search = root.querySelector("input");
  const list = root.querySelector("nav");
  const count = root.querySelector(".catalogue-count");
  const entry = root.querySelector("[data-entry]").content.firstElementChild;
  const author = params.get("author");
  const subject = params.get("subject");
  const clear = root.querySelector("[data-clear-filter]");

  if (author || subject) {
    clear.textContent = "All local guides";
    clear.hidden = false;
    if (author) root.querySelector("h1").textContent = `Guides by @${author}`;
  }

  const rows = [];
  const fragment = document.createDocumentFragment();

  for (const guide of guides) {
    // Someone new can hold the name of a deleted account.
    if (author && !(guide.has_profile && author === guide.author)) continue;
    if (subject) {
      const match = guide.tags.find((tag) => tag.slug === subject);

      if (!match) continue;
      if (!author && !rows.length)
        root.querySelector("h1").textContent = `Local guides · ${match.name}`;
    }

    const row = entry.cloneNode(true);
    row.href = guideLink({ ...guide, local: "1", subject, by: author });
    row.querySelector("strong").textContent = guide.title;
    row.querySelector("small").textContent = [
      guide.author && `@${guide.author}`,
      ...guide.tags.map((tag) => tag.name),
      !guide.is_canonical && "Alternate explanation",
      guide.mature && "Mature content",
    ]
      .filter(Boolean)
      .join(" · ");
    fragment.append(row);
    rows.push({ row, text: row.textContent.toLowerCase() });
  }

  list.append(fragment);

  function filter() {
    const query = search.value.trim().toLowerCase();
    let matches = 0;

    for (const { row, text } of rows) {
      row.hidden = !text.includes(query);
      if (!row.hidden) matches++;
    }

    count.textContent = matches
      ? `${matches} ${matches === 1 ? "explanation" : "explanations"}`
      : "No matching local guides";
  }

  search.value = params.get("q") || "";
  search.oninput = () => {
    const url = new URL(location.href);

    if (search.value) url.searchParams.set("q", search.value);
    else url.searchParams.delete("q");

    history.replaceState(history.state, "", url);
    filter();
  };
  filter();
}
