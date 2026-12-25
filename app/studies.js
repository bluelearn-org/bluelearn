import { categoryFigures } from "./category-figures.js";
import { motionFigures } from "./motion-figures.js";
import { playFigures } from "./play-figures.js";

const arithmetic = "arithmetic-introduction";
const algebra = "algebra-how-to-express-equations";
const calculus = "calculus-introduction";
const vectors = "vectors-introduction";
const mechanics = "mechanics-how-to-apply-newtons-laws";
const programming = "programming-fundamentals";
const simulation = "physics-simulations-how-to-build-basic-simulations";
const probability = "probabilities-how-to-calculate-probability";
const statistics = "statistics-how-to-analyse-data";
const learning = "machine-learning-fundamentals";

// Positions are card centres on the open canvas. Only branches draw arrows.
function branch(x, y, entry, ...children) {
  return { x, y, entry, children };
}

function group(id, title, ...members) {
  return { id, title, members };
}

const orbit = branch(
  -1.15,
  -3.52,
  "free-fall-and-the-acceleration-of-gravity",
  branch(
    -2.3,
    -3.95,
    "newton-s-law-of-gravitation",
    branch(-3.42, -3.43, "orbits-of-planets-and-satellites"),
  ),
);
const springs = branch(
  1.27,
  -2.85,
  group(
    "energy",
    "Energy",
    "kinetic-and-potential-energy",
    "conservation-of-mechanical-energy",
  ),
  branch(
    2.44,
    -3.38,
    "hooke-s-law-and-springs",
    branch(
      3.55,
      -3.65,
      "simple-harmonic-motion",
      branch(4.62, -3.03, "the-simple-pendulum"),
    ),
  ),
);
const motion = branch(
  0.1,
  -1.12,
  "player-movement-and-physics",
  branch(
    -1.15,
    -1.8,
    group("vectors", "Vector maths", vectors, "adding-vectors-with-components"),
    branch(-2.32, -1.36, simulation),
  ),
  branch(
    0,
    -2.84,
    group("forces", "Forces", "forces-and-free-body-diagrams", mechanics),
    orbit,
    branch(
      0.08,
      -4.48,
      "uniform-circular-motion",
      branch(1.23, -4.48, "angular-momentum"),
    ),
    springs,
  ),
  branch(
    1.25,
    -1.16,
    "detecting-collisions-between-objects",
    branch(
      2.44,
      -1.48,
      group(
        "impact",
        "Impact",
        "momentum-and-impulse",
        "elastic-and-inelastic-collisions",
      ),
    ),
  ),
);

const workshop = branch(
  1.19,
  0.13,
  "intro-to-game-engines",
  branch(
    2.34,
    0.22,
    "setting-up-your-project",
    branch(
      3.5,
      -0.18,
      "sprites-and-assets",
      branch(3.77, -1.39, "blender-character-creation"),
      branch(4.66, -0.5, "animating-sprites-with-sprite-sheets"),
    ),
    branch(
      2.92,
      1.37,
      "designing-your-first-level",
      branch(4.04, 1.72, "shipping-your-first-game"),
    ),
  ),
);

const soundtrack = branch(
  -0.08,
  1.11,
  "adding-sound-effects-and-music",
  branch(
    -1.2,
    1.45,
    "sound-waves-and-hearing",
    branch(
      -1.49,
      2.6,
      "waves-on-a-string",
      branch(-2.59, 3.08, "standing-waves-and-resonance"),
      branch(-0.98, 3.76, "the-doppler-effect"),
    ),
  ),
  branch(
    0.22,
    2.78,
    group(
      "rhythm",
      "Rhythm",
      "understanding-note-durations-and-rests",
      "how-time-signatures-organize-the-beat",
    ),
    branch(0.12, 4.38, "syncopation-and-off-beat-rhythms"),
    branch(
      1.55,
      2.37,
      group(
        "harmony",
        "Harmony",
        "writing-your-first-chord-progression",
        "writing-a-melody-over-chords",
      ),
      branch(2.52, 3.67, "orchestration-basics"),
    ),
  ),
);

