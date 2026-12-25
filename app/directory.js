import { href, icon } from "./shared.js";
import { catalogueIndex } from "./catalogue.js";
import { portrait, preview, watchMedia } from "./previews.js";
import { bindSearch, candidate, guideLink } from "./src/features/search.js";
import { mountSubjectFollows } from "./src/features/subject-follows.js";

const alphabet = new Intl.Collator(undefined, { sensitivity: "base" });
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function subjectTile(template, { subject, work, path }, follows) {
  const tile = template.cloneNode(true);
  const browse = href("explore", "", { subject: subject.slug });
  const sample = path
    ? href("map", work.slug)
    : work
      ? guideLink({ ...work, subject: subject.slug })
      : browse;
  const follow = tile.querySelector("[data-follow-slug]");
  follow.dataset.followSlug = subject.slug;
  follows.updateButton(follow, subject.slug);
  const cover = path ? work.featured_sub_objective?.[0] : work;
  const art = tile.querySelector(".dir-art");
  art.href = sample;
  art.setAttribute("aria-label", work?.title ?? subject.name);
  art.innerHTML = preview(cover ?? { title: subject.name });

  const title = tile.querySelector("h2 a");
  title.href = browse;
  title.firstElementChild.textContent = subject.name;
  tile.querySelector(".eyebrow").textContent =
    `${count(subject.guides_total, "guide")} · ${count(subject.objectives_total, "path")}`;

  const example = tile.querySelector(".dir-sample");
  const summary = tile.querySelector(".muted");

  if (work) {
    example.href = sample;
    example.firstElementChild.textContent = work.title;
    example.insertAdjacentHTML("afterbegin", icon(path ? "map" : "book-open"));
    summary.remove();
  } else {
    example.remove();
    summary.textContent = subject.summary ?? "";
  }

  const author = path ? work.curator : work?.author;
  const credit = tile.querySelector(".dir-credit");

  if (author) {
    credit.href = href("teacher", author);
    credit.firstElementChild.textContent = path
      ? `Curated by ${author}`
      : author;
    credit.insertAdjacentHTML("afterbegin", portrait(author));
  } else credit.remove();

  return tile;
}

export async function render(ctx) {
  const { root, params } = ctx;
  const { subjects } = await catalogueIndex(ctx);

  if (ctx.signal.aborted) return;

  // One guide can appear under several subjects. Give adjacent entries different examples where possible.
  const used = new Set();
  const entries = subjects
    .slice()
    .sort((a, b) => alphabet.compare(a.name, b.name))
    .map((subject) => {
      const path = subject.paths.length > 0;
      const works = path ? subject.paths : subject.guides;
      const work = works.find((item) => !used.has(item.slug)) ?? works[0];

      if (work) used.add(work.slug);

      return {
        subject,
        work,
        path,
        letter: (subject.text[0] || "#").toUpperCase(),
      };
    });

  const template = document.getElementById("subjects-template");
  root.replaceChildren(template.content.cloneNode(true));
  const follows = mountSubjectFollows(ctx);
  const search = root.querySelector(".dir-search");
  const index = root.querySelector(".dir-letters");
  const resultCount = root.querySelector(".catalogue-count");
  const results = root.querySelector(".dir-results");
  const total = count(entries.length, "subject");

  if (!entries.length) {
    resultCount.textContent = total;
    search.remove();
    index.remove();
    results.remove();
    root.querySelector(".dir-empty").hidden = false;

    return;
  }

  const input = search.querySelector("input");
  input.value = params.get("q") || "";
  const letters = new Set();
  for (const entry of entries) {
    if (letters.has(entry.letter)) continue;

    letters.add(entry.letter);
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.letter = entry.letter;
    button.textContent = entry.letter;
    index.append(button);
  }

  let selectedLetter = letters.has(params.get("letter"))
    ? params.get("letter")
    : "";
  const candidates = entries.map(({ subject }) =>
    candidate("subject", subject),
  );
  const entryByKey = new Map(candidates.map(({ key }, i) => [key, entries[i]]));
  const tileTemplate = document.getElementById("subject-tile-template").content
    .firstElementChild;
  const noMatches = results.firstElementChild;
  const refreshMedia = watchMedia(ctx);

  const inLetter = ({ key }) => entryByKey.get(key).letter === selectedLetter;

  function show(hits, q) {
    const rows = document.createDocumentFragment();

    for (const { key } of hits)
      rows.append(subjectTile(tileTemplate, entryByKey.get(key), follows));

    for (const button of index.children)
      button.setAttribute(
        "aria-pressed",
        button.dataset.letter === selectedLetter,
      );

    resultCount.textContent =
      q || selectedLetter ? `${hits.length} of ${total}` : total;
    results.replaceChildren(hits.length ? rows : noMatches);
    refreshMedia();
    history.replaceState(
      history.state,
      "",
      href("subjects", "", { q, letter: selectedLetter }),
    );
  }

  const subjectSearch = bindSearch({
    input,
    signal: ctx.signal,
    anchor: search,
    source: () => (selectedLetter ? candidates.filter(inLetter) : candidates),
    onInput: () => {
      selectedLetter = "";
    },
    onResults: show,
  });

  index.onclick = (event) => {
    const button = event.target.closest("button");

    if (!button) return;

    selectedLetter = button.dataset.letter;
    input.value = "";
    subjectSearch.refresh();
  };
}
