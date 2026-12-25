// Rectangles use their top-left world corner. The camera translates in screen pixels.
export function createCamera(
  viewportEl,
  worldEl,
  { minScale = 0.25, maxScale = 1.6, onChange } = {},
) {
  const controller = new AbortController();
  const { signal } = controller;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const touchAction = viewportEl.style.touchAction;
  let x = 0;
  let y = 0;
  let scale = clamp(1);
  let drag = null;
  let traveling = false;

  viewportEl.style.touchAction = "none";
  worldEl.style.transformOrigin = "0 0";
  paint(false);

  viewportEl.addEventListener("pointerdown", start, { signal });
  viewportEl.addEventListener("pointermove", move, { signal });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    viewportEl.addEventListener(type, finish, { signal });
  }
  window.addEventListener("blur", release, { signal });
  viewportEl.addEventListener("wheel", wheel, { passive: false, signal });
  worldEl.addEventListener("transitionend", (event) => {
    if (event.target === worldEl && event.propertyName === "transform") traveling = false;
  }, { signal });

  return {
    fitRect,
    focusRect,
    zoomBy: (factor) => zoomTo(scale * factor),
    zoomTo,
    reset: () => place(0, 0, clamp(1), true),
    restore: (pose) => place(pose.x, pose.y, pose.scale, false),
    getView,
    destroy() {
      controller.abort();
      release();
      viewportEl.style.touchAction = touchAction;
    },
  };

  function fitRect(rect, pad = 48, animate = true) {
    const view = viewportEl.getBoundingClientRect();
    const fit = Math.min(
      (view.width - 2 * pad) / rect.w,
      (view.height - 2 * pad) / rect.h,
    );

    center(rect, view, clamp(fit), animate);
  }

  function focusRect(rect, targetScale = null, animate = true) {
    const view = viewportEl.getBoundingClientRect();
    const fit = Math.min(view.width / rect.w, view.height / rect.h);

    center(rect, view, clamp(targetScale ?? Math.min(scale, fit)), animate);
  }

  function center(rect, view, nextScale, animate) {
    place(
      view.width / 2 - (rect.x + rect.w / 2) * nextScale,
      view.height / 2 - (rect.y + rect.h / 2) * nextScale,
      nextScale,
      animate,
    );
  }

  function zoomTo(nextScale) {
    const { width, height } = viewportEl.getBoundingClientRect();
    zoomAt(nextScale, width / 2, height / 2, true);
  }

  function zoomAt(value, cx, cy, animate) {
    const nextScale = clamp(value);

    if (nextScale === scale) return;

    const ratio = nextScale / scale;
    place(cx - (cx - x) * ratio, cy - (cy - y) * ratio, nextScale, animate);
  }

  function getView() {
    return { x, y, scale, percent: Math.round(scale * 100) };
  }

  function clamp(value) {
    return Math.min(maxScale, Math.max(minScale, value));
  }

  function place(nextX, nextY, nextScale, animate) {
    x = nextX;
    y = nextY;
    scale = nextScale;
    paint(animate);
    onChange?.(getView());
  }

  function paint(animate) {
    traveling = animate && !reduced.matches;
    worldEl.style.transition = traveling
      ? "transform 260ms var(--motion-ease-out, ease-out)"
      : "none";
    worldEl.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
  }

  // A gesture mid-transition takes over at the visible pose, not its destination.
  function takeOver() {
    if (!traveling) return;

    const matrix = new DOMMatrixReadOnly(getComputedStyle(worldEl).transform);
    place(matrix.e, matrix.f, matrix.a, false);
  }

  function start(event) {
    if (drag || !event.isPrimary || event.button !== 0) return;
    if (event.target.closest("button, a, input, select, textarea, [data-no-pan]")) return;

    event.preventDefault();
    takeOver();
    drag = { id: event.pointerId, dx: event.clientX - x, dy: event.clientY - y };
    viewportEl.setPointerCapture(drag.id);
    viewportEl.classList.add("is-panning");
  }

  function move(event) {
    if (event.pointerId !== drag?.id) return;

    place(event.clientX - drag.dx, event.clientY - drag.dy, scale, false);
  }

  function finish(event) {
    if (event.pointerId === drag?.id) release();
  }

  function release() {
    if (!drag) return;

    const { id } = drag;
    drag = null;
    viewportEl.classList.remove("is-panning");

    if (viewportEl.hasPointerCapture(id)) viewportEl.releasePointerCapture(id);
  }

  function wheel(event) {
    if (!event.ctrlKey && !event.metaKey && event.target.closest("[data-no-pan]")) return;

    event.preventDefault();

    if (drag || !event.deltaY) return;

    takeOver();
    const view = viewportEl.getBoundingClientRect();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.height : 1;
    const factor = Math.exp(-event.deltaY * unit * 0.002);
    zoomAt(scale * factor, event.clientX - view.left, event.clientY - view.top, false);
  }
}
