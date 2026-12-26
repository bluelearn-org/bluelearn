import { cardHeight, cardWidth } from "./desk-geometry.js";

export function deskCamera(board, readout, pose) {
  const surface = board.parentElement;

  function pan(x, y) {
    pose.x = x;
    pose.y = y;
    board.style.transform = `translate(${x}px, ${y}px) scale(${pose.zoom})`;
    surface.style.backgroundPosition = `${x}px ${y}px`;
  }

  function place(x, y, zoom) {
    const grid = 16 * zoom;

    pose.zoom = zoom;
    board.style.setProperty("--dp-zoom", zoom);
    surface.style.backgroundSize = `${grid}px ${grid}px`;
    readout.textContent = `${Math.round(zoom * 100)}%`;
    pan(x, y);
  }

  function viewport() {
    const { x, y, zoom } = pose;

    return { x: -x / zoom, y: -y / zoom, width: surface.clientWidth / zoom };
  }

  function origin() {
    const rect = surface.getBoundingClientRect();

    return {
      x: rect.left + surface.clientLeft,
      y: rect.top + surface.clientTop,
    };
  }

  function local(event) {
    const { x, y } = origin();

    return { x: event.clientX - x, y: event.clientY - y };
  }

  function world(event) {
    const point = local(event);

    return {
      x: (point.x - pose.x) / pose.zoom,
      y: (point.y - pose.y) / pose.zoom,
    };
  }

  function limit(value) {
    // Fit can go below the manual minimum. Zooming out mustn't zoom back in.
    const minimum = Math.min(0.1, pose.zoom);

    return Math.max(minimum, Math.min(2, value));
  }

  function scale(value, cx, cy) {
    const zoom = limit(value);

    if (zoom === pose.zoom) return;

    const ratio = zoom / pose.zoom;
    place(cx - (cx - pose.x) * ratio, cy - (cy - pose.y) * ratio, zoom);
  }

  // Keep the board point under the old midpoint beneath the new one. The caller
  // holds the surface origin, so a pinch never forces layout between moves.
  function pinch(before, after, from) {
    const zoom = limit(pose.zoom * (after.distance / before.distance));
    const ratio = zoom / pose.zoom;
    const x = after.x - from.x - (before.x - from.x - pose.x) * ratio;
    const y = after.y - from.y - (before.y - from.y - pose.y) * ratio;

    if (zoom === pose.zoom) pan(x, y);
    else place(x, y, zoom);
  }

  function wheel(event) {
    const { x, y } = local(event);
    let delta = event.deltaY;

    if (event.deltaMode === 1) delta *= 16;
    if (event.deltaMode === 2) delta *= surface.clientHeight;

    scale(pose.zoom * Math.exp(-delta * 0.002), x, y);
  }

  function adjust(action, nodes) {
    const cx = surface.clientWidth / 2;
    const cy = surface.clientHeight / 2;

    if (action === "reset") return scale(1, cx, cy);
    if (action === "in") return scale(pose.zoom * 1.2, cx, cy);
    if (action === "out") return scale(pose.zoom / 1.2, cx, cy);

    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;

    for (const node of nodes) {
      left = Math.min(left, node.x);
      right = Math.max(right, node.x + cardWidth);
      top = Math.min(top, node.y);
      bottom = Math.max(bottom, node.y + cardHeight);
    }

    const zoom = Math.min(
      1,
      surface.clientWidth / (right - left + 80),
      surface.clientHeight / (bottom - top + 80),
    );

    place(
      cx - ((left + right) * zoom) / 2,
      cy - ((top + bottom) * zoom) / 2,
      zoom,
    );
  }

  function reveal(node, port = false) {
    const { x, y, zoom } = pose;
    const width = surface.clientWidth;
    const height = surface.clientHeight;
    const cx = (node.x + (port ? cardWidth : cardWidth / 2)) * zoom;
    const cy = (node.y + cardHeight / 2) * zoom;
    const dx = (port ? 24 : cardWidth / 2 + 24) * zoom;
    const dy = (port ? 24 : cardHeight / 2 + 12) * zoom;
    const outsideX = x + cx < dx || x + cx > width - dx;
    const outsideY = y + cy < dy || y + cy > height - dy;

    if (!outsideX && !outsideY) return;

    pan(outsideX ? width / 2 - cx : x, outsideY ? height / 2 - cy : y);
  }

  place(pose.x, pose.y, pose.zoom);

  return { pan, pinch, origin, viewport, world, wheel, adjust, reveal };
}
