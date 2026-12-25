import { formsAt } from "./map-bands.js";

// Plain data in world pixels:
// points [{ id, x, y, place, title }];
// links [{ a, b, origin }] between point ids. A "person" link leads from a to
// b. An "automatic" link only says that a and b are near, so it has no arrow;
// places [{ id, name, x, y, w, h }] with the centre and the size of each place.
const ORIGINS = new Set(["person", "automatic"]);

const DOT_RADIUS = { dot: 2, title: 3.5 };
const DOT_SHARE = 0.3;
const MIN_DOT = 0.5;
const HIT_SLOP = 12;
const ARROW_LENGTH = 7;
const ARROW_HALF = 3.5;
const ARROW_ROOM = 24;
const NEAR_DASH = [1, 3];
const TITLE_GAP = 4;
const TITLE_WIDTH = 168;
const CAPTION_INSET = 8;
const LABEL_PAD = 2;
const HALO = 3;
const LABEL_CELL = 48;
const TAU = Math.PI * 2;

const FONTS = {
  name: { weight: 620, size: 14 },
  caption: { weight: 600, size: 12 },
  title: { weight: 460, size: 12 },
};

// Forced colours replace the page palette with system colours. A canvas is
// not repainted by the browser, so the far view asks for the same colours.
const ROLES = {
  paper: ["--paper", "Canvas"],
  ink: ["--ink", "CanvasText"],
  muted: ["--muted", "CanvasText"],
  accent: ["--accent", "CanvasText"],
  strong: ["--strong", "CanvasText"],
  rule: ["--rule", "CanvasText"],
  mark: ["--mark", "Highlight"],
};

