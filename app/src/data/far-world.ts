type Place = {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
};
export type Point = {
  id: string;
  x: number;
  y: number;
  place: string;
  title: string;
};
type Link = { a: string; b: string; origin: "person" | "automatic" };

export const SIZES = [500, 5000, 20000];
const SEED = 20261217;
// World pixels. A card fits its cell with room left for the jitter.
export const CARD = { w: 224, h: 112 };
const CELL = { w: 320, h: 220 };
const JITTER = 40;

const SUBJECTS = [
  "Astronomy",
  "Music",
  "Algebra",
  "Geometry",
  "Chemistry",
  "Biology",
  "Programming",
  "Painting",
  "History",
  "Geography",
  "Statistics",
  "Mechanics",
  "Optics",
  "Poetry",
  "Economics",
  "Linguistics",
  "Ecology",
  "Robotics",
  "Typography",
  "Cooking",
  "Philosophy",
  "Electronics",
  "Calculus",
  "Logic",
  "Anatomy",
  "Architecture",
  "Photography",
  "Sculpture",
  "Game design",
  "Acoustics",
  "Cartography",
  "Botany",
  "Geology",
  "Meteorology",
  "Probability",
  "Topology",
  "Woodwork",
  "Knitting",
  "Gardening",
  "Animation",
];
const VERBS = [
  "Reading",
  "Building",
  "Measuring",
  "Drawing",
  "Tuning",
  "Sorting",
  "Tracing",
  "Mapping",
  "Testing",
  "Writing",
  "Balancing",
  "Modelling",
  "Folding",
  "Counting",
  "Mixing",
  "Timing",
];
const TOPICS = [
  "orbits",
  "chords",
  "fractions",
  "vectors",
  "loops",
  "rhythms",
  "proofs",
  "graphs",
  "levers",
  "tides",
  "cells",
  "colours",
  "shadows",
  "springs",
  "queues",
  "trees",
  "maps",
  "waves",
  "knots",
  "lenses",
  "seeds",
  "circuits",
  "glaciers",
  "verbs",
];
const TAILS = [
  "",
  "",
  "",
  " by hand",
  " in three steps",
  " from first principles",
  " with a ruler and a stopwatch",
  " for a quiet afternoon",
  " on paper",
  " at the scale of a city",
];

// mulberry32: the same seed gives the same map on every run.
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;

    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);

    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generate(count: number) {
  const random = seeded(SEED);
  const pick = (words: string[]) => words[Math.floor(random() * words.length)];
  const placeCount = Math.min(
    120,
    Math.max(3, Math.round(Math.sqrt(count) / 2)),
  );
  const shares = Array.from({ length: placeCount }, () => 0.5 + random());
  const total = shares.reduce((sum, share) => sum + share, 0);
  const sizes = shares.map((share) => Math.floor((share / total) * count));
  let missing = count - sizes.reduce((sum, size) => sum + size, 0);

  for (let k = 0; missing > 0; k++, missing--) sizes[k % placeCount]++;

  const blocks = sizes.map((size) => {
    const cols = Math.ceil(Math.sqrt(size * 1.5));

    return { size, cols, rows: Math.ceil(size / cols), start: 0 };
  });
  const gap = CELL.w * 2;
  const area = blocks.reduce(
    (sum, b) => sum + (b.cols * CELL.w + gap) * (b.rows * CELL.h + gap),
    0,
  );
  const shelfWidth = Math.sqrt(area * 1.6);
  const points: Point[] = [];
  const links: Link[] = [];
  const places: Place[] = [];
  let x = 0;
  let y = 0;
  let shelf = 0;

  blocks.forEach((block, k) => {
    const w = block.cols * CELL.w;
    const h = block.rows * CELL.h;

    if (x > 0 && x + w > shelfWidth) {
      x = 0;
      y += shelf + gap;
      shelf = 0;
    }

    const name =
      k < SUBJECTS.length
        ? SUBJECTS[k]
        : `${SUBJECTS[k % SUBJECTS.length]} ${Math.floor(k / SUBJECTS.length) + 1}`;
    const place = { id: `s${k}`, name, x: x + w / 2, y: y + h / 2, w, h };

    block.start = points.length;
    places.push(place);

    for (let j = 0; j < block.size; j++) {
      const col = j % block.cols;
      const row = Math.floor(j / block.cols);
      const id = `g${points.length}`;

      points.push({
        id,
        x: x + (col + 0.5) * CELL.w + (random() * 2 - 1) * JITTER,
        y: y + (row + 0.5) * CELL.h + (random() * 2 - 1) * JITTER,
        place: place.id,
        title: `${pick(VERBS)} ${pick(TOPICS)}${pick(TAILS)}`,
      });

      if (col > 0 && random() < 0.55)
        links.push({
          a: `g${block.start + j - 1}`,
          b: id,
          origin: "person",
        });
      if (row > 0 && random() < 0.25)
        links.push({
          a: `g${block.start + j - block.cols}`,
          b: id,
          origin: "person",
        });
    }

    if (k > 0) {
      const before = blocks[k - 1];

      links.push({
        a: `g${before.start + Math.floor(random() * before.size)}`,
        b: `g${block.start + Math.floor(random() * block.size)}`,
        origin: "person",
      });
    }

    x += w + gap;
    shelf = Math.max(shelf, h);
  });

  // A guide without a connection gets automatic links to its neighbours.
  const linked = new Set(links.flatMap((link) => [link.a, link.b]));
  const pairs = new Set<string>();

  for (const block of blocks)
    for (let j = 0; j < block.size; j++) {
      const id = `g${block.start + j}`;

      if (linked.has(id)) continue;

      const col = j % block.cols;
      const near = [
        col + 1 < block.cols ? j + 1 : -1,
        j + block.cols,
        col > 0 ? j - 1 : -1,
        j - block.cols,
      ].filter((n) => n >= 0 && n < block.size);

      for (const n of near.slice(0, 2)) {
        const other = `g${block.start + n}`;
        const [a, b] = id < other ? [id, other] : [other, id];

        if (pairs.has(`${a} ${b}`)) continue;

        pairs.add(`${a} ${b}`);
        links.push({ a, b, origin: "automatic" });
      }
    }

  const right = Math.max(...places.map((place) => place.x + place.w / 2));
  const bottom = Math.max(...places.map((place) => place.y + place.h / 2));

  return {
    points,
    links,
    places,
    bounds: {
      x: right / 2,
      y: bottom / 2,
      w: right + gap,
      h: bottom + gap,
    },
    byId: new Map(points.map((point) => [point.id, point])),
    names: new Map(places.map((place) => [place.id, place.name])),
  };
}
