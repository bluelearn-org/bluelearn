import { href } from "../../shared.js";
import { authorName, editionLink } from "../features/editions.js";
import { createCamera } from "./camera.js";
import { layoutSurface } from "./layout.js";
import { layoutIslands } from "./islands.js";
import { projectIsland } from "./model.js";
import { layoutSolar } from "./solar.js";
import { buildSurfaceWires } from "./wires.js";

const gap = 14;
const zoomStep = 1.2;

export function mountAtlasStage(shell, { signal, onVisit, onPick, onDismiss }) {
  const viewport = shell.querySelector(".atl-stage");
  const find = (selector) => viewport.querySelector(selector);
  const world = find(".atl-world");
  const top = find(".atl-top");
  const bottom = find(".atl-bottom");
  const panel = find(".atl-popover");
  const readout = find('[data-act="reset"]');
  const phone = window.matchMedia("(max-width: 767px)");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let view, layout, camera, space, anchor, panelSize, departure, arrival;
  const returnViews = new Map();
  let cooldown = 0;
  let press, approach;

  const smooth = () => view.prefs.motion === "smooth" && !reduced.matches;
  const observer = new ResizeObserver(() => {
    if (!view || viewport.hidden) return;

    const previous = space;
    measure();

    if (previous && previous.width === space.width && previous.height === space.height &&
        previous.start === space.start && previous.end === space.end) return;

    returnViews.clear();
    frame(false);
  });
  observer.observe(viewport);
  observer.observe(top);
  observer.observe(bottom);
  phone.addEventListener("change", changeScreen, { signal });
  reduced.addEventListener("change", stopTransition, { signal });
  viewport.addEventListener("pointerdown", (event) => {
    approach = null;
    press = { x: event.clientX, y: event.clientY };
  }, { signal });
  viewport.addEventListener("click", click, { signal });
  world.addEventListener("dblclick", event => {
    const card = event.target.closest(".atl-card.is-request");

    if (card && card.dataset.guide === view.guide?.slug)
      panel.querySelector("a").click();
  }, { signal });
  world.addEventListener("focusin", followFocus, { signal });
  for (const type of ["pointerover", "pointerout", "focusin", "focusout"])
    world.addEventListener(type, traceCard, { signal });
  // Keep the tail of a trackpad gesture from zooming through two worlds.
  viewport.addEventListener("wheel", event => {
    if (!camera || event.target.closest("[data-no-pan]")) return;

    const now = performance.now();

    if (now < cooldown) {
      event.preventDefault();
      event.stopImmediatePropagation();

      return;
    }

    if (event.deltaY >= 0) approach = null;
    else if (!approach || now - approach.time > 300) approach = { pose: camera.getView(), time: now };
    else approach.time = now;
  }, { passive: false, capture: true, signal });
  shell.addEventListener("wheel", wheel, { passive: true, signal });
  signal.addEventListener("abort", () => {
    observer.disconnect();
    stopTransition();
    camera?.destroy();
  }, { once: true });
  changeScreen();

  return { render };

  function changeScreen() {
    camera?.destroy();
    camera = null;
    world.style.removeProperty("transform");
    world.style.removeProperty("transition");
    world.scrollTop = 0;
    panel.style.removeProperty("left");
    panel.style.removeProperty("top");
    panel.style.removeProperty("max-height");

    // enough: 1%–240% covers the largest surfaces and detailed card reading; revisit for denser or variable-size cards.
    if (!phone.matches)
      camera = createCamera(viewport, world, { minScale: 0.01, maxScale: 2.4, onChange: moved });

    if (view) render(view, true);
  }

  function render(next, reset = false) {
    const previous = view;
    const { model, body, guide, prefs, island, all } = next;
    const altitude = !body ? "orbit" : body.islands.length && !island && !all ? "sea" : "surface";
    const switched = previous && (previous.body?.id !== body?.id ||
      previous.island?.id !== island?.id || previous.all !== all);
    const rebuild = reset || previous?.model !== model || switched ||
      previous.prefs.density !== prefs.density || (body && (
        previous.prefs.dir !== prefs.dir || previous.prefs.standalone !== prefs.standalone ||
        previous.prefs.near !== prefs.near
      ));
    view = next;

    if (rebuild || !smooth()) stopTransition();
    const animate = previous && !reset && smooth() && !viewport.hidden;
    const outgoing = switched && camera && {
      scene: world.firstElementChild,
      layout,
      pose: camera.getView(),
      transform: getComputedStyle(world).transform,
    };

    if (switched) cooldown = performance.now() + (smooth() ? 620 : 180);
    if (reset || previous?.model !== model || previous?.prefs.density !== prefs.density)
      returnViews.clear();

    anchor = null;
    viewport.dataset.altitude = altitude;
    viewport.style.setProperty("--bp-hue", body?.hue ?? 235);
    find("[data-home]").hidden = Boolean(body);
    find('[data-act="orbit"]').hidden = !body;
    const up = find('[data-act="up"]');
    const parent = find('[data-act="islands"]');
    const current = find("[data-current]");
    if (body) current.style.setProperty("--landmark", `url("${island ? islandArt : planetArt(body)}")`);

    up.hidden = !body;
    up.querySelector("span").textContent = island || all ? "Islands" : "Orbit";
    parent.hidden = !island && !all;
    parent.textContent = body?.title ?? "";
    current.hidden = !body;
    current.textContent = all ? "Full graph" : island?.title ?? body?.title ?? "";
    find('[data-act="copy-body"]').hidden = !body;
    find('[data-act="all"]').hidden = altitude !== "sea";
    find(".atl-tools .atl-options").hidden = altitude !== "surface";
    find(".atl-legend").hidden = altitude !== "surface";
    find(".atl-hint").hidden = altitude === "surface";
    find(".atl-hint span").textContent = body
      ? "Choose an island or zoom in to land" : "Choose a planet or zoom in to explore";

    if (rebuild) {
      let scene;

      if (altitude === "orbit") {
        layout = layoutSolar(model, prefs);
        scene = solarScene(layout, view, phone.matches);
      } else if (altitude === "sea") {
        layout = layoutIslands(body.islands);
        scene = islandScene(layout, view, phone.matches);
      } else {
        const surface = island ? projectIsland(body, island, model) : body;
        layout = layoutSurface(surface, prefs);
        scene = surfaceScene(layout, { ...view, body: surface }, phone.matches);
      }

      world.replaceChildren(scene);
      world.scrollTop = 0;
    }

    if (guide) {
      anchor = body ? layout.cardBySlug.get(guide.slug) :
        circleBox(layout.asteroids.find(({ slug }) => slug === guide.slug));
    }

    if (rebuild || previous?.guide !== guide) {
      markSelection(world, guide, prefs.near);
      panel.hidden = !guide;

      if (guide) preview(panel, view);
    }

    if (viewport.hidden) return;

    measure();

    if (rebuild) {
      const into = outgoing && locationBox(outgoing.layout, next);
      const back = outgoing && locationBox(layout, previous);

      if (into || (outgoing && outgoing.layout.places && all))
        returnViews.set(previous.body?.id ?? "orbit", approach?.pose ?? outgoing.pose);

      approach = null;
      const saved = (back || (previous?.all && altitude === "sea")) && returnViews.get(body?.id ?? "orbit");

      if (saved && !guide) camera.restore(saved);
      else frame(false);

      if (animate && outgoing) fly(outgoing, into, back);
      else if (animate) arrival = world.firstElementChild.animate([{ opacity: 0 }, { opacity: 1 }], 240);
    } else if (guide && guide !== previous.guide) frame(animate, true);
    else if (camera && guide) positionPanel(camera.getView());
  }

  function locationBox(map, target) {
    const planet = map.bodyPosById?.get(target.body?.id);

    if (planet) return circleBox(planet);

    return map.places?.get(target.island?.id);
  }

  // Both drawings travel about the same screen point. The child starts at the
  // size of its parent landmark; leaving runs the projection in reverse.
  function fly(old, into, back) {
    const end = camera.getView();
    const target = into || back;
    const parent = into ? old.pose : end;
    const child = into ? end : old.pose;
    const cx = space.width / 2, cy = space.height / 2;
    const x = target ? parent.x + (target.x + target.w / 2) * parent.scale : cx;
    const y = target ? parent.y + (target.y + target.h / 2) * parent.scale : cy;
    const ratio = target ? Math.min(0.55, target.w * parent.scale / Math.min(space.width, space.height)) : 0.85;
    const small = new DOMMatrix().translate(x, y).scale(ratio)
      .translate(child.x - cx, child.y - cy).scale(child.scale);
    const large = new DOMMatrix().translate(cx, cy).scale(1 / ratio)
      .translate(parent.x - x, parent.y - y).scale(parent.scale);
    const local = new DOMMatrix().translate(end.x, end.y).scale(end.scale).inverse();
    const timing = { duration: target ? 640 : 350, easing: "cubic-bezier(.35,.05,.15,1)" };

    old.scene.inert = true;
    viewport.insertBefore(old.scene, world);
    departure = old.scene.animate([
      { transform: old.transform, opacity: 1 },
      { opacity: 0.85, offset: 0.28 },
      { opacity: 0, offset: 0.8 },
      { transform: String(into ? large : small), opacity: 0 },
    ], timing);
    arrival = world.firstElementChild.animate([
      { transform: String(local.multiply(into ? small : large)), opacity: 0 },
      { opacity: 0.1, offset: 0.16 },
      { opacity: 1, offset: 0.7 },
      { transform: "none", opacity: 1 },
    ], timing);
    departure.onfinish = () => {
      old.scene.remove();
      departure = null;
    };
  }

  function stopTransition() {
    departure?.effect.target.remove();
    departure?.cancel();
    arrival?.cancel();
    departure = arrival = null;
  }

  function measure() {
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    const wideSky = !phone.matches && !view.body && !view.guide && width > 1080;
    const start = wideSky ? 4 : top.offsetTop + top.offsetHeight + 10;
    const end = phone.matches ? height - 10 : wideSky ? height - 4 : bottom.offsetTop - 10;
    space = { width, height, start, end };
    viewport.style.setProperty("--atl-top", `${top.offsetTop + top.offsetHeight + 10}px`);
    viewport.style.setProperty("--atl-bottom", `${phone.matches ? 10 : height - bottom.offsetTop + 10}px`);

    if (!panel.hidden) {
      panel.style.removeProperty("max-height");
      panelSize = { width: panel.offsetWidth, height: panel.offsetHeight };
    }

    if (phone.matches) world.style.bottom = panel.hidden ? "" : `${panelSize.height + gap}px`;
    else world.style.removeProperty("bottom");
  }

  function frame(animate, keepVisible = false) {
    if (!camera) {
      const card = world.querySelector(".is-selected");

      if (card) {
        const offset = card.getBoundingClientRect().top - world.getBoundingClientRect().top;
        world.scrollTo({
          top: world.scrollTop + offset - (world.clientHeight - card.offsetHeight) / 2,
          behavior: animate ? "smooth" : "instant",
        });
      }

      return;
    }

    const { width, height, start, end } = space;
    const rect = anchor ?? boundsRect(layout.bounds);

    // A click on a readable card (or rock) shouldn't move it under the pointer.
    if (keepVisible && anchor) {
      const pose = camera.getView();
      const x = pose.x + rect.x * pose.scale;
      const y = pose.y + rect.y * pose.scale;
      const right = x + rect.w * pose.scale;
      const room = Math.max(x, width - right);

      if ((!view.body || view.guide.requestId || pose.scale >= 0.75) && room >= panelSize.width + 2 * gap &&
          x >= gap && right <= width - gap && y >= start && y + rect.h * pose.scale <= end)
        return positionPanel(pose);
    }

    const reserved = anchor ? panelSize.width + gap : 0;
    const scale = Math.min(
      (width - reserved - 2 * gap) / rect.w,
      (end - start) / rect.h,
      anchor ? 1 : 1.35,
    );
    // Offset the focus, not the card: keep both it and the preview visible.
    camera.focusRect({
      ...rect,
      x: rect.x + reserved / (2 * scale),
      y: rect.y + (height - start - end) / (2 * scale),
    }, scale, animate);
  }

  function moved(pose) {
    const label = `${pose.percent}%`;

    if (readout.textContent !== label) {
      readout.textContent = label;
      world.style.setProperty("--atl-scale", pose.scale);
      world.classList.toggle("is-distant", pose.scale < 0.81);
    }

    if (!panel.hidden && space) positionPanel(pose);
  }

  function positionPanel({ x, y, scale }) {
    const { width, start, end } = space;
    const { width: w, height: h } = panelSize;
    let left = (width - w) / 2;
    let top = (start + end - h) / 2;
    let available = end - start;

    if (anchor) {
      const x1 = x + anchor.x * scale;
      const x2 = x1 + anchor.w * scale;
      const y1 = y + anchor.y * scale;
      const y2 = y1 + anchor.h * scale;
      left = x2 + gap;
      top = (y1 + y2 - h) / 2;

      if (left + w > width - gap) {
        if (x1 >= w + 2 * gap) left = x1 - w - gap;
        else {
          // At high zoom, neither side may fit. Use the larger vertical gap.
          const above = y1 - start - gap;
          const below = end - y2 - gap;
          available = Math.max(above, below);
          top = above > below ? y1 - gap - Math.min(h, available) : y2 + gap;
          left = (x1 + x2 - w) / 2;
        }
      }
    }

    panel.style.maxHeight = `${Math.min(available, end - start)}px`;
    panel.style.left = `${Math.max(gap, Math.min(left, width - w - gap))}px`;
    panel.style.top = `${Math.max(start, Math.min(top, end - Math.min(h, available)))}px`;
  }

  function wheel(event) {
    if (!camera || !event.defaultPrevented || !viewport.contains(event.target)) return;
    if (performance.now() < cooldown || event.target.closest("[data-no-pan]")) return;

    const { x, y, scale } = camera.getView();
    const { width, start, end } = space;
    const fit = Math.min((width - 2 * gap) / layout.bounds.width, (end - start) / layout.bounds.height, 1.35);

    if (event.deltaY > 0) {
      if (view.body && scale < fit * 0.76) ascend();

      return;
    }
    if (scale < Math.min(2.1, fit * 1.65) || view.guide) return;

    const rect = viewport.getBoundingClientRect();
    const cx = (event.clientX - rect.left - x) / scale;
    const cy = (event.clientY - rect.top - y) / scale;
    const planet = layout.bodies?.find(item => Math.hypot(item.x - cx, item.y - cy) < item.r * 1.6);
    const box = layout.boxes?.find(item => cx >= item.x && cx <= item.x + item.w &&
      cy >= item.y && cy <= item.y + item.h);

    if (planet) onVisit(planet.id);
    else if (box) onVisit(view.body.id, box.island.id);
  }

  function ascend() {
    onVisit(view.island || view.all ? view.body.id : null);
  }

  function click(event) {
    const button = event.target.closest("button");

    if (!button) {
      if (event.target.closest("[data-no-pan]")) return;
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;

      return onDismiss();
    }

    const { planet, island, guide, act } = button.dataset;

    if (planet) return onVisit(planet);
    if (island) return onVisit(view.body.id, island);
    if (guide) return onPick(guide);

    switch (act) {
      case "orbit": return onVisit(null);
      case "islands": return onVisit(view.body.id);
      case "all": return onVisit(view.body.id, "all");
      case "up": return ascend();
      case "dismiss": return onDismiss();
      case "plus": return camera.zoomBy(zoomStep);
      case "minus": return camera.zoomBy(1 / zoomStep);
      case "reset": return camera.zoomTo(1);
      case "fit":
        onDismiss();

        return frame(smooth());
    }
  }

  function traceCard(event) {
    if (!camera || !view.body || view.guide || event.pointerType === "touch") return;

    const leaving = event.type === "pointerout" || event.type === "focusout";
    const card = event.target.closest(".atl-card");

    if (!card || card.contains(event.relatedTarget)) return;

    traceLines(world, leaving ? null : card.dataset.guide);
  }

  function followFocus({ target }) {
    if (!camera || !target.matches("button:focus-visible")) return;

    const rect = target.getBoundingClientRect();
    const canvas = viewport.getBoundingClientRect();

    if (rect.left >= canvas.left && rect.right <= canvas.right &&
        rect.top >= canvas.top + space.start && rect.bottom <= canvas.top + space.end) return;

    camera.focusRect({
      x: target.offsetLeft, y: target.offsetTop, w: target.offsetWidth, h: target.offsetHeight,
    }, null, false);
  }
}

