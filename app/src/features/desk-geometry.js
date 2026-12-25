export const cardWidth = 224;
export const cardHeight = 168;
export const FOLDED_ISLAND_SIZE = { w: 264, h: 152 };

const gap = 56;
const padX = 32;
const padTop = 76;
const padBottom = 32;
const minOpenWidth = 360;

function isBoard(value) {
  return (
    Array.isArray(value?.nodes) &&
    Array.isArray(value.links) &&
    value.nodes.every(
      (node) =>
        (Number.isFinite(node?.x) && Number.isFinite(node.y)) ||
        (Number.isFinite(node?.col) && Number.isFinite(node.row)),
    )
  );
}

// Check the whole board before upgrading any part of a legacy snapshot.
export function unpackBoard(board) {
  if (!isBoard(board)) return false;

  board.islands = Array.isArray(board.islands) ? board.islands : [];

  // The original grid placed a card 32px inside each 288 by 208 cell.
  for (const node of board.nodes) {
    if (Number.isFinite(node.x) && Number.isFinite(node.y)) continue;

    node.x = node.col * 288 + 32;
    node.y = node.row * 208 + 32;
    delete node.col;
    delete node.row;
  }

  for (const [i, link] of board.links.entries()) {
    if (Array.isArray(link))
      board.links[i] = { from: link[0], to: link[1], kind: "order" };
  }

  return true;
}

export function islandBounds(island, nodes) {
  if (island.folded)
    return { x: island.x, y: island.y, ...FOLDED_ISLAND_SIZE };

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  for (const node of nodes) {
    if (node.islandId !== island.id) continue;

    left = Math.min(left, node.x);
    top = Math.min(top, node.y);
    right = Math.max(right, node.x + cardWidth);
    bottom = Math.max(bottom, node.y + cardHeight);
  }

  if (left === Infinity)
    return { x: island.x, y: island.y, w: 320, h: 240 };

  return {
    x: left - padX,
    y: top - padTop,
    w: Math.max(right - left + 2 * padX, minOpenWidth),
    h: bottom - top + padTop + padBottom,
  };
}

function vacancy(nodes, islands, w, h, origin, columns, rowStep) {
  // enough: scan cards per island on insertion; index membership if bulk pastes stall.
  const boxes = [];

  for (const island of islands) {
    boxes.push(islandBounds(island, nodes));

    // Keep the opening space clear even while a frame is folded.
    if (island.folded)
      boxes.push(islandBounds({ ...island, folded: false }, nodes));
  }

  let x;
  let y = origin.y;
  const overlaps = (box) =>
    x < box.x + (box.w ?? cardWidth) + 32 &&
    box.x < x + w + 32 &&
    y < box.y + (box.h ?? cardHeight) + 24 &&
    box.y < y + h + 24;

  for (;;) {
    let next = Infinity;
    for (let i = 0; i < columns; i++) {
      x = origin.x + i * (w + gap);
      const hit = boxes.find(overlaps) ?? nodes.find(overlaps);

      if (!hit) return { x, y };

      next = Math.min(next, hit.y + (hit.h ?? cardHeight) + 24);
    }

    // Skip entire blocked rows, even when a frame spans distant cards.
    y += Math.ceil((next - y) / rowStep) * rowStep;
  }
}

export function freeRegion(nodes, islands, w, h, origin = { x: 32, y: 32 }) {
  return vacancy(nodes, islands, w, h, origin, 1, 1);
}

export function firstSpace(nodes, width = cardWidth, origin, islands = []) {
  const start = {
    x: Math.round((origin?.x ?? 0) + 32),
    y: Math.round((origin?.y ?? 0) + 32),
  };
  const columns = Math.max(1, Math.floor(width / (cardWidth + gap)));

  return vacancy(
    nodes,
    islands,
    cardWidth,
    cardHeight,
    start,
    columns,
    cardHeight + gap,
  );
}

export function islandGrid(board, count) {
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const dx = cardWidth + gap;
  const dy = cardHeight + gap;
  const { x, y } = freeRegion(
    board.nodes,
    board.islands ?? [],
    columns * dx - gap + 2 * padX,
    rows * dy - gap + padTop + padBottom,
  );

  return (i) => ({
    x: x + padX + (i % columns) * dx,
    y: y + padTop + Math.floor(i / columns) * dy,
  });
}
