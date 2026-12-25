import { esc } from "./shared.js";

const live = import.meta.env.BLUEPRINT_LIVE;
export const cardHeight = live ? 256 : 120;
export const clamp = (x, min, max) => Math.max(min, Math.min(x, max));

const isVertical = (direction) => direction === "UP" || direction === "DOWN";
const isReversed = (direction) => direction === "UP" || direction === "LEFT";

// Each reading order has its own dashed rail. Independent guides have no stations.
// `size` sets one card size for every card. It defaults to the size of the full card.
export function readingPlan(groups, width, direction, compact, size) {
  const vertical = isVertical(direction);
  const reverse = isReversed(direction);
  const multiple = groups.length > 1;
  const available = width - (compact ? 42 : 78);
  const laneGap = 34;
  const boxes = [];
  let lines = "";
  let labels = "";
  let right = 0;
  let bottom = 0;

  for (const { goal, items } of groups) {
    const count = items.length;
    const ordered = goal && count > 1;
    const stagger = ordered && !vertical && !multiple;
    const rail = stagger ? 48 : ordered ? 29 : 0;
    const slots = stagger ? (count + 1) / 2 : count;
    const room = vertical
      ? (available + laneGap) / (compact ? 1 : groups.length) - laneGap - rail
      : (available + 30) / slots - 30;
    const w =
      size?.w ??
      Math.round(
        clamp(
          room,
          live ? 240 : compact ? 200 : 176,
          vertical ? 370 : count === 1 ? 288 : live ? 240 : 228,
        ),
      );
    const h =
      size?.h ??
      (count === 1 && !multiple && !vertical
        ? Math.max(156, cardHeight)
        : cardHeight);
    const pitch = vertical ? h + 22 : (w + 30) / (stagger ? 2 : 1);
    const span = (count - 1) * pitch;
    const left = vertical && right ? right + laneGap : 0;
    const top =
      (!vertical && bottom ? bottom + laneGap : 0) + (multiple ? 32 : 0);
    const laneWidth = vertical ? w + rail : span + w;
    const laneHeight = vertical ? span + h : (h + rail) * (stagger ? 2 : 1);
    const axis = top + h + rail;

    if (multiple) {
      labels += `<div class="mp-lane eyebrow" style="left:${left}px;top:${top - 32}px;width:${laneWidth}px">${goal ? `To ${esc(goal.title)}` : "Other guides"}</div>`;
    }

    if (ordered) {
      lines += vertical
        ? `<path d="M${left} ${top + h / 2}v${span}"/>`
        : `<path d="M${left + w / 2} ${axis}h${span}"/>`;
    }

    for (const [i, item] of items.entries()) {
      const distance = (reverse ? count - 1 - i : i) * pitch;
      const below = stagger && i % 2;
      const x = left + (vertical ? rail : distance);
      const y = top + (vertical ? distance : below ? h + 2 * rail : 0);
      boxes.push({ item, x, y, w, h });

      if (!ordered) continue;

      const cx = vertical ? left : x + w / 2;
      const cy = vertical ? y + h / 2 : axis;
      const tick = vertical ? `h${rail}` : `v${below ? rail : -rail}`;
      lines += `<path d="M${cx} ${cy}${tick}"/><circle data-station="${item.index}" cx="${cx}" cy="${cy}" r="${stagger ? 6 : 5}"/>`;
    }

    right = Math.max(right, left + laneWidth);
    bottom = Math.max(bottom, top + laneHeight);
  }

  return {
    boxes,
    width: right,
    height: bottom,
    labels,
    lines: `<g class="mp-order">${lines}</g>`,
  };
}

function wire({ startPoint, bendPoints = [], endPoint }) {
  const { x, y } = endPoint;
  const previous = bendPoints.at(-1) ?? startPoint;
  const dx = Math.sign(x - previous.x);
  const dy = Math.sign(y - previous.y);
  const baseX = x - dx * 9;
  const baseY = y - dy * 9;
  let line = `M${startPoint.x},${startPoint.y}`;

  for (const point of bendPoints) line += ` ${point.x},${point.y}`;

  return {
    line: `${line} ${x},${y}`,
    tip: `M${x},${y}L${baseX - dy * 4.5},${baseY + dx * 4.5} ${baseX + dy * 4.5},${baseY - dx * 4.5}Z`,
  };
}