export function mountFar(
  canvas,
  { points, links, places, camera, signal, onDraw },
) {
  const ctx = canvas.getContext("2d");
  const forced = matchMedia("(forced-colors: active)");
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const probe = document.createElement("i");
  const rect = canvas.getBoundingClientRect();
  let screen = { width: rect.width, height: rect.height };
  let ratio = devicePixelRatio;
  let view = camera;
  let marks = { selected: null, focused: null };
  let data;
  let index;
  let text;
  let colors;
  let fonts;
  let frame = 0;
  let drawn = null;
  let placed = [];

  function load(next) {
    data = next;
    index = build(next);
    text = { titles: new Map(), names: new Map(), captions: new Map() };
    schedule();
  }

  function setView(next) {
    if (next.x === view.x && next.y === view.y && next.scale === view.scale)
      return;

    view = next;
    schedule();
  }

  function mark(next) {
    if (next.selected === marks.selected && next.focused === marks.focused)
      return;

    marks = next;
    schedule();
  }

  function schedule() {
    if (frame || signal.aborted) return;

    frame = requestAnimationFrame(draw);
  }

  function draw() {
    const started = performance.now();
    const forms = formsAt(view.scale);
    const { width, height } = screen;
    const t = {
      s: view.scale,
      ox: width / 2 - view.x * view.scale,
      oy: height / 2 - view.y * view.scale,
      width,
      height,
    };

    frame = 0;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    placed = [];

    if (forms.guide !== "card") {
      const radius =
        forms.guide === "dot" ? farRadius(view.scale) : DOT_RADIUS.title;
      const count = gather(index, data.points, box(view, screen, radius));

      if (forms.subject === "outline") drawOutlines(t);

      drawLinks(t, forms.guide, radius);
      drawDots(t, count, forms.guide, radius);
      drawMarks(t, radius);
      placeLabels(t, forms, count, radius);
    }

    drawn = { camera: view, screen, forms };
    onDraw?.({ ...drawn, ms: performance.now() - started });
  }

  // Far dots shrink when guides crowd, so a dense place still shows one dot
  // for each guide instead of a solid block.
  function farRadius(scale) {
    return Math.min(
      DOT_RADIUS.dot,
      Math.max(MIN_DOT, index.spacing * scale * DOT_SHARE),
    );
  }

  function drawOutlines(t) {
    const path = new Path2D();

    for (const place of data.places) {
      const left = (place.x - place.w / 2) * t.s + t.ox;
      const top = (place.y - place.h / 2) * t.s + t.oy;
      const width = place.w * t.s;
      const height = place.h * t.s;

      if (
        left > t.width ||
        top > t.height ||
        left + width < 0 ||
        top + height < 0
      )
        continue;

      path.roundRect(left, top, width, height, 12);
    }

    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.rule;
    ctx.stroke(path);
  }

  function drawLinks(t, form, radius) {
    const { ends, automatic } = index;
    const lines = new Path2D();
    const near = new Path2D();
    const heads = new Path2D();

    for (let k = 0; k < automatic.length; k++) {
      const a = data.points[ends[k * 2]];
      const b = data.points[ends[k * 2 + 1]];
      const ax = a.x * t.s + t.ox;
      const ay = a.y * t.s + t.oy;
      const bx = b.x * t.s + t.ox;
      const by = b.y * t.s + t.oy;
      const outside =
        Math.max(ax, bx) < 0 ||
        Math.min(ax, bx) > t.width ||
        Math.max(ay, by) < 0 ||
        Math.min(ay, by) > t.height;

      if (outside) continue;

      const path = automatic[k] ? near : lines;

      path.moveTo(ax, ay);
      path.lineTo(bx, by);

      if (!automatic[k]) arrowhead(heads, ax, ay, bx, by, radius);
    }

    // Wider strokes leave the fast hairline path of the rasteriser. On a dense
    // screen they made thousands of far links more than ten times slower.
    ctx.lineWidth = form === "dot" ? 1 / ratio : 1;
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = colors.accent;
    ctx.stroke(lines);
    ctx.globalAlpha = 1;
    ctx.fillStyle = colors.accent;
    ctx.fill(heads);
    ctx.lineCap = "round";
    ctx.setLineDash(NEAR_DASH);
    ctx.strokeStyle = colors.strong;
    ctx.stroke(near);
    ctx.setLineDash([]);
    ctx.lineCap = "butt";
  }

  function drawDots(t, count, form, radius) {
    ctx.fillStyle = colors.accent;

    // At this size a square reads as a dot. Thousands of arcs took several
    // times longer to raster than the same number of squares.
    if (form === "dot") {
      for (let n = 0; n < count; n++) {
        const point = data.points[index.found[n]];

        ctx.fillRect(
          point.x * t.s + t.ox - radius,
          point.y * t.s + t.oy - radius,
          radius * 2,
          radius * 2,
        );
      }

      return;
    }

    const dots = new Path2D();

    for (let n = 0; n < count; n++) {
      const point = data.points[index.found[n]];
      const x = point.x * t.s + t.ox;
      const y = point.y * t.s + t.oy;

      dots.moveTo(x + radius, y);
      dots.arc(x, y, radius, 0, TAU);
    }

    ctx.fill(dots);
  }

  function drawMarks(t, radius) {
    const focused = pointById(marks.focused);
    const selected = pointById(marks.selected);

    if (selected) {
      const x = selected.x * t.s + t.ox;
      const y = selected.y * t.s + t.oy;

      ctx.beginPath();
      ctx.arc(x, y, radius + 3, 0, TAU);
      ctx.fillStyle = colors.mark;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = colors.paper;
      ctx.stroke();
    }

    if (focused) {
      ctx.beginPath();
      ctx.arc(
        focused.x * t.s + t.ox,
        focused.y * t.s + t.oy,
        radius + 7,
        0,
        TAU,
      );
      ctx.lineWidth = 2;
      ctx.strokeStyle = colors.mark;
      ctx.stroke();
    }
  }

  // Labels are placed in order of priority. A label that would cover a
  // placed label is dropped for this frame.
  function placeLabels(t, forms, count, radius) {
    const grid = labelGrid(t.width, t.height);
    const selected = pointById(marks.selected);

    if (forms.subject === "name") {
      const first = data.places.find((place) => place.id === selected?.place);

      for (const place of first ? [first, ...index.places] : index.places)
        placeName(t, grid, place);
    }

    if (forms.subject === "outline")
      for (const place of index.places) placeCaption(t, grid, place);

    if (forms.guide === "title") {
      const tried = new Set();
      const first = [selected, pointById(marks.focused)].filter(Boolean);
      const rest = Array.from(
        index.found.subarray(0, count),
        (n) => data.points[n],
      );

      for (const point of [...first, ...rest]) {
        if (tried.has(point.id)) continue;

        tried.add(point.id);
        placeTitle(t, grid, point, radius);
      }
    }

    drawLabels();
  }

  function placeName(t, grid, place) {
    const x = place.x * t.s + t.ox;
    const y = place.y * t.s + t.oy;
    const width = measure(text.names, place.id, place.name, "name");
    const label = centred("name", place.id, place.name, x, y, width);

    if (!onScreen(label, t) || !grid.fits(label)) return;

    grid.add(label);
    placed.push(label);
  }

  function placeCaption(t, grid, place) {
    const left = Math.max((place.x - place.w / 2) * t.s + t.ox, 0);
    const top = Math.max((place.y - place.h / 2) * t.s + t.oy, 0);
    const right = Math.min((place.x + place.w / 2) * t.s + t.ox, t.width);
    const bottom = Math.min((place.y + place.h / 2) * t.s + t.oy, t.height);
    const width = measure(text.captions, place.id, place.name, "caption");
    const label = at(
      "caption",
      place.id,
      place.name,
      left + CAPTION_INSET,
      top + CAPTION_INSET,
      width,
    );
    const inside =
      label.right <= right - CAPTION_INSET &&
      label.bottom <= bottom - CAPTION_INSET;

    if (!inside || !grid.fits(label)) return;

    grid.add(label);
    placed.push(label);
  }

  function placeTitle(t, grid, point, radius) {
    const x = point.x * t.s + t.ox;
    const y = point.y * t.s + t.oy;
    const title = fitTitle(point);
    const height = FONTS.title.size + LABEL_PAD * 2;
    const offset = radius + TITLE_GAP;
    const candidates = [
      at(
        "title",
        point.id,
        title.text,
        x + offset,
        y - height / 2,
        title.width,
      ),
      at(
        "title",
        point.id,
        title.text,
        x - offset - title.width - LABEL_PAD * 2,
        y - height / 2,
        title.width,
      ),
      centred(
        "title",
        point.id,
        title.text,
        x,
        y + offset + height / 2,
        title.width,
      ),
      centred(
        "title",
        point.id,
        title.text,
        x,
        y - offset - height / 2,
        title.width,
      ),
    ];

    for (const label of candidates) {
      if (!onScreen(label, t) || !grid.fits(label)) continue;

      grid.add(label);
      placed.push(label);
      return;
    }
  }

  function drawLabels() {
    const selected = marks.selected;

    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.lineJoin = "round";
    ctx.lineWidth = HALO;
    ctx.strokeStyle = colors.paper;

    for (const kind of ["name", "caption", "title"]) {
      ctx.font = fonts[kind];

      for (const label of placed)
        if (label.kind === kind)
          ctx.strokeText(label.text, label.left + LABEL_PAD, label.middle);

      for (const label of placed) {
        if (label.kind !== kind) continue;

        ctx.fillStyle =
          kind === "caption"
            ? colors.muted
            : kind === "title" && label.id === selected
              ? colors.mark
              : colors.ink;
        ctx.fillText(label.text, label.left + LABEL_PAD, label.middle);
      }
    }
  }

  function measure(cache, id, value, kind) {
    if (!cache.has(id)) {
      ctx.font = fonts[kind];
      cache.set(id, ctx.measureText(value).width);
    }

    return cache.get(id);
  }

  function pointById(id) {
    const n = index.byId.get(id);

    return n === undefined ? undefined : data.points[n];
  }

  function fitTitle(point) {
    const cached = text.titles.get(point.id);

    if (cached) return cached;

    ctx.font = fonts.title;

    const title = shorten(ctx, point.title, TITLE_WIDTH);

    text.titles.set(point.id, title);
    return title;
  }

  function pointAt(x, y) {
    if (!drawn || drawn.forms.guide === "card") return null;

    const { camera: c, screen: s } = drawn;
    const wx = c.x + (x - s.width / 2) / c.scale;
    const wy = c.y + (y - s.height / 2) / c.scale;
    const reach = HIT_SLOP / c.scale;
    const count = gather(index, data.points, {
      left: wx - reach,
      top: wy - reach,
      right: wx + reach,
      bottom: wy + reach,
    });
    let nearest = null;
    let distance = reach;

    for (let n = 0; n < count; n++) {
      const point = data.points[index.found[n]];
      const d = Math.hypot(point.x - wx, point.y - wy);

      if (d < distance) {
        nearest = point;
        distance = d;
      }
    }

    if (nearest) return nearest;

    const label = placed.find(
      (label) =>
        label.kind === "title" &&
        x >= label.left &&
        x <= label.right &&
        y >= label.top &&
        y <= label.bottom,
    );

    return label ? pointById(label.id) : null;
  }

  // The margin is in screen pixels, so a caller can include the points whose
  // marks reach into the view.
  function visible(margin = 0) {
    if (!drawn) return [];

    const count = gather(
      index,
      data.points,
      box(drawn.camera, drawn.screen, margin),
    );

    return Array.from(index.found.subarray(0, count), (n) => data.points[n]);
  }

  function labels() {
    return placed.map(({ kind, id, text, left, top, right, bottom }) => ({
      kind,
      id,
      text,
      left,
      top,
      right,
      bottom,
    }));
  }

  function readStyle() {
    const sans = getComputedStyle(canvas).getPropertyValue("--sans").trim();

    colors = {};

    for (const [role, [variable, system]] of Object.entries(ROLES)) {
      probe.style.color = forced.matches ? system : `var(${variable})`;
      colors[role] = getComputedStyle(probe).color;
    }

    fonts = {};

    for (const [kind, { weight, size }] of Object.entries(FONTS))
      fonts[kind] = `${weight} ${size}px ${sans}`;
  }

  function restyle() {
    readStyle();
    schedule();
  }

  // The device pixel box is not used: under DevTools device emulation it
  // reports CSS pixels, and the canvas then draws at a lower resolution.
  function resize(width, height) {
    screen = { width, height };
    ratio = devicePixelRatio;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    cancelAnimationFrame(frame);
    // A new size clears the canvas, so draw before the browser paints.
    draw();
  }

  // A window that moves to another screen can change the ratio, not the size.
  function watchRatio() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
      "change",
      () => {
        resize(screen.width, screen.height);
        watchRatio();
      },
      { once: true, signal },
    );
  }

  probe.hidden = true;
  probe.style.forcedColorAdjust = "none";
  canvas.append(probe);
  readStyle();
  load({ points, links, places });

  const observer = new ResizeObserver(([entry]) =>
    resize(
      entry.contentBoxSize[0].inlineSize,
      entry.contentBoxSize[0].blockSize,
    ),
  );

  observer.observe(canvas);
  watchRatio();
  document.addEventListener("themechange", restyle, { signal });
  forced.addEventListener("change", restyle, { signal });
  dark.addEventListener("change", restyle, { signal });
  // Canvas text measures with a fallback face until the page font arrives.
  Promise.all(
    Object.values(fonts).map((font) => document.fonts.load(font)),
  ).then(() => {
    if (signal.aborted) return;

    text = { titles: new Map(), names: new Map(), captions: new Map() };
    schedule();
  });
  signal.addEventListener(
    "abort",
    () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      probe.remove();
    },
    { once: true },
  );

  return {
    load,
    view: setView,
    mark,
    pointAt,
    visible,
    labels,
    camera: () => view,
    screen: () => screen,
  };
}

