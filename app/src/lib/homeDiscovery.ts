import type { GuideListItem, ObjectiveListItem } from "@bluelearn/schemas";

export function featuredPaths(
  objectives: Array<ObjectiveListItem>,
  day: number
) {
  const paths = [];

  for (const objective of objectives) {
    if (!objective.slug || !objective.title || !objective.guides_total)
      continue;

    const steps = [];

    for (const { slug, title, position } of objective.featured_sub_objective) {
      if (!slug || !title) break;

      steps.push({ slug, title, position });

      if (steps.length === 4) break;
    }

    paths.push({
      slug: objective.slug,
      title: objective.title,
      summary: objective.summary,
      count: objective.guides_total,
      minutes: objective.duration_minutes,
      steps,
    });
  }

  if (!paths.length) return [];

  const first = day % paths.length;

  const featured = [];

  for (let i = 0; i < Math.min(4, paths.length); i++) {
    featured.push(paths[(first + i) % paths.length]);
  }

  return featured;
}

// The API supplies published guides in newest-first order.
export function recommendations(guides: Array<GuideListItem>, day: number) {
  const candidates = guides.filter(
    (guide): guide is GuideListItem & { slug: string; title: string } =>
      Boolean(guide.slug && guide.title)
  );

  if (!candidates.length) return [];

  const used = new Set<string>();
  const subjects = new Set<string>();

  function pick(guide: (typeof candidates)[number], label: string) {
    const subject =
      guide.tags.find((tag) => !subjects.has(tag.slug)) ?? guide.tags.at(0);

    if (subject) subjects.add(subject.slug);

    used.add(guide.slug);

    return {
      label,
      slug: guide.slug,
      title: guide.title,
      summary: guide.summary,
      minutes: guide.duration_minutes,
      subject: subject?.name,
    };
  }

  function nextGuide(maxMinutes = Infinity) {
    let fallback;

    for (let i = 0; i < candidates.length; i++) {
      const guide = candidates[(day + i) % candidates.length];

      if (used.has(guide.slug) || guide.duration_minutes > maxMinutes) continue;
      if (guide.tags.some((tag) => !subjects.has(tag.slug))) return guide;

      fallback ??= guide;
    }

    return fallback;
  }

  const picks = [pick(candidates[0], "Latest")];
  const short = nextGuide(5);

  if (short) picks.push(pick(short, "Five minutes or less"));

  const surprise = nextGuide();

  if (surprise) picks.push(pick(surprise, "Something different"));

  return picks;
}