const islandArt = "/atlas/island-soon.svg";

function planetArt(body) {
  if (body.isSun) return "/atlas/adam.webp";
  if (body.id === "life" || body.id === "computing") return `/atlas/${body.id}.webp`;
  return "/atlas/planet-soon.svg";
}

function solarScene(layout, { route }, phone) {
  const scene = element("div", "atl-scene atl-solar");
  const chords = new Map();

  if (!phone) {
    const sky = svg("svg", "atl-sky");
    sky.setAttribute("aria-hidden", "true");

    for (const { r, rx, ry, kind } of layout.orbits) {
      const orbit = svg("ellipse", `atl-orbit is-${kind}`);
      orbit.setAttribute("rx", rx ?? r);
      orbit.setAttribute("ry", ry ?? r);
      sky.append(orbit);
    }
    for (const chord of layout.chords) {
      const path = svg("path", "atl-chord");
      path.setAttribute("d", chord.path);
      path.classList.toggle("is-strong", chord.strong);
      sky.append(path);

      for (const id of [chord.fromId, chord.toId]) {
        if (!chords.has(id)) chords.set(id, []);

        chords.get(id).push(path);
      }
    }

    scene.append(sky);
  }

  const clusters = new Map();

  for (const body of layout.bodies) {
    const planet = control("planet", body.id, null, "atl-planet");
    const disc = element("span", "atl-disc");
    const art = element("img");
    art.src = planetArt(body);
    art.alt = body.isSun ? "Adam" : "";
    art.draggable = false;
    const caption = element("span", "atl-caption");
    planet.style.setProperty("--bp-hue", body.hue);
    planet.classList.toggle("is-sun", body.isSun);
    planet.title = `${body.body.premise}${body.requests ? ` · ${body.requests} open requests` : ""}`;

    if (route && body.body.guides.some(({ slug }) => route.slugs.has(slug)))
      planet.classList.add("is-route");
    if (!phone) place(planet, circleBox(body));

    disc.append(art);

    caption.append(element("strong", "", body.title), element("span", "", countLabel(body.count)));
    planet.append(disc, caption);

    if (phone) {
      const cluster = element("div", "atl-cluster");
      cluster.classList.toggle("is-sun", body.isSun);
      clusters.set(body.id, cluster);
      cluster.append(planet);
      scene.append(cluster);
    } else scene.append(planet);

    const links = chords.get(body.id);

    if (links) {
      const highlight = () => {
        const active = planet.matches(":hover, :focus-visible");

        for (const link of links) link.classList.toggle("is-active", active);
      };

      for (const event of ["pointerenter", "pointerleave", "focus", "blur"])
        planet.addEventListener(event, highlight);
    }
  }

  if (phone && layout.asteroids.some(item => !item.nearestBodyId))
    scene.append(element("h2", "", "Astral belt"));

  for (const item of layout.asteroids) {
    const asteroid = control("guide", item.slug, phone ? item.title : null, "atl-asteroid");
    asteroid.title = `${item.title} · ${item.subject}`;
    asteroid.setAttribute("aria-label", asteroid.title);
    asteroid.style.setProperty("--bp-hue", item.hue);

    if (route?.slugs.has(item.slug)) asteroid.classList.add("is-route");
    if (!phone) place(asteroid, circleBox(item));

    (clusters.get(item.nearestBodyId) ?? scene).append(asteroid);
  }

  return scene;
}