function build({ points, links, places }) {
  const byId = new Map();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  points.forEach((point, n) => {
    if (byId.has(point.id))
      throw new Error(`Two points share the id ${point.id}.`);

    byId.set(point.id, n);
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  });

  const ends = new Int32Array(links.length * 2);
  const automatic = new Uint8Array(links.length);

  links.forEach((link, k) => {
    const a = byId.get(link.a);
    const b = byId.get(link.b);

    if (a === undefined || b === undefined)
      throw new Error(
        `The link ${link.a} to ${link.b} names an unknown point.`,
      );
    if (!ORIGINS.has(link.origin))
      throw new Error(`The link ${link.a} to ${link.b} has no known origin.`);

    ends[k * 2] = a;
    ends[k * 2 + 1] = b;
    automatic[k] = link.origin === "automatic" ? 1 : 0;
  });

  // About two points share a cell, so a query reads few points outside its box.
  const width = Math.max(maxX - minX, 1);
  const height = Math.max(maxY - minY, 1);
  const cell = Math.sqrt((width * height) / Math.max(points.length, 1)) * 1.4;
  const cols = points.length ? Math.floor(width / cell) + 1 : 0;
  const rows = points.length ? Math.floor(height / cell) + 1 : 0;
  const cells = Array.from({ length: cols * rows }, () => []);

  points.forEach((point, n) => {
    const col = Math.floor((point.x - minX) / cell);
    const row = Math.floor((point.y - minY) / cell);

    cells[row * cols + col].push(n);
  });

  const grid = { minX, minY, cell, cols, rows, cells };

  return {
    byId,
    ends,
    automatic,
    grid,
    spacing: typicalSpacing(points, grid),
    found: new Int32Array(points.length),
    places: [...places].sort((p, q) => q.w * q.h - p.w * p.h),
  };
}

