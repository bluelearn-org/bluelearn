import { passNotice } from "../primitives/notice.js";
import { deskCamera } from "./desk-camera.js";
import { lead, stroke, strokeWithMid } from "./desk-wires.js";

const controls = `
  [data-no-pan], .dp-inline-editor, .dp-wire-pill, .dp-wire-popover,
  .dp-selection-bar, .dp-island-actions, input, textarea, select, a,
  button:not(.dp-node, [data-port], [data-island-drag])
`;

export function canvasGestures(
  work,
  { signal, move, connect, moveIsland, quickCreate, selectMulti },
) {
  let withdrawHint;
  const pose = { x: 0, y: 0, zoom: 1 };
  let view;
  let gesture;
  let source;
  let suppressClick = false;

  function mount(board, nodes, editable) {
    cancel();

    const byId = new Map();
    const readout = work.querySelector('[data-zoom="reset"]');

    // DOM endpoints are strings, including the virtual nodes for folded plates.
    for (const node of nodes) byId.set(String(node.id), node);

    view = {
      board,
      surface: board.parentElement,
      camera: deskCamera(board, readout, pose),
      nodes,
      byId,
      editable,
    };
  }

  function cancel() {
    interrupt();
    view = undefined;
  }

  function reveal(target, port) {
    const node =
      typeof target === "object" ? target : view.byId.get(String(target));

    view.camera.reveal(node, port);
  }

  function press(event) {
    if (gesture || !event.isPrimary || event.button !== 0) return;

    suppressClick = false;

    if (!view?.surface.contains(event.target) || event.target.closest(controls))
      return;

    const button = event.target.closest(
      "[data-port], .dp-node, [data-island-drag]",
    );

    if (button && !view.editable) return;
    if (source && button && button !== source) return;
    if (button?.matches(".dp-node") && event.shiftKey) return;
    if (button?.hasAttribute("data-island-drag") && !moveIsland) return;
    if (!button && event.target !== view.surface && event.target !== view.board)
      return;

    const handle = button || view.surface;
    let mode = "pan";

    if (button) mode = button.hasAttribute("data-port") ? "link" : "move";

    handle.setPointerCapture(event.pointerId);
    gesture = {
      mode,
      handle,
      pointer: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: pose.x,
      y: pose.y,
      moved: false,
    };
  }

  function track(event) {
    const g = gesture;

    if (!g || g.pointer !== event.pointerId) return;

    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    const drop = event.type === "pointerup";

    if (!g.moved && Math.hypot(dx, dy) < 4) {
      if (drop) release();

      return;
    }

    if (!g.moved) {
      g.moved = true;

      if (g.mode === "move") beginMove(g);
      if (g.mode === "link") beginLink(g);
    }

    if (drop) release();

    if (g.mode === "pan") view.camera.pan(g.x + dx, g.y + dy);
    else if (g.mode === "move") moveItems(g, dx, dy, drop);
    else pointLink(g, event, drop);
  }

  function release(cancelled = false) {
    const g = gesture;

    if (!g) return;

    gesture = undefined;
    // Pointer capture can send a click to the original button even after a drag.
    suppressClick = cancelled || g.moved;

    if (g.handle.hasPointerCapture(g.pointer))
      g.handle.releasePointerCapture(g.pointer);

    g.root?.classList.remove("dp-moving");
    g.target?.classList.remove("dp-target");
    g.draft?.remove();

    if (cancelled && g.root) position(g, 0, 0);
  }

  function interrupt() {
    release(true);
    setSource();
  }

  function beginMove(g) {
    g.islandId = g.handle.dataset.islandDrag;
    g.root = g.islandId ? g.handle.closest(".dp-island") : g.handle;
    g.root.classList.add("dp-moving");
    g.node = view.byId.get(g.handle.dataset.node);

    // Only copy moving coordinates. The model stays untouched until drop.
    g.moving = new Map();
    g.nodes = view.nodes.map((node) => {
      const moves = g.islandId
        ? node.islandId === g.islandId || node.id === g.islandId
        : node === g.node;

      if (!moves) return node;

      const preview = { ...node };
      g.moving.set(String(node.id), preview);

      return preview;
    });

    g.parts = [g.root];

    for (const part of view.board.querySelectorAll(
      ".dp-node, [data-port], [data-media]",
    )) {
      const id = part.dataset.node ?? part.dataset.port ?? part.dataset.media;

      if (g.moving.has(id) && !g.root.contains(part)) g.parts.push(part);
    }

    // Collapsed connections can share endpoints. Route each pair once per frame.
    g.wires = new Map();
    for (const part of view.board.querySelectorAll(
      "path[data-from][data-to], .dp-wire-pill[data-from][data-to]",
    )) {
      const { from, to } = part.dataset;

      if (!g.moving.has(from) && !g.moving.has(to)) continue;

      const key = `${from}\0${to}`;
      let wire = g.wires.get(key);

      if (!wire) {
        wire = {
          a: g.moving.get(from) ?? view.byId.get(from),
          b: g.moving.get(to) ?? view.byId.get(to),
          paths: [],
          pills: [],
        };
        g.wires.set(key, wire);
      }

      if (part.matches("path")) wire.paths.push(part);
      else wire.pills.push(part);
    }
  }

  function position(g, dx, dy) {
    const transform = dx || dy ? `translate(${dx}px, ${dy}px)` : "";

    for (const part of g.parts) part.style.transform = transform;

    for (const [id, preview] of g.moving) {
      const original = view.byId.get(id);
      preview.x = original.x + dx;
      preview.y = original.y + dy;
    }

    for (const { a, b, paths, pills } of g.wires.values()) {
      let d;

      if (pills.length) {
        const wire = strokeWithMid(a, b, g.nodes);
        d = wire.d;

        for (const pill of pills) {
          pill.style.left = `${wire.mid[0]}px`;
          pill.style.top = `${wire.mid[1]}px`;
        }
      } else d = stroke(a, b, g.nodes);

      for (const path of paths) path.setAttribute("d", d);
    }
  }

  function moveItems(g, dx, dy, drop) {
    dx /= pose.zoom;
    dy /= pose.zoom;

    if (!g.islandId) {
      dx = Math.round(g.node.x + dx) - g.node.x;
      dy = Math.round(g.node.y + dy) - g.node.y;
    }

    if (!drop) return position(g, dx, dy);

    if (g.islandId) moveIsland(g.islandId, dx, dy);
    else move(g.node, g.node.x + dx, g.node.y + dy);

    // Only a successful save replaces the board.
    if (g.root.isConnected) position(g, 0, 0);
  }

  function setSource(button) {
    if (source === button) return;

    withdrawHint?.();
    withdrawHint = undefined;

    source?.setAttribute("aria-pressed", "false");
    source = button;
    source?.setAttribute("aria-pressed", "true");
    view.board.classList.toggle("dp-linking", !!source);
  }

  function beginLink(g) {
    const svg = view.board.querySelector(".dp-lines");

    setSource(g.handle);
    g.origin = view.byId.get(source.dataset.port);
    g.draft = document.createElementNS(svg.namespaceURI, "path");
    g.draft.setAttribute("marker-end", "url(#dp-walk)");
    g.draft.dataset.light = "trail";
    svg.append(g.draft);
  }

  function pointLink(g, event, drop) {
    const hit = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest("[data-node], [data-port]");
    let target;

    if (hit && view.board.contains(hit)) {
      const id = hit.dataset.node ?? hit.dataset.port;

      if (id !== source.dataset.port)
        target = view.board.querySelector(`[data-node="${id}"]`);
    }

    if (drop) return finishLink(target);

    if (g.target !== target) {
      g.target?.classList.remove("dp-target");
      g.target = target;
      target?.classList.add("dp-target");
    }

    g.draft.setAttribute("d", lead(g.origin, view.camera.world(event)));
  }

  function finishLink(button) {
    const from = Number(source.dataset.port);
    const to = button && Number(button.dataset.node ?? button.dataset.port);

    setSource();

    if (button && from !== to) connect(from, to);
  }

  function click(event) {
    const button = event.target.closest("button, .dp-node, [data-island-drag]");

    if (!button || !view?.board.isConnected) return;

    const action = button.dataset.zoom;

    if (action) {
      if (!gesture) view.camera.adjust(action, view.nodes);

      return;
    }

    if (!view.editable || !view.board.contains(button)) return;
    if (event.target.closest(controls)) return;

    if (gesture || (suppressClick && event.detail)) {
      event.preventDefault();
      event.stopPropagation();

      return;
    }

    if (!button.matches(".dp-node, [data-port]")) return;

    if (event.shiftKey && selectMulti && button.matches(".dp-node")) {
      event.preventDefault();
      event.stopPropagation();
      setSource();
      selectMulti(Number(button.dataset.node), true);
    } else if (source) {
      event.stopPropagation();
      finishLink(button);
    } else if (button.hasAttribute("data-port")) {
      setSource(button);
      withdrawHint = passNotice("Select the next card. Escape cancels.");
    }
  }

  const on = (element, type, handler, options) =>
    element.addEventListener(type, handler, { signal, ...options });

  on(work, "pointerdown", press);
  on(work, "pointermove", track);
  on(work, "pointerup", track);
  on(work, "click", click, { capture: true });
  on(work, "dblclick", (event) => {
    if (!quickCreate || !view?.editable || gesture || source || suppressClick)
      return;
    if (event.target !== view.board && event.target !== view.surface) return;
    if (event.target.closest(controls)) return;

    const { x, y } = view.camera.world(event);
    event.preventDefault();
    quickCreate(x, y);
  });
  on(work, "dragstart", (event) => {
    if (view?.board.contains(event.target) && !event.target.closest(controls))
      event.preventDefault();
  });
  on(work, "focusin", (event) => {
    const button = event.target;

    if (gesture || !view?.board.contains(button)) return;
    if (!button.matches(":focus-visible")) return;

    if (
      button.matches(
        ".dp-wire-pill, [data-island-drag], .dp-island :is(input, button), [data-media]",
      )
    ) {
      const box = button.getBoundingClientRect();
      const bounds = view.surface.getBoundingClientRect();

      if (
        box.left < bounds.left ||
        box.right > bounds.right ||
        box.top < bounds.top ||
        box.bottom > bounds.bottom
      )
        view.camera.pan(
          pose.x + bounds.left + (bounds.width - box.width) / 2 - box.left,
          pose.y + bounds.top + (bounds.height - box.height) / 2 - box.top,
        );

      return;
    }

    const { node, port } = button.dataset;

    if (node || port) reveal(Number(node ?? port), !!port);
  });
  on(
    work,
    "wheel",
    (event) => {
      if (!view?.surface.contains(event.target) || event.target.closest(controls))
        return;

      event.preventDefault();

      if (!gesture) view.camera.wheel(event);
    },
    { passive: false },
  );

  for (const type of ["pointercancel", "lostpointercapture"]) {
    on(document, type, (event) => {
      if (gesture?.pointer === event.pointerId) interrupt();
    });
  }

  on(document, "keydown", (event) => {
    if (event.key === "Escape") interrupt();
  });
  on(window, "blur", interrupt);
  signal.addEventListener("abort", cancel, { once: true });

  return { mount, cancel, reveal, viewport: () => view.camera.viewport() };
}
