import { setNotice } from "../primitives/notice.js";
import { draftMap } from "./draft-map.js";
import { reviewTopics } from "./review-topics.js";

function firstParagraph(html) {
  // Template contents stay inert while we read the rendered Markdown.
  const template = document.createElement("template");
  template.innerHTML = html;

  for (const block of template.content.children) {
    if (block.localName !== "p") continue;

    for (const math of block.querySelectorAll(".katex")) math.remove();
    const text = block.textContent.replace(/\s+/g, " ").trim();

    if (!text) continue;
    if (text.length <= 500) return text;

    const space = text.lastIndexOf(" ", 500);

    return space > 0 ? text.slice(0, space) : "";
  }

  return "";
}

function placement(panel, draft, guides, matches, save) {
  if (!guides.length) return;

  const source = draft.source;
  const origin =
    source?.kind === "guide" &&
    guides.find((guide) => guide.slug === source.slug);
  const suggestion = origin || matches[0];
  const choices = [
    ...new Set([...(origin ? [origin] : []), ...matches, ...guides]),
  ];
  const [position, first, second] = panel.querySelectorAll("select");
  const reason = panel.querySelector(".bpw-reason");
  const warning = panel.querySelector("[data-placement-warning]");
  const diagram = panel.querySelector(".bpw-plan");
  const [before, yours, after] = diagram.children;
  const options = document.createDocumentFragment();

  for (const guide of choices) {
    const work = guide === origin ? source : guide;
    const credit = work.author ? ` · ${work.author}` : "";
    options.append(
      new Option((work.title || guide.title) + credit, guide.slug),
    );
  }

  panel.hidden = false;
  first.append(options.cloneNode(true));
  second.append(options);
  yours.textContent = draft.title.trim() || "Untitled guide";

  if (guides.length < 2) position.lastElementChild.remove();

  const saved = draft.placement;
  const automatic = !saved || saved.suggested;

  if (automatic) {
    position.value = suggestion ? "beside" : "alone";
    reason.textContent = origin
      ? "Suggested because you started from this guide."
      : suggestion
        ? "Suggested because the topics are related."
        : "No close match yet.";
  } else {
    position.value = saved.mode;
    first.value = saved.first;
    second.value = saved.second;
    reason.hidden = true;

    if (
      !position.value ||
      (saved.mode !== "alone" && !first.value) ||
      (saved.mode === "between" && !second.value)
    ) {
      position.value = "alone";
      setNotice(
        warning,
        "A guide in your saved choice is unavailable. Choose a new placement to replace it.",
      );
    }
  }

  function draw() {
    const alone = position.value === "alone";
    const between = position.value === "between";
    first.parentElement.hidden = alone;
    first.previousElementSibling.textContent = between
      ? "Before yours"
      : "Beside";
    second.parentElement.hidden = !between;

    if (!first.value) first.selectedIndex = 0;

    if (between) {
      for (const option of second.options)
        option.disabled = option.value === first.value;

      if (!second.value || first.value === second.value)
        second.selectedIndex = first.selectedIndex === 0 ? 1 : 0;
    }

    diagram.hidden = alone;
    if (alone) return;

    diagram.dataset.mode = position.value;
    before.textContent = first.selectedOptions[0].text;
    after.hidden = !between;
    after.textContent = between ? second.selectedOptions[0].text : "";
  }

  function choice(suggested) {
    const mode = position.value;
    const result = { mode, suggested };

    if (mode !== "alone") result.first = first.value;
    if (mode === "between") result.second = second.value;
    if (source?.variant && [result.first, result.second].includes(source.slug))
      result.variant = source.variant;

    return result;
  }

  draw();

  if (automatic) draft.placement = choice(true);

  panel.addEventListener("change", () => {
    draw();
    draft.placement = choice(false);
    warning.hidden = true;
    reason.hidden = true;
    save();
  });
}

function reviewFields({ summary, summarySuggested, tags, placement }) {
  return JSON.stringify({ summary, summarySuggested, tags, placement });
}

export function checkGuide(
  ctx,
  draft,
  matches,
  renderBody,
  { commit, move, schedule },
) {
  const { root, guides, signal } = ctx;
  const summary = root.querySelector(".bpw-summary");
  const hint = root.querySelector(".bpw-suggestion");
  const original = reviewFields(draft);
  root.querySelector("h1").textContent = draft.title.trim() || "Untitled guide";

  const paragraph = firstParagraph(renderBody());

  if (draft.summarySuggested ?? !draft.summary) {
    draft.summary = paragraph;
    draft.summarySuggested = true;
  }

  summary.value = draft.summary;
  hint.hidden = !draft.summarySuggested || !draft.summary;
  summary.addEventListener("input", () => {
    draft.summary = summary.value;
    draft.summarySuggested = false;
    hint.hidden = true;
    schedule();
  });

  reviewTopics(ctx, matches, draft, paragraph, commit);
  placement(
    root.querySelector(".bpw-placement"),
    draft,
    guides,
    matches,
    commit,
  );

  if (reviewFields(draft) !== original) commit();

  root.querySelector(".bpw-back").onclick = () => move("write");

  if (ctx.account) {
    root.querySelector("[data-draft-map]").remove();
    root.querySelector("[data-device-only]").remove();
    return;
  }

  return draftMap(root, draft, commit, signal);
}
