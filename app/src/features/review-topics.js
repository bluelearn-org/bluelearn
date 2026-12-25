import { setNotice } from "../primitives/notice.js";
import { bindSearch, candidate } from "./search.js";
import { normalizeTopic, words } from "./topic-fuzzy.js";
import { semanticScores } from "./topic-embeddings.js";
import { suggestions } from "./topic-suggestions.js";

export function reviewTopics(ctx, related, draft, paragraph, save) {
  const { root, subjects, guides, signal } = ctx;
  const panel = root.querySelector(".review-topics");
  const chips = panel.querySelector(".topic-chips");
  const basis = panel.querySelector("[data-topic-basis]");
  const reset = panel.querySelector(".topic-reset");
  const picker = panel.querySelector("details");
  const toggle = picker.querySelector("summary");
  const search = picker.querySelector("input");
  const count = picker.querySelector(".topic-count");
  const results = picker.querySelector(".topic-results");
  const chip = panel.querySelector(".topic-chip").content.firstElementChild;
  // The catalogue has distinct subject records with the same display name.
  const names = new Set();
  const ambiguous = new Set();

  for (const subject of subjects) {
    const name = normalizeTopic(subject.name);

    if (names.has(name)) ambiguous.add(name);

    names.add(name);
  }

  const label = (name, slug) =>
    ambiguous.has(normalizeTopic(name)) ? `${name} · ${slug}` : name;
  const text = [
    ...new Set([
      draft.title.slice(0, 300),
      draft.summary.slice(0, 500),
      paragraph,
    ]),
  ]
    .filter(Boolean)
    .join(" ");
  const selected = new Set();
  const suggest = (scores) =>
    suggestions(subjects, guides, related, text, ambiguous, scores);
  let proposed = suggest();
  let basisText = proposed.reason;
  let basisTone = "info";
  let choices;
  let session;

  function render(message) {
    const shown = draft.tagsEdited ? draft.tags : proposed.tags;
    selected.clear();
    chips.replaceChildren();
    shown.forEach(({ name, slug }, index) => {
      selected.add(slug);
      const remove = chip.cloneNode(true);
      const caption = label(name, slug);
      remove.querySelector("span").textContent = caption;
      remove.setAttribute("aria-label", `Remove ${caption}`);
      remove.onclick = () => {
        const remaining = shown.filter((_, i) => i !== index);
        update(
          remaining,
          true,
          remaining.length ? `Removed ${name}.` : "No subjects selected.",
        );
        (
          chips.children[index] ??
          chips.lastElementChild ??
          (picker.hidden ? basis : toggle)
        ).focus();
      };
      chips.append(remove);
    });

    reset.hidden = !draft.tagsEdited || !proposed.tags.length;
    picker.hidden = !subjects.length;

    if (!subjects.length)
      setNotice(basis, "No subjects are available to add.", "info");
    else if (message) setNotice(basis, message, "success");
    else if (draft.tagsEdited)
      setNotice(
        basis,
        draft.tags.length ? "" : "No subjects selected.",
        "info",
      );
    else setNotice(basis, basisText, basisTone);

    if (picker.open) session?.refresh();
  }

  function update(tags, edited, message) {
    draft.tags = tags;
    draft.tagsEdited = edited;
    render(message);
    save();
  }

  function add({ slug, name }) {
    const shown = draft.tagsEdited ? draft.tags : proposed.tags;

    picker.open = false;
    update([...shown, { slug, name }], true, `Added ${name}.`);
    toggle.focus();
  }

  function available() {
    choices ??= subjects.map((subject) =>
      candidate("subject", subject, {
        title: label(subject.name, subject.slug),
        url: null,
        action: "Add",
      }),
    );

    return choices.filter((choice) => !selected.has(choice.item.slug));
  }

  function listed(hits, query) {
    results.scrollTop = 0;
    count.textContent = hits.length
      ? `${hits.length} ${hits.length === 1 ? "subject" : "subjects"} available`
      : query.trim()
        ? "No more matches. Try another search."
        : "All subjects added.";
  }

  reset.onclick = () => {
    update(proposed.tags, false);
    chips.firstElementChild.focus();
  };

  function startSearch() {
    if (session) return;

    session = bindSearch({
      input: search,
      signal,
      source: available,
      onResults: listed,
      onSelect: (hit) => add(hit.item),
      list: results,
      inline: true,
      browse: true,
      empty: "",
    });
  }

  // The input can receive focus and text before the queued toggle event.
  search.onfocus = startSearch;
  picker.ontoggle = () => {
    if (picker.open) {
      startSearch();
      search.focus();
      return;
    }

    session?.destroy();
    session = undefined;
    search.value = "";
  };

  picker.onkeydown = (event) => {
    if (event.defaultPrevented || event.key !== "Escape" || !picker.open)
      return;

    event.preventDefault();
    picker.open = false;
    toggle.focus();
  };

  render();

  async function refine() {
    if (
      !subjects.length ||
      ![...words(text)].some((word) => word.length >= 3)
    ) {
      if (!draft.tagsEdited) draft.tags = proposed.tags;
      return;
    }

    const summary = draft.summary;

    if (!draft.tagsEdited)
      setNotice(basis, "Checking for related subjects on this device…");

    let scores;

    try {
      scores = await semanticScores(text, guides, subjects, signal, {
        localOnly: ctx.account,
      });
    } catch (error) {
      if (signal.aborted) return;

      console.warn("Topic matching unavailable", error);
      basisText =
        "Suggestions use word matches only. Matching by meaning is unavailable.";
      basisTone = "warning";
    }

    if (signal.aborted) return;

    const initial = proposed.tags;

    if (scores && summary === draft.summary) {
      proposed = suggest(scores);
      basisText = proposed.reason;
    }

    // An edit, including removing the last chip, wins over a late model load.
    if (draft.tagsEdited) {
      reset.hidden = !proposed.tags.length;
      return;
    }

    const same = (tags) =>
      tags?.length === proposed.tags.length &&
      tags.every((tag, i) => tag.slug === proposed.tags[i].slug);

    if (same(initial)) setNotice(basis, basisText, basisTone);
    else render();

    // Do not replace saved semantic results with provisional word matches on every visit.
    if (!same(draft.tags)) {
      draft.tags = proposed.tags;
      save();
    }
  }

  refine();
}