function islandScene(layout, { route }, phone) {
  const scene = element("div", "atl-scene atl-sea");
  const routes = svg("svg", "atl-sky");
  routes.setAttribute("aria-hidden", "true");

  if (!phone) scene.append(routes);

  for (const box of layout.boxes) {
    const { island, x, y, w } = box;
    const button = control("island", island.id, null, "atl-island");
    const art = element("img");
    art.alt = "";
    art.src = islandArt;
    art.draggable = false;
    const requests = island.guides.length - island.count;
    const meta = countLabel(island.count) + (requests ? ` · ${requests} requested` : "");
    button.append(art, element("strong", "", island.title), element("span", "", meta));

    if (route && island.guides.some(({ slug }) => route.slugs.has(slug))) button.classList.add("is-route");
    if (!phone) place(button, box);

    scene.append(button);

    if (phone) continue;

    for (const [id] of island.connections) {
      const other = layout.places.get(id);
      const a = x + w / 2, b = y + 80;
      const c = other.x + other.w / 2, d = other.y + 80;
      const curve = `M${a} ${b} Q${(a+c)/2 - (d-b)*0.24} ${(b+d)/2 + (c-a)*0.24} ${c} ${d}`;
      routes.append(leader(island.id, id, curve, "atl-passage"));
    }
  }

  return scene;
}