// The median distance from a guide to its nearest neighbour, from a sample of
// at most about 2,000 guides.
function typicalSpacing(points, { minX, minY, cell, cols, rows, cells }) {
  const step = Math.max(1, Math.floor(points.length / 2000));
  const nearest = [];

  for (let n = 0; n < points.length; n += step) {
    const { x, y } = points[n];
    const col = Math.floor((x - minX) / cell);
    const row = Math.floor((y - minY) / cell);
    let best = Infinity;

    for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++)
      for (let c = Math.max(0, col - 1); c <= Math.min(cols - 1, col + 1); c++)
        for (const m of cells[r * cols + c]) {
          if (m === n) continue;

          best = Math.min(best, Math.hypot(points[m].x - x, points[m].y - y));
        }

    if (best < Infinity) nearest.push(best);
  }

  nearest.sort((a, b) => a - b);
  return nearest.length ? nearest[Math.floor(nearest.length / 2)] : Infinity;
}

// Fills index.found with the points inside the box and returns their count.
function gather({ grid, found }, points, { left, top, right, bottom }) {
  const { minX, minY, cell, cols, rows, cells } = grid;
  const c0 = Math.max(0, Math.floor((left - minX) / cell));
  const c1 = Math.min(cols - 1, Math.floor((right - minX) / cell));
  const r0 = Math.max(0, Math.floor((top - minY) / cell));
  const r1 = Math.min(rows - 1, Math.floor((bottom - minY) / cell));
  let count = 0;

  for (let row = r0; row <= r1; row++)
    for (let col = c0; col <= c1; col++)
      for (const n of cells[row * cols + col]) {
        const { x, y } = points[n];

        if (x >= left && x <= right && y >= top && y <= bottom)
          found[count++] = n;
      }

  return count;
}

