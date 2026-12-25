import { addCompanions } from "./companions.js";
import { tierLabel } from "./levels.js";
import { DEFAULT_PREFS } from "./prefs.js";

const spacing = {
  gapX: 44,
  gapY: 38,
  tierGap: 72,
  tierPad: 28,
  labelH: 30,
  portalW: 206,
  portalH: 44,
  portalGap: 14,
};

export const SPACE = {
  airy: {
    ...spacing,
    cardW: 236,
    cardH: 106,
    orbit: { sun: 94, inner: 310, outer: 540, rx: 700, ry: 386 },
  },
  compact: {
    ...spacing,
    cardW: 210,
    cardH: 92,
    orbit: { sun: 88, inner: 290, outer: 500, rx: 650, ry: 364 },
  },
};

export function layoutSurface(body, prefs = DEFAULT_PREFS) {
  const {
    dir = DEFAULT_PREFS.dir,
    standalone = DEFAULT_PREFS.standalone,
    density = DEFAULT_PREFS.density,
  } = prefs;
  const space = SPACE[density];
  const { cardW: w, cardH: h, gapX, gapY, tierPad: pad, tierGap, labelH } = space;
  const flow = dir === "flow-right";
  const bands = bandsFor(body, standalone, dir === "pyramid-up", flow ? h : w, flow ? gapY : gapX);
  const passages = new Map();
  const tiers = [];
  const cards = [];
  const cardBySlug = new Map();
  const cardSpan = flow ? h : w;
  const cardLength = flow ? w : h;
  const stride = cardLength + tierGap;
  const heading = flow ? labelH : 0;
  let left = bands[0]?.min ?? 0;
  let right = bands[0]?.max ?? 0;

  for (const band of bands) {
    left = Math.min(left, band.min);
    right = Math.max(right, band.max);
  }

  let breadth = right - left + cardSpan + 2 * pad + heading;
  let cursor = pad;

  for (const { level, rows, min, max } of bands) {
    const offset = pad + min - left;
    const span = max - min + cardSpan + 2 * pad + heading;
    const size = rows.length * stride - tierGap + 2 * pad + (flow ? 0 : labelH);
    const tier = {
      level,
      label: level ? tierLabel(level) : "Independent guides",
      x: flow ? cursor : offset,
      y: flow ? offset : cursor,
      w: flow ? size : span,
      h: flow ? span : size,
      count: 0,
    };
    tiers.push(tier);

    for (const [i, row] of rows.entries()) {
      const along = cursor + pad + i * stride;
      for (const { guide, position, via } of row) {
        const across = 2 * pad + position - left;

        if (via) {
          if (!passages.has(via)) passages.set(via, []);

          passages.get(via).push(across + heading + cardSpan / 2);
          continue;
        }

        tier.count++;
        const card = {
          slug: guide.slug,
          x: flow ? along : across,
          y: labelH + (flow ? across : along),
          w, h, level,
          isStandalone: guide.inBelt || guide.level === 0,
          guide,
        };
        cards.push(card);
        cardBySlug.set(guide.slug, card);
      }
    }

    cursor += size + tierGap;
  }

  const portals = [];
  const { portalW, portalH, portalGap } = space;
  const across = (flow ? portalH : portalW) + portalGap;
  const along = (flow ? portalW : portalH) + portalGap;
  const capacity = Math.floor((breadth + portalGap) / across);

  for (const [i, link] of body.bridges.entries()) {
    const row = Math.floor(i / capacity);
    const size = Math.min(capacity, body.bridges.length - row * capacity);
    const offset = pad + (breadth + portalGap - size * across) / 2 + (i % capacity) * across;
    const base = cursor + row * along;
    portals.push({ ...link, x: flow ? base : offset, y: flow ? offset : base, w: portalW, h: portalH });
  }

  if (portals.length) cursor += Math.ceil(portals.length / capacity) * along - portalGap;
  else if (tiers.length) cursor -= tierGap;

  const length = cursor + pad;
  breadth += 2 * pad;
  const bounds = { x: 0, y: 0, width: flow ? length : breadth, height: flow ? breadth : length };

  return { bodyId: body.id, dir, bounds, tiers, cards, cardBySlug, portals, passages };
}

// Empty level numbers consume no space.
function bandsFor(body, standalone, up, width, gap) {
  const pitch = width + gap;
  const guides = new Map(body.linkedGuides.map(guide => [guide.slug, guide]));
  const rows = body.ranks.map(rank => {
    let cursor = 0;
    const row = rank.map(slot => {
      const size = slot.via ? 0 : width;
      const position = cursor + size / 2;
      cursor += size + gap;

      return { ...slot, guide: guides.get(slot.slug), position, origin: position };
    });

    for (const node of row) node.position -= (cursor - gap) / 2;

    return row;
  });

  for (let i = rows.length - 2; i >= 0; i--) align(rows[i], rows[i + 1], "children");
  for (let i = 1; i < rows.length; i++) align(rows[i], rows[i - 1], "parents");

  const bands = [];

  function add(level, row) {
    let band = bands.at(-1);

    if (band?.level !== level) {
      band = { level, rows: [], min: Infinity, max: -Infinity };
      bands.push(band);
    }

    band.rows.push(row);
    band.min = Math.min(band.min, row[0].position);
    band.max = Math.max(band.max, row.at(-1).position);
  }

  addCompanions(rows, body.companions, standalone, pitch);

  if (up) rows.reverse();
  for (const row of rows) {
    const ranked = row.find(node => node.guide?.depth);
    add(ranked?.guide.level ?? 0, row);
  }

  return bands;
}

// After subtracting the packed positions, collision-free offsets must be
// nondecreasing. Merge conflicting blocks instead of pushing the row sideways.
function align(row, adjacent, direction) {
  const blocks = [];

  for (const [i, node] of row.entries()) {
    const neighbours = node[direction];
    const count = neighbours.length;
    const sum = neighbours.reduce((total, index) => total + adjacent[index].position, 0);
    // Leave room for children when several fans share a parent.
    const weight = direction === "parents" && node.children.length ? 2 : 0;
    const target = count ? (sum / count + weight * node.position) / (1 + weight) : node.position;
    let start = i;
    let offset = target - node.origin;

    while (blocks.length && blocks.at(-1).offset > offset) {
      const previous = blocks.pop();
      offset += (previous.offset - offset) * (start - previous.start) / (i + 1 - previous.start);
      start = previous.start;
    }

    blocks.push({ start, offset });
  }

  let end = row.length;

  while (blocks.length) {
    const { start, offset } = blocks.pop();

    while (end > start) {
      end--;
      row[end].position = Math.round(offset + row[end].origin);
    }
  }
}