function surfaceScene(layout, { body, prefs, route }, phone) {
  const scene = element("div", "atl-scene atl-surface");
  const tiers = new Map();

  for (const tier of layout.tiers) {
    const band = element("section", "atl-tier");
    const heading = element("h2", "", tier.label);
    heading.title = countLabel(tier.count);
    band.append(heading);

    if (phone) tiers.set(tier.level, band);
    else place(band, tier);

    scene.append(band);
  }

  if (!phone) {
    const wires = buildSurfaceWires(body, layout, prefs);
    const layer = svg("svg", "atl-wires");
    layer.setAttribute("aria-hidden", "true");

    for (const { from, to, path, breaks } of wires.prereq) {
      const line = leader(from, to, path, "is-prereq");
      line.setAttribute("marker-end", "url(#atl-arrow)");

      if (breaks.length)
        line.setAttribute("stroke-dasharray", breaks.map((at, i) => at - (breaks[i - 1] ?? 0)).join(" "));

      if (route?.links.has(`${from} ${to}`)) line.classList.add("is-route");

      layer.append(line);
    }

    for (const { a, b, path } of wires.near) layer.append(leader(a, b, path, "is-near"));

    scene.append(layer);
  }

  for (const box of layout.cards) {
    const { guide, slug } = box;
    const card = control("guide", slug, null, "atl-card");
    const meta = element("span", "atl-card-meta");
    const level = box.isStandalone ? independentLabel(guide) : guide.levelLabel;
    card.classList.toggle("is-request", Boolean(guide.requestId));
    card.classList.toggle("is-independent", box.isStandalone);
    card.title = [guide.title, guide.author, guide.readTime ? `${guide.readTime} min` : ""].filter(Boolean).join(" · ");
    meta.append(element("span", "", guide.requestId ? "＋ Unwritten · Request" :
      [level, guide.author].filter(Boolean).join(" · ")));

    if (guide.readTime) meta.append(element("span", "", `${guide.readTime} min`));
    if (route?.slugs.has(slug)) card.classList.add("is-route");

    if (guide.requestId) card.setAttribute("aria-label", `Unwritten · Request: ${guide.title}`);

    card.append(meta, element("strong", "", guide.title));

    if (phone) tiers.get(box.level).append(card);
    else scene.append(place(card, box));
  }

  if (!layout.cards.length)
    scene.append(element("p", "atl-empty", "Standalone guides are hidden. Show them in Map settings."));

  for (const portal of layout.portals) {
    const label = `→ ${portal.title} · ${portal.count}`;
    const button = control("planet", portal.targetId, label, "atl-portal");

    if (!phone) place(button, portal);

    scene.append(button);
  }

  return scene;
}

