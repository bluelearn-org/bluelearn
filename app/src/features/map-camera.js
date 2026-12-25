// A camera is { x, y, scale }: the world point at the centre of the screen and
// the screen pixels per world pixel. A box is { x, y, w, h }: its centre and
// its size in world pixels. A screen is { width, height } in CSS pixels.
// Limits are { min, max } scales.

export function toScreen(camera, screen, point) {
  return {
    x: (point.x - camera.x) * camera.scale + screen.width / 2,
    y: (point.y - camera.y) * camera.scale + screen.height / 2,
  };
}

export function toWorld(camera, screen, point) {
  return {
    x: camera.x + (point.x - screen.width / 2) / camera.scale,
    y: camera.y + (point.y - screen.height / 2) / camera.scale,
  };
}

export function viewBox(camera, screen) {
  return {
    x: camera.x,
    y: camera.y,
    w: screen.width / camera.scale,
    h: screen.height / camera.scale,
  };
}

// The distance comes from the scale of the camera it receives. A drag that
// passes the current camera on every move keeps the map under the pointer.
export function pan(camera, dx, dy) {
  return {
    x: camera.x - dx / camera.scale,
    y: camera.y - dy / camera.scale,
    scale: camera.scale,
  };
}

export function zoomAt(camera, screen, point, factor, limits) {
  const anchor = toWorld(camera, screen, point);
  const scale = clampScale(camera.scale * factor, limits);

  return {
    x: anchor.x - (point.x - screen.width / 2) / scale,
    y: anchor.y - (point.y - screen.height / 2) / scale,
    scale,
  };
}

export function clamp(camera, bounds, limits) {
  return {
    x: within(camera.x, bounds.x - bounds.w / 2, bounds.x + bounds.w / 2),
    y: within(camera.y, bounds.y - bounds.h / 2, bounds.y + bounds.h / 2),
    scale: clampScale(camera.scale, limits),
  };
}

export function fit(box, screen, margin = 0) {
  const scale = Math.min(
    (screen.width - margin * 2) / box.w,
    (screen.height - margin * 2) / box.h,
  );

  return { x: box.x, y: box.y, scale };
}

// A place holds the view while it nearly fills the screen and the centre of
// the view is near the centre of the place. The weight is 1 for a place that
// fits the screen exactly, seen from its centre. It falls to 0 when the place
// is half or twice that size, or when the distance reaches half its longer side.
export function hold(camera, screen, places) {
  let held = null;

  for (const place of places) {
    const size = Math.max(
      (place.w * camera.scale) / screen.width,
      (place.h * camera.scale) / screen.height,
    );
    const presence = 1 - Math.abs(Math.log2(size));
    const reach = Math.max(place.w, place.h) / 2;
    const nearness =
      1 - Math.hypot(place.x - camera.x, place.y - camera.y) / reach;
    const weight = presence * nearness;

    if (presence > 0 && nearness > 0 && weight > (held?.weight ?? 0))
      held = { place, weight };
  }

  return held;
}

// The camera a hold eases toward covers the weight's share of the way to the
// centre of the place.
export function settle(camera, held) {
  return {
    x: camera.x + (held.place.x - camera.x) * held.weight,
    y: camera.y + (held.place.y - camera.y) * held.weight,
    scale: camera.scale,
  };
}

export function between(from, to, t) {
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    scale: from.scale * (to.scale / from.scale) ** t,
  };
}

function clampScale(scale, limits) {
  return within(scale, limits.min, limits.max);
}

function within(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