const code = branch(
  -1.21,
  0.15,
  programming,
  branch(
    -2.35,
    0.64,
    group(
      "logic",
      "Game logic",
      "variables-values-and-memory",
      "conditionals-and-boolean-logic-in-python",
      "writing-loops-in-python",
    ),
    branch(
      -3.51,
      0.05,
      "data-structures-how-to-choose-structures",
      branch(
        -3.75,
        -1.62,
        group(
          "routing",
          "Pathfinding",
          "breadth-first-and-depth-first-search",
          "shortest-paths-with-dijkstra-s-algorithm",
        ),
        branch(-4.9, -1.08, "game-ai-systems-how-to-build-ai-behaviours"),
      ),
      branch(
        -4.68,
        1.18,
        group("patterns", "Patterns in data", probability, statistics),
        branch(-4.22, 2.85, learning),
      ),
    ),
  ),
);

export const studies = import.meta.env.BLUEPRINT_LIVE
  ? []
  : [
      {
        slug: "canvas-motion",
        title: "Simulating motion",
        summary: "From a vector on paper to a moving object on a screen.",
        columns: [
          [vectors],
          [mechanics, programming],
          [
            {
              id: "model",
              title: "Motion models",
              members: [calculus, simulation],
            },
          ],
        ],
      },
      {
        slug: "canvas-calculus",
        title: "The mathematics of change",
        summary:
          "The language of equations and the geometry behind a derivative.",
        columns: [
          [arithmetic],
          [
            {
              id: "tools",
              title: "Algebra and geometry",
              members: [algebra, vectors],
            },
          ],
          [calculus],
        ],
      },
      {
        slug: "canvas-learning",
        title: "Learning from data",
        summary:
          "The mathematics behind a model that finds patterns in observations.",
        columns: [
          [
            {
              id: "foundations",
              title: "Foundations",
              members: [algebra, programming],
            },
          ],
          [
            {
              id: "data",
              title: "Data and uncertainty",
              members: [probability, statistics],
            },
          ],
          [learning],
        ],
      },
      {
        slug: "canvas-world",
        title: "Building a world",
        summary:
          "Follow a game from its first lines of code to the motion of planets and the rhythm of its soundtrack.",
        tree: branch(
          0,
          0,
          "game-development-introduction",
          motion,
          workshop,
          soundtrack,
          code,
        ),
      },
    ];