function leader(from, to, path, kind) {
  const line = svg("path", kind);
  line.setAttribute("d", path);
  line.dataset.from = from;
  line.dataset.to = to;

  return line;
}

function markSelection(world, guide, near) {
  const linked = new Set(guide?.prereqs);

  if (guide) {
    for (const slug of guide.leadsTo) linked.add(slug);
  }

  for (const card of world.querySelectorAll("[data-guide]")) {
    const slug = card.dataset.guide;
    const picked = slug === guide?.slug;
    card.classList.toggle("is-selected", picked);
    card.classList.toggle("is-linked", linked.has(slug));
    card.setAttribute("aria-pressed", String(picked));
  }

  if (near === "selected") {
    for (const line of world.querySelectorAll(".atl-wires .is-near")) {
      const { from, to } = line.dataset;
      line.classList.toggle("is-hidden", from !== guide?.slug && to !== guide?.slug);
    }
  }

  traceLines(world, guide?.slug);
}

function traceLines(world, slug) {
  const layer = world.querySelector(".atl-wires");

  if (!layer) return;

  let tracing = false;

  for (const line of layer.children) {
    const { from, to } = line.dataset;
    const active = (from === slug || to === slug) && !line.classList.contains("is-hidden");
    line.classList.toggle("is-active", active);
    tracing ||= active;
  }

  layer.classList.toggle("is-tracing", tracing);
}

