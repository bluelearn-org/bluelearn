// Copies one Astro build into the asset folder of one environment.
import { access, copyFile, cp, rename, rm } from "node:fs/promises";
import { join, relative, sep } from "node:path";

// The world map is a stored copy of one catalogue, and another catalogue's map
// must not stand in for it. `world` names the only maps that a stage gets. The
// live build asks for live.json, so beta serves its own map under that name.
// Live has no Community guides, so it has no map of them.
const stages = new Map([
  ["local", { build: "seeded", world: ["seeded", "community"] }],
  ["preview", { build: "live", world: ["live", "community"] }],
  ["beta", { build: "live", world: ["beta", "community"] }],
  ["live", { build: "live", world: ["live"] }],
]);
const reserved = ["api", "account"];

const [name] = process.argv.slice(2);
const stage = stages.get(name);

if (!stage) {
  console.error(
    `Usage: node scripts/assets.mjs <${[...stages.keys()].join("|")}>`,
  );
  process.exit(1);
}

const root = join(import.meta.dirname, "..");
const source = join(root, "../app/dist", stage.build);
const target = join(root, "assets", name);

try {
  await access(join(source, "index.html"));
} catch {
  const mode = stage.build === "seeded" ? " --mode seeded" : "";
  console.error(`No build at ${source}. Run "bun run build${mode}" in app/.`);
  process.exit(1);
}

const maps = stage.world.map((map) => `world/${map}.json`);

if (name === "beta") {
  try {
    await access(join(source, "world/beta.json"));
  } catch {
    console.error(
      'No map of the beta guides. In app/, run "node scripts/world-snapshot.mjs beta", then build again.',
    );
    process.exit(1);
  }
}

await rm(target, { recursive: true, force: true });
await cp(source, target, {
  recursive: true,
  filter(file) {
    const path = relative(source, file).split(sep).join("/");

    if (reserved.includes(path))
      throw new Error(`The build contains /${path}, which the Worker owns.`);

    return path !== "lab" && (!path.startsWith("world/") || maps.includes(path));
  },
});

if (name === "beta")
  await rename(join(target, "world/beta.json"), join(target, "world/live.json"));
await copyFile(join(root, "_headers"), join(target, "_headers"));
