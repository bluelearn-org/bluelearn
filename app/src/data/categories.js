// The order is the order around the centre of the world map. Bluelearn is the
// centre. General holds every guide that no other category takes.
export const categories = [
  {
    id: "bluelearn",
    title: "Bluelearn",
    plate: "I",
    hue: 235,
    premise: "How Bluelearn works, how to write, and how maps connect.",
  },
  {
    id: "mathematics",
    title: "Mathematics",
    plate: "II",
    hue: 251,
    premise: "Numbers, logic, proofs, geometry, and structures.",
  },
  {
    id: "computing",
    title: "Computing",
    plate: "III",
    hue: 264,
    premise: "Code, algorithms, systems, and how computers think.",
  },
  {
    id: "games",
    title: "Games",
    plate: "IV",
    hue: 233,
    premise: "Engines, graphics, worlds, and interactive play.",
  },
  {
    id: "physics",
    title: "Physics",
    plate: "V",
    hue: 215,
    premise: "Motion, forces, circuits, light, and physical law.",
  },
  {
    id: "chemistry",
    title: "Chemistry",
    plate: "VI",
    hue: 176,
    premise: "Atoms, reactions, organic structures, and lab craft.",
  },
  {
    id: "life",
    title: "Life",
    plate: "VII",
    hue: 154,
    premise: "Biology, anatomy, ecology, and living systems.",
  },
  {
    id: "music",
    title: "Music",
    plate: "VIII",
    hue: 311,
    premise: "Pitch, harmony, notation, instruments, and sound.",
  },
  {
    id: "art",
    title: "Art",
    plate: "IX",
    hue: 35,
    premise: "Drawing, design, craft, and visual expression.",
  },
  {
    id: "mind",
    title: "Mind",
    plate: "X",
    hue: 327,
    premise: "Critical thinking, psychology, language, and reasoning.",
  },
  {
    id: "business",
    title: "Business",
    plate: "XI",
    hue: 64,
    premise: "Markets, finance, organisations, and process.",
  },
  {
    id: "general",
    title: "General",
    plate: "XII",
    hue: 292,
    premise: "Guides across open topics and everyday craft.",
  },
];

const categoryById = new Map(
  categories.map((category) => [category.id, category]),
);

export function categoryMeta(id) {
  return categoryById.get(id) ?? categoryById.get("general");
}

// enough: the server has no category for a subject. This table names one for
// the 82 subjects of the public catalogue and the 11 of the sample catalogue,
// 17 December 2026. A new subject is `general` until the server names its
// category; then read the category from the subject.
const subjectsOf = {
  bluelearn: ["bluelearn"],
  mathematics: [
    "arithmetic",
    "calculus",
    "geometry",
    "linear-algebra",
    "linear-functions",
    "logic",
    "mathematics",
    "numbers",
    "proofs",
    "statistics",
    "statistics-2",
    "statistics-3",
    "time-series-analysis",
  ],
  computing: [
    "algorithmic-complexity-analysis",
    "algorithms",
    "arduino-projects",
    "artificial-intelligence",
    "c-programming-language",
    "computer-engineering",
    "computer-networking",
    "computer-science",
    "cybersecurity",
    "data-management",
    "data-management-2",
    "databases",
    "devops",
    "embedded-systems",
    "gpu-programming",
    "java-programming-language",
    "javascript",
    "kotlin-programming",
    "machine-learning",
    "morse-code",
    "programming",
    "programming-in-r",
    "react",
    "robotics",
    "rust-programming-language",
  ],
  games: ["game-development", "godot", "indie-game-dev"],
  physics: ["electric-circuits", "geology", "physics", "thermodynamics"],
  chemistry: [
    "chemistry",
    "electrochemistry",
    "inorganic-chemistry",
    "organic-chemistry",
    "organic-chemistry-2",
  ],
  life: [
    "agriculture",
    "anatomy",
    "bioinformatics",
    "bioinformatics-2",
    "biology",
    "computational-biology",
    "computational-biology-2",
    "dendrology",
    "herbalism",
    "stretching",
  ],
  music: ["guitar", "music", "music-theory"],
  art: ["art", "design", "drawing", "fashion-design", "visual-art"],
  mind: [
    "critical-thinking",
    "learning",
    "meditation",
    "philosophy",
    "productivity",
    "psychology",
    "semiotics",
  ],
  business: [
    "business-process-management",
    "corporate-finance",
    "economics",
    "finance",
    "marketing",
    "project-managment",
    "soft-skills",
  ],
  general: ["definition", "essay", "food", "military-strategy"],
};

const categoryBySubject = new Map(
  Object.entries(subjectsOf).flatMap(([id, subjects]) =>
    subjects.map((slug) => [slug, id]),
  ),
);

export function categoryOfSubject(slug) {
  return categoryBySubject.get(slug) ?? "general";
}

// The category that most subjects of the guide share. On a tie, the category
// of the first of those subjects. A guide without a subject is `general`.
export function categoryOf(guide) {
  const ids = guide.tags.map(({ slug }) => categoryOfSubject(slug));
  const counts = new Map();

  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);

  const most = Math.max(0, ...counts.values());

  return ids.find((id) => counts.get(id) === most) ?? "general";
}