// The seed catalogue has no cover field. These illustrations belong to the local editions.
const figures = import.meta.env.BLUEPRINT_LIVE
  ? new Map()
  : new Map([
      ...motionFigures,
      ...playFigures,
      [
        arithmetic,
        `<g fill="currentColor">${[0, 1, 2].map((row) => [0, 1, 2, 3].map((col) => `<circle cx="${47 + col * 17}" cy="${20 + row * 16}" r="5"/>`).join("")).join("")}</g><path d="M115 31h15m-15 8h15M145 24l7-5v33m12-27a8 8 0 1 1 14 6l-15 21h17"/>`,
      ],
      [
        algebra,
        `<path d="M110 14v44m-17 0h34M40 21h140M55 21L37 47h36zM165 21l-18 26h36z"/><path d="M37 47q18 19 36 0M147 47q18 19 36 0" fill="currentColor"/><circle cx="110" cy="21" r="4" fill="var(--mark)"/>`,
      ],
      [
        calculus,
        `<path d="M24 8v52h172M25 55Q108 58 182 6"/><path d="M60 55V49L79 46V55M79 46L98 40V55M98 40L117 34V55M117 34L136 26V55H60" fill="currentColor" fill-opacity=".18"/><path d="M62 57L187 4" stroke="var(--mark)"/>`,
      ],
      [
        vectors,
        `<path d="M30 9v48h161M30 57L159 12m-13-2 13 2-9 10"/><path stroke="var(--mark)" stroke-dasharray="4 4" d="M30 12H159V57"/><circle cx="30" cy="57" r="3" fill="currentColor"/>`,
      ],
      [
        mechanics,
        `<path d="M24 54H196M74 54V21H116V54Z" fill="currentColor" fill-opacity=".14"/><path d="M95 37h77m-9-8 9 8-9 8" stroke="var(--mark)"/><path d="M95 37V5m-6 7 6-7 6 7M29 61l7-7m15 7 7-7m15 7 7-7m15 7 7-7m15 7 7-7m15 7 7-7m15 7 7-7"/>`,
      ],
      [
        programming,
        `<rect x="39" y="7" width="142" height="56" rx="5"/><path d="M39 20h142M49 14h2m6 0h2m6 0h2M92 30L77 40l15 10m36-20 15 10-15 10"/><path d="M116 26l-12 29" stroke="var(--mark)"/>`,
      ],
      [
        simulation,
        `<path d="M16 60H204M21 56Q110 -36 199 56" stroke-dasharray="3 4"/>${[0, 1, 2, 3, 4, 5, 6].map((i) => `<circle cx="${21 + (178 * i) / 6}" cy="${56 - ((184 * i) / 6) * (1 - i / 6)}" r="5" fill="${i === 4 ? "var(--mark)" : "currentColor"}"/>`).join("")}`,
      ],
      [
        probability,
        `<path d="M27 35L105 17L186 8M105 17L186 27M27 35L105 53L186 44M105 53L186 62"/><g fill="currentColor"><circle cx="27" cy="35" r="5"/><circle cx="105" cy="17" r="5"/><circle cx="105" cy="53" r="5"/>${[8, 27, 44, 62].map((y) => `<circle cx="186" cy="${y}" r="4"/>`).join("")}</g>`,
      ],
      [
        statistics,
        `<path d="M19 59H201"/>${[10, 17, 30, 45, 52, 36, 24, 15, 7].map((h, i) => `<rect x="${26 + i * 19}" y="${59 - h}" width="15" height="${h}" fill="currentColor" fill-opacity=".25"/>`).join("")}`,
      ],
      [
        learning,
        `<path d="M22 8v53h175"/><g fill="currentColor">${[
          [39, 46],
          [53, 52],
          [80, 33],
          [95, 40],
          [118, 21],
          [134, 31],
          [149, 15],
          [180, 16],
        ]
          .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3"/>`)
          .join("")}</g><path d="M33 55L190 8" stroke="var(--mark)"/>`,
      ],
    ]);

export function illustration(slug, category) {
  const figure = figures.get(slug) ?? categoryFigures.get(category);

  if (!figure) return "";

  return `<svg aria-hidden="true" viewBox="0 0 220 70" width="100%" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${figure}</svg>`;
}

export function studyModel(study, guides) {
  const items = [];
  const edges = [];
  const bySlug = new Map(guides.map((guide) => [guide.slug, guide]));

  function add(entry, parent) {
    const index = items.length;
    const guide = bySlug.get(entry);

    if (!guide && !entry.members) throw new Error(`Missing guide: ${entry}`);

    const item = {
      id: guide ? guide.slug : entry.id,
      title: guide ? guide.title : entry.title,
      slug: guide?.slug,
      guide,
      index,
      number: String(index + 1).padStart(2, "0"),
      before: [],
      after: [],
      orders: [],
      parent,
    };
    items.push(item);

    if (entry.members)
      item.members = entry.members.map((child) => add(child, item));

    return item;
  }

  function connect(from, to) {
    edges.push({ from, to });
    from.after.push(to);
    to.before.push(from);
  }

  function grow({ x, y, entry, children }, from) {
    const item = add(entry);
    item.position = { x, y };
    item.guideCount = item.members?.length ?? 1;

    if (from) connect(from, item);

    for (const child of children) {
      item.guideCount += grow(child, item);
    }

    return item.guideCount;
  }

  const columns = [];

  if (study.tree) grow(study.tree);
  else {
    for (const column of study.columns) {
      const next = column.map((entry) => add(entry));

      for (const from of columns.at(-1) || []) {
        for (const to of next) connect(from, to);
      }

      columns.push(next);
    }
  }

  return {
    columns,
    items,
    edges,
    orders: new Map(),
    byId: new Map(items.map((item) => [item.id, item])),
  };
}