function box(camera, screen, margin) {
  const w = (screen.width / 2 + margin) / camera.scale;
  const h = (screen.height / 2 + margin) / camera.scale;

  return {
    left: camera.x - w,
    top: camera.y - h,
    right: camera.x + w,
    bottom: camera.y + h,
  };
}

function arrowhead(path, ax, ay, bx, by, radius) {
  const length = Math.hypot(bx - ax, by - ay);

  if (length < ARROW_ROOM) return;

  const ux = (bx - ax) / length;
  const uy = (by - ay) / length;
  const tipX = bx - ux * (radius + 1.5);
  const tipY = by - uy * (radius + 1.5);
  const baseX = tipX - ux * ARROW_LENGTH;
  const baseY = tipY - uy * ARROW_LENGTH;

  path.moveTo(tipX, tipY);
  path.lineTo(baseX - uy * ARROW_HALF, baseY + ux * ARROW_HALF);
  path.lineTo(baseX + uy * ARROW_HALF, baseY - ux * ARROW_HALF);
  path.closePath();
}

function at(kind, id, text, left, top, width) {
  const height = FONTS[kind].size + LABEL_PAD * 2;

  return {
    kind,
    id,
    text,
    left,
    top,
    right: left + width + LABEL_PAD * 2,
    bottom: top + height,
    middle: top + height / 2,
  };
}

function centred(kind, id, text, x, y, width) {
  const height = FONTS[kind].size + LABEL_PAD * 2;

  return at(kind, id, text, x - width / 2 - LABEL_PAD, y - height / 2, width);
}

function onScreen(label, t) {
  return (
    label.right > 0 &&
    label.left < t.width &&
    label.bottom > 0 &&
    label.top < t.height
  );
}

function shorten(ctx, value, max) {
  const width = ctx.measureText(value).width;

  if (width <= max) return { text: value, width };

  let low = 0;
  let high = value.length;

  while (low < high) {
    const middle = Math.ceil((low + high) / 2);

    if (ctx.measureText(`${value.slice(0, middle).trimEnd()}…`).width <= max)
      low = middle;
    else high = middle - 1;
  }

  const text = `${value.slice(0, low).trimEnd()}…`;

  return { text, width: ctx.measureText(text).width };
}

function labelGrid(width, height) {
  const cols = Math.max(1, Math.ceil(width / LABEL_CELL));
  const rows = Math.max(1, Math.ceil(height / LABEL_CELL));
  const cells = Array.from({ length: cols * rows }, () => []);

  function each(label, visit) {
    const c0 = Math.max(0, Math.floor(label.left / LABEL_CELL));
    const c1 = Math.min(cols - 1, Math.floor(label.right / LABEL_CELL));
    const r0 = Math.max(0, Math.floor(label.top / LABEL_CELL));
    const r1 = Math.min(rows - 1, Math.floor(label.bottom / LABEL_CELL));

    for (let row = r0; row <= r1; row++)
      for (let col = c0; col <= c1; col++)
        if (visit(cells[row * cols + col]) === false) return false;

    return true;
  }

  return {
    fits: (label) =>
      each(label, (cell) =>
        cell.every(
          (other) =>
            label.right <= other.left ||
            label.left >= other.right ||
            label.bottom <= other.top ||
            label.top >= other.bottom,
        ),
      ),
    add: (label) => each(label, (cell) => cell.push(label)),
  };
}