function independentLabel(guide) {
  return guide.inBelt ? "Astral belt" : "Standalone";
}

function destination(guide, route, view) {
  if (guide.requestId) return href("requests", "", { request: guide.requestId });
  if (guide.edition) return editionLink(guide.edition);

  return href("guide", guide.slug, {
    variant: guide.variant,
    path: "world",
    node: guide.slug,
    route: route?.slug,
    view,
  });
}

function preview(panel, { body, guide, model, route }) {
  const belt = model.beltBySlug.get(guide.slug);
  const links = panel.querySelector(".atl-links");
  const minutes = guide.readTime ? `${guide.readTime} min` : "";
  panel.querySelector(".atl-eyebrow").textContent = belt
    ? `Astral belt · ${belt.subject}` : `${body.title} · ${guide.requestId ? "Request" : guide.levelLabel}`;
  panel.querySelector("h2").textContent = guide.title;
  panel.querySelector(".atl-byline").textContent = guide.requestId
    ? "No guide written for this topic yet. Want to write it?"
    : [guide.author || (guide.edition && authorName()), minutes].filter(Boolean).join(" · ");
  panel.querySelector(".atl-description").textContent = guide.summary;
  const action = panel.querySelector("a");
  action.textContent = guide.requestId ? "View request" : "Open guide";
  action.classList.toggle("primary", !guide.requestId);
  action.href = destination(guide, route);
  panel.querySelector('[data-act="write-guide"]').hidden = !guide.requestId;
  panel.querySelector('[data-act="copy-guide"]').hidden = Boolean(guide.requestId);
  panel.scrollTop = 0;
  links.replaceChildren();

  if (belt && !body) {
    const nearest = model.bodyById.get(belt.nearestBodyId);

    if (nearest) links.append(control("planet", nearest.id, `Visit ${nearest.title} →`, "atl-chip"));

    return;
  }

  for (const [label, slugs] of [["From", guide.prereqs], ["Leads to", guide.leadsTo], ["Near", guide.near]]) {
    if (!slugs.length) continue;

    const group = element("section");
    group.append(element("h3", "", label));

    for (const slug of slugs) {
      const target = model.guideBySlug.get(slug);
      group.append(control("guide", slug, target.requestId ? `＋ Request: ${target.title}` : target.title, "atl-chip"));
    }

    links.append(group);
  }
}

