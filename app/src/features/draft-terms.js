import { newestFirst } from "../../catalogue.js";
import { relatedWorks } from "./search-index.js";
import { words } from "./topic-fuzzy.js";

export function relatedGuides(guides, draft, checking) {
  const source = draft.source;
  const origin =
    source?.kind === "guide" &&
    guides.find((guide) => guide.slug === source.slug);
  const primary = words(`${draft.title} ${source?.title || ""}`);
  const more = words(
    `${draft.summarySuggested ? "" : draft.summary} ${draft.body.slice(0, 900)} ${source?.summary || ""}`,
  );

  if (!primary.size && !more.size && !origin) {
    return {
      newest: true,
      guides: checking ? [] : guides.toSorted(newestFirst).slice(0, 4),
    };
  }

  // A subject must not make its own guides vote for it during Check.
  const matches = relatedWorks(guides, {
    primary,
    more,
    origin,
    titlesOnly: checking,
  });
  const best = matches.slice(0, checking ? 8 : 4);

  return { newest: false, guides: best.map(({ work }) => work) };
}
