import { href, icon } from "./shared.js";
import { portrait, preview } from "./previews.js";
import { authorLink } from "./src/features/editions.js";
import { candidate, guideLink } from "./src/features/search.js";
import { mountSubjectFollows } from "./src/features/subject-follows.js";

const alphabet = new Intl.Collator(undefined, { sensitivity: "base" });
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

// The Community guides have no cover to look up by slug.
function coverArt(cover, subject) {
  if (!cover) return preview({ title: subject.name });

  return preview(
    cover.edition ? { title: cover.title, tags: cover.tags } : cover,
  );
}

function subjectTile(template, { subject, work, path }, browse, follows) {
  const tile = template.cloneNode(true);
  const sample = path
    ? href("map", work.slug)
    : work
      ? guideLink({ ...work, subject: subject.slug })
      : browse;
  const follow = tile.querySelector("[data-follow-slug]");
  follow.dataset.followSlug = subject.slug;
  follows?.updateButton(follow, subject.slug);
  const cover = path ? work.featured_sub_objective?.[0] : work;
  const art = tile.querySelector(".dir-art");
  art.href = sample;
  art.setAttribute("aria-label", work?.title ?? subject.name);
  art.innerHTML = coverArt(cover, subject);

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
    credit.href = work.edition ? authorLink(author) : href("teacher", author);
    credit.firstElementChild.textContent = path
      ? `Curated by ${author}`
      : author;
    credit.insertAdjacentHTML("afterbegin", portrait(author));
  } else credit.remove();

  return tile;
}

// The Subjects view of the Explore page. The page owns the search field and the
// address, and `onLetter` runs after a reader chooses a first letter.
export function mountDirectory({ ctx, section, subjects, topicURL, onLetter }) {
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

  const index = section.querySelector(".dir-letters");
  const results = section.querySelector(".dir-results");
  const noMatches = results.firstElementChild;
  const tileTemplate = section.querySelector("#subject-tile-template").content
    .firstElementChild;
  const letters = new Set(entries.map(({ letter }) => letter));

  for (const letter of letters) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.letter = letter;
    button.textContent = letter;
    index.append(button);
  }

  index.hidden = results.hidden = !entries.length;
  section.querySelector(".dir-empty").hidden = entries.length > 0;

  let selectedLetter = letters.has(ctx.params.get("letter"))
    ? ctx.params.get("letter")
    : "";
  const candidates = entries.map(({ subject }) =>
    candidate("subject", subject, { url: topicURL(subject.slug) }),
  );
  const entryByKey = new Map(candidates.map(({ key }, i) => [key, entries[i]]));
  let follows;

  index.addEventListener("click", (event) => {
    const button = event.target.closest("button");

    if (!button) return;

    selectedLetter = button.dataset.letter;
    onLetter();
  });

  return {
    candidates,
    get letter() {
      return selectedLetter;
    },
    clearLetter() {
      selectedLetter = "";
    },
    inLetter: () =>
      selectedLetter
        ? candidates.filter(
            ({ key }) => entryByKey.get(key).letter === selectedLetter,
          )
        : candidates,
    // Accounts follow subjects of the verified catalogue only.
    open() {
      if (follows) follows.refresh();
      else if (!ctx.source)
        follows = mountSubjectFollows({
          root: section,
          subjects: ctx.subjects,
          signal: ctx.signal,
        });
    },
    show(hits) {
      const rows = document.createDocumentFragment();

      for (const { key } of hits) {
        const entry = entryByKey.get(key);
        rows.append(
          subjectTile(
            tileTemplate,
            entry,
            topicURL(entry.subject.slug),
            follows,
          ),
        );
      }

      for (const button of index.children)
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.letter === selectedLetter),
        );

      results.replaceChildren(hits.length ? rows : noMatches);
    },
  };
}