export function atlasList(listEl, model, selectedSlug, onPick, standalone, route) {
  const fragment = document.createDocumentFragment();

  for (const body of model.allBodies) {
    const requested = body.linkedGuides.filter(g => g.requestId).length;
    const section = heading(body.title, body.linkedGuides.length + body.companions.length - requested, requested);
    const tiers = Map.groupBy(body.linkedGuides, guide => guide.level);

    for (const guide of body.companions) {
      const depth = standalone === "base" ? 1 : guide.placement.depth;
      const level = body.tierCounts[depth - 1]?.level ?? 0;

      if (!tiers.has(level)) tiers.set(level, []);

      tiers.get(level).push(guide);
    }

    for (const { label, level } of body.tierCounts) append(section, label, tiers.get(level));

    append(section, "Independent guides", tiers.get(0));
    fragment.append(section);
  }

  const unplaced = model.belt.filter(item => !item.nearestBodyId);

  if (unplaced.length) {
    const section = heading("Astral belt", unplaced.length);
    append(section, null, unplaced.map(item => item.guide));
    fragment.append(section);
  }

  listEl.replaceChildren(fragment);
  listEl.onclick = (event) => {
    const button = event.target.closest("[data-show-guide]");

    if (button) onPick(button.dataset.showGuide);
  };

  function heading(title, count, requested = 0) {
    const section = element("section", "atl-list-body");
    const extra = requested ? ` · ${requested} requested` : "";
    section.append(element("h2", "", `${title} · ${countLabel(count)}${extra}`));

    return section;
  }

  function append(section, label, guides) {
    if (!guides?.length) return;

    const group = element("div", "atl-tier-group");

    if (label) group.append(element("h3", "", label));

    for (const guide of guides) {
      const { slug, title } = guide;
      const row = element("div", "atl-list-row");
      const link = element("a", "text-link", title);

      if (!guide.level) link.append(element("small", "", ` · ${independentLabel(guide)}`));

      const button = control("showGuide", slug, "Show on map", "btn");
      row.dataset.slug = slug;
      row.classList.toggle("is-selected", slug === selectedSlug);
      link.href = destination(guide, route, "list");

      if (guide.requestId) link.textContent = `＋ Request: ${title}`;
      row.append(link, button);
      group.append(row);
    }

    section.append(group);
  }
}

function countLabel(count) {
  return `${count} ${count === 1 ? "guide" : "guides"}`;
}

function circleBox({ x, y, r }) {
  return { x: x - r, y: y - r, w: r * 2, h: r * 2 };
}

function boundsRect({ x, y, width, height }) {
  return { x, y, w: width, h: height };
}

function place(node, { x, y, w, h }) {
  node.style.left = `${x}px`;
  node.style.top = `${y}px`;
  node.style.width = `${w}px`;
  node.style.height = `${h}px`;

  return node;
}

function control(action, id, text, className) {
  const button = element("button", className, text);
  button.type = "button";
  button.dataset[action] = id;

  return button;
}

function svg(tag, className) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  node.setAttribute("class", className);

  return node;
}

function element(tag, className, text) {
  const node = document.createElement(tag);

  if (className) node.className = className;
  if (text) node.textContent = text;

  return node;
}
