const briefs = [
  ["frame-time", "player-movement-and-physics", "Delta time and frame rate", "Show why a player should move the same distance at 30 and 120 frames per second."],
  ["input", "player-movement-and-physics", "Reading keyboard input", "Map the arrow keys to a direction vector."],
  ["hitboxes", "detecting-collisions-between-objects", "Drawing a hitbox", "Explain how to choose a collision shape for a moving sprite."],
  ["tilemap", "designing-your-first-level", "Tile maps and grid coordinates", "Turn a small sketch into a playable grid."],
  ["states", "game-ai-systems-how-to-build-ai-behaviours", "Finite state machines", "Use idle, patrol and chase to introduce state transitions."],
  ["scale", "adding-vectors-with-components", "Choosing a vector scale", "Draw two forces on the same scale before adding their components."],
  ["axes", "adding-vectors-with-components", "Choosing coordinate axes", "Compare horizontal axes with axes parallel to a slope."],
  ["units", "measuring-physical-quantities-and-units", "Converting between SI units", "Work through metres, centimetres and millimetres."],
  ["contact", "friction-on-flat-and-sloped-surfaces", "Normal contact forces", "Draw the force perpendicular to the contact surface."],
  ["balance", "conservation-of-mechanical-energy", "Choosing a zero of potential energy", "Compare the same motion with two different reference heights."],
  ["queue", "breadth-first-and-depth-first-search", "Queues and stacks", "Trace the order of visits for both data structures."],
  ["variables", "algebra-how-to-express-equations", "Unknowns and constants", "Translate a short sentence into an equation with one unknown."],
];

const prompts = [
  ["Key terms", "Define the vocabulary a first-time reader needs."],
  ["First steps", "Walk through the smallest example before the full lesson."],
  ["Common mistakes", "Show a wrong first attempt and how to correct it."],
  ["Essential tools", "Explain what to prepare and how to check the setup."],
  ["A visual introduction", "Illustrate the main idea with a labelled diagram."],
  ["Background concepts", "Explain the ideas the author assumes the reader knows."],
];

export function sampleRequests(guides) {
  const bySlug = new Map(guides.map(guide => [guide.slug, guide]));
  const requests = briefs.slice();
  const pool = guides.filter(guide => !briefs.some(([, slug]) => slug === guide.slug));

  // Repeatable shuffle: the map, request board and saved drafts must agree.
  let seed = 3044;
  function draw(limit) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * limit);
  }

  for (let i = pool.length - 1; i > 0; i--) {
    const j = draw(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  for (const guide of pool) {
    const count = Math.min(1 + draw(3), 300 - requests.length);
    const first = draw(prompts.length);

    for (let i = 0; i < count; i++) {
      const kind = (first + i) % prompts.length;
      const [topic, brief] = prompts[kind];
      requests.push([`${guide.slug}-${kind}`, guide.slug, `${topic}: ${guide.title}`, `${brief} Prepare the reader for “${guide.title}”.`]);
    }

    if (requests.length === 300) break;
  }

  return requests.map(([key, guide_slug, title, summary]) => {
    const guide = bySlug.get(guide_slug);

    return {
      id: `sample-${key}`, guide_slug, guide_title: guide.title, title, summary,
      status: "open", claim_count: 0, created_at: "2026-12-20T00:00:00Z",
      subjects: [{ slug: guide.category, name: guide.category }], objectives: [],
    };
  });
}