function network(layout, edges, routes) {
  let lines = "";

  for (const { id, sections } of layout.edges) {
    const { from, to } = edges[id];

    for (const section of sections) {
      const route = wire(section);

      if (routes) {
        for (const item of [from, to]) {
          if (!routes.has(item)) routes.set(item, []);
          routes.get(item).push(route);
        }
      }

      lines += `<path class="mp-cut" d="${route.line}"/><path d="${route.line}"/><path class="mp-tip" d="${route.tip}"/>`;
    }
  }

  if (!routes) return `<g class="mp-network">${lines}</g>`;

  // ELK shares runs between edges. Paint the entire selection above every
  // crossing, with a single clearance stroke behind all its branches.
  return `<g class="mp-network">${lines}
    <g class="mp-selection">
      <use class="mp-cut" href="#mp-route"/>
      <path id="mp-route"/><path class="mp-tip"/>
    </g>
  </g>`;
}

let engine;

export function graphPlan(part, width, direction, compact, size) {
  const w = compact
    ? clamp(width - 42, live ? 240 : 200, 290)
    : live
      ? 240
      : Math.round(clamp((width - 192) / 3, 174, 220));

  return layoutGraph(
    part,
    direction,
    size?.w ?? w,
    size?.h ?? cardHeight,
    {
      "elk.spacing.nodeNode": "30",
      "elk.layered.spacing.nodeNodeBetweenLayers": "62",
    },
    new Map(),
  );
}

export function previewGraph(part) {
  // Explore uses a horizontal strip. The saved direction belongs to the full map.
  return layoutGraph(part, "RIGHT", 148, 58, {
    "elk.spacing.nodeNode": "12",
    "elk.layered.spacing.nodeNodeBetweenLayers": "28",
    "elk.separateConnectedComponents": "false",
  });
}

async function layoutGraph({ items, edges }, direction, w, h, spacing, routes) {
  engine ??= import("elkjs/lib/elk.bundled.js").then(
    ({ default: ELK }) => new ELK(),
  );
  const elk = await engine;
  const layout = await elk.layout({
    id: "sheet",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]",
      ...spacing,
      "elk.layered.mergeEdges": "true",
    },
    children: items.map((item) => ({
      id: item.id,
      width: w,
      height: h,
    })),
    edges: edges.map(({ from, to }, i) => ({
      id: String(i),
      sources: [from.id],
      targets: [to.id],
    })),
  });
  const positions = new Map();

  for (const node of layout.children) positions.set(node.id, node);

  const boxes = items.map((item) => {
    const { x, y } = positions.get(item.id);

    return { item, x, y, w, h };
  });
  return {
    boxes,
    width: layout.width,
    height: layout.height,
    lines: network(layout, edges, routes),
    routes,
  };
}

// An authored column is one rank, even when travelling vertically through rows.
export function studyPlan({ columns }, width, direction, compact, studyHeight) {
  const vertical = isVertical(direction);
  const reverse = isReversed(direction);
  const gap = 64;
  const slots = compact
    ? 1
    : vertical
      ? Math.max(...columns.map((column) => column.length))
      : columns.length;
  const available = width - (compact ? 42 : 72);
  const w = clamp(Math.floor((available + gap) / slots) - gap, 224, 290);
  const crossGap = compact && vertical ? 16 : gap;
  const boxes = [];
  let length = 0;
  let breadth = 0;

  // Measure each rank along and across the path before centering its siblings.
  const ranks = columns.map((column) => {
    const start = boxes.length;
    const offset = length;
    let span = -crossGap;
    let depth = 0;
    const cardWidth =
      compact && vertical && column.length > 1
        ? Math.max(
            148,
            Math.floor((available + crossGap) / column.length) - crossGap,
          )
        : w;

    for (const item of column) {
      const h = studyHeight(item);
      boxes.push({ item, w: cardWidth, h });
      span += crossGap + (vertical ? cardWidth : h);
      depth = Math.max(depth, vertical ? h : cardWidth);
    }

    length += depth + gap;
    breadth = Math.max(breadth, span);

    return { start, end: boxes.length, offset, span, depth };
  });
  length -= gap;

  for (const { start, end, offset, span, depth } of ranks) {
    const along = reverse ? length - offset - depth : offset;
    let across = (breadth - span) / 2;

    for (let i = start; i < end; i++) {
      const box = boxes[i];
      box.x = vertical ? across : along;
      box.y = vertical ? along + (depth - box.h) / 2 : across;
      across += crossGap + (vertical ? box.w : box.h);
    }
  }

  return {
    boxes,
    width: vertical ? breadth : length,
    height: vertical ? length : breadth,
  };
}
