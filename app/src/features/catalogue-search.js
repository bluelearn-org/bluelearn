import { matchingPathSubjects } from "../../catalogue.js";
import { candidate, catalogueCandidates } from "./search.js";

// The path list omits the subject tags of paths. Each query adds the tags of
// the subjects it names, so a subject name also finds its paths.
export function catalogueSearch(ctx, onChange) {
  const listed = catalogueCandidates(ctx);
  let candidates = listed;
  let named = "";

  function load(q) {
    const subjects = matchingPathSubjects(ctx, q);
    const names = subjects.map(({ slug }) => slug).join();

    if (names === named) return;

    named = names;
    const bySlug = new Map();
    const pathTags = new Map();

    for (const subject of subjects) {
      bySlug.set(subject.slug, subject);

      for (const { slug } of subject.paths) {
        if (!pathTags.has(slug)) pathTags.set(slug, []);
        pathTags.get(slug).push(subject);
      }
    }

    candidates = listed.map((hit) => {
      const { kind, item } = hit;

      if (kind === "path" && pathTags.has(item.slug))
        return candidate("path", item, { tags: pathTags.get(item.slug) });

      if (kind === "subject" && bySlug.has(item.slug))
        return candidate("subject", {
          ...item,
          paths: bySlug.get(item.slug).paths,
        });

      return hit;
    });
    onChange();
  }

  return { candidates: () => candidates, load };
}
