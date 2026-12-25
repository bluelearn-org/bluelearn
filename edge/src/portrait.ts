// Draws the portrait of an account from its id, as the guide API does, so a
// teacher keeps the same picture. That API turns the drawing into a PNG. The
// drawing itself is smaller, and making a PNG would use the whole processor
// time of a free Worker.
import type { Context } from "hono";
import { refuse } from "./http";
import type { HonoEnv } from "./http";

type Point = { x: number; y: number };

const PALETTES = [
  { bg: "#172554", line: "#60a5fa", node: "#3b82f6", fill: "#1e3a8a" },
  { bg: "#2e1065", line: "#c084fc", node: "#a855f7", fill: "#4c1d95" },
  { bg: "#064e3b", line: "#34d399", node: "#10b981", fill: "#065f46" },
  { bg: "#4c0519", line: "#fb7185", node: "#e11d48", fill: "#881337" },
  { bg: "#28104e", line: "#f472b6", node: "#d946ef", fill: "#4a044e" },
  { bg: "#0f172a", line: "#38bdf8", node: "#0ea5e9", fill: "#1e293b" },
  { bg: "#451a03", line: "#fbbf24", node: "#f59e0b", fill: "#78350f" },
  { bg: "#164e63", line: "#2dd4bf", node: "#14b8a6", fill: "#134e4a" },
];
const SHAPES = ["circle", "square", "triangle"] as const;
const LONGEST_ID = 128;

const at = ({ x, y }: Point) => `${x.toFixed(2)} ${y.toFixed(2)}`;

function towards(from: Point, to: Point, distance: number) {
  const length = Math.hypot(to.x - from.x, to.y - from.y);

  return {
    x: from.x + ((to.x - from.x) / length) * distance,
    y: from.y + ((to.y - from.y) / length) * distance,
  };
}

function triangle(center: Point, r: number) {
  const side = r * 2.2;
  const height = (side * Math.sqrt(3)) / 2;
  const corners = [
    { x: center.x, y: center.y - (height * 2) / 3 },
    { x: center.x - side / 2, y: center.y + height / 3 },
    { x: center.x + side / 2, y: center.y + height / 3 },
  ];
  const steps = corners.map((corner, i) => {
    const start = towards(corner, corners[(i + 2) % 3]!, side * 0.2);
    const end = towards(corner, corners[(i + 1) % 3]!, side * 0.2);

    return `${i ? "L" : "M"} ${at(start)} Q ${at(corner)} ${at(end)}`;
  });

  return `path d="${steps.join(" ")} Z"`;
}

function square({ x, y }: Point, r: number) {
  const side = r * 1.6;

  return (
    `rect x="${(x - side / 2).toFixed(2)}" y="${(y - side / 2).toFixed(2)}"` +
    ` width="${side.toFixed(2)}" height="${side.toFixed(2)}" rx="${(side * 0.24).toFixed(2)}"`
  );
}

function mark(shape: (typeof SHAPES)[number], center: Point, r: number) {
  if (shape === "triangle") return triangle(center, r);
  if (shape === "square") return square(center, r);

  return `circle cx="${center.x.toFixed(2)}" cy="${center.y.toFixed(2)}" r="${r.toFixed(2)}"`;
}

function draw(id: string) {
  let hash = 0x811c9dc5;

  for (let i = 0; i < id.length; i++)
    hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);

  hash >>>= 0;

  let state = hash || 1;

  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return state / 4294967296;
  }

  const { bg, line, node, fill } = PALETTES[hash % PALETTES.length]!;
  const points = Array.from({ length: 8 }, (_, i) => {
    const angle = (Math.PI / 4) * i + (random() - 0.5) * 1.5;
    const r = 30 + random() * 45;

    return { x: 100 + Math.cos(angle) * r, y: 100 + Math.sin(angle) * r };
  });
  let lines = "";
  let marks = "";

  for (const [i, point] of points.entries()) {
    const next = points[(i + 1) % 8]!;
    const far = points[(i + 3) % 8]!;
    const shape = SHAPES[Math.floor(random() * SHAPES.length)]!;
    const r = i % 2 ? 6 : 7.5;

    lines +=
      `<path d="M ${at(point)} L ${at(next)}" stroke-width="2" opacity="0.85"/>` +
      `<path d="M ${at(point)} L ${at(far)}" stroke-width="1.5" stroke-dasharray="4,4" opacity="0.5"/>`;
    marks +=
      `<${mark(shape, point, r + 3)} fill="${node}" opacity="0.3"/>` +
      `<${mark(shape, point, r)} fill="#ffffff" stroke="${node}" stroke-width="1.5"/>`;
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">` +
    `<rect width="200" height="200" fill="${bg}"/>` +
    `<path d="M ${points.map(at).join(" L ")} Z" fill="${fill}" opacity="0.3"/>` +
    `<circle cx="100" cy="100" r="75" fill="${node}" opacity="0.1"/>` +
    `<g stroke="${line}">${lines}</g>${marks}</svg>`
  );
}

export async function drawPortrait(c: Context<HonoEnv>) {
  const id = c.req.param("id")!;

  if (id.length > LONGEST_ID) return refuse(c, 400, "invalid id");

  return c.newResponse(draw(id), 200, {
    "Content-Type": "image/svg+xml",
    "Cache-Control": "private, max-age=3600",
  });
}
