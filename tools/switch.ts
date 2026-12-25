// Runs the steps of the switch in order and stops at the first problem. Each
// step can also run alone, and each asks for a confirmation on the hosted beta.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { expect, Refusal } from "./target";

const [action, folder] = Bun.argv.slice(2);
const root = realpathSync(join(import.meta.dir, ".."));
const started = Date.now();

type Result = Record<string, any>;

// A report in the folder means that its step is done, so an interrupted copy
// continues where it stopped.
function step(name: string, dir: string | undefined, script: string, ...args: string[]): Result {
  const file = dir && join(dir, `${name}.json`);

  if (file && existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));

  const start = Date.now();
  const { exitCode, stdout } = Bun.spawnSync([process.execPath, join(root, "tools", script), ...args], {
    stdin: "inherit", stdout: "pipe", stderr: "inherit",
  });
  const text = stdout.toString();

  console.error(`${name}: ${((Date.now() - start) / 1000).toFixed(1)} s`);

  if (exitCode !== 0) {
    if (text) console.log(text);

    // The connection can break after the database has finished, so the exit
    // code does not say which site has the sign-up.
    throw new Refusal(name === "open" || name === "close"
      ? `"${name}" did not report success. Run "bun tools/switch.ts status" to see which site is open.`
      : `Stopped at "${name}". Nothing opened or closed.`);
  }

  if (file) writeFileSync(file, text, { mode: 0o600, flag: "wx" });

  return JSON.parse(text);
}

function privateFolder() {
  expect(folder && isAbsolute(folder) && existsSync(folder), "Give an absolute path of an existing private folder.");
  const dir = realpathSync(folder);

  expect(relative(root, dir).split("/")[0] === "..", "Keep the folder outside the checkout.");

  return dir;
}

function copy(dir: string) {
  const manifest = join(dir, "images.json");
  const snapshot = join(dir, "snapshot.json");
  const importer = "import/run.ts";
  const media = (mode: string) => step(`media-${mode}`, dir, "import/media.ts", mode, "--manifest", manifest);

  const { sha256 } = step("capture", dir, "verify/run.ts", "capture", snapshot);
  step("stage", dir, importer, "stage");
  const { totals } = media("copy");
  const { ticket, warnings, left_out } = step("plan", dir, importer, "plan", manifest);
  step("prepare", dir, importer, "prepare", ticket, manifest);
  step("apply", dir, importer, "apply", ticket, manifest);
  const check = step("check", dir, "verify/run.ts", "check", snapshot, sha256);

  return {
    state: "copied", verdict: check.verdict, actors: check.actors, warnings, left_out,
    images_already_missing: totals.media_rows_already_missing, ticket,
  };
}

function main() {
  switch (action) {
    case "copy":
      return copy(privateFolder());
    case "open": {
      const dir = privateFolder();

      expect(existsSync(join(dir, "check.json")), "This folder has no finished copy.");
      const { ticket } = JSON.parse(readFileSync(join(dir, "plan.json"), "utf8"));

      return step("open", undefined, "import/run.ts", "open", ticket, join(dir, "images.json"), join(dir, "check.json"));
    }
    case "close":
    case "discard":
    case "try":
    case "status":
      return step(action, undefined, "import/run.ts", action);
    default:
      throw new Refusal("Usage: bun tools/switch.ts try | copy <folder> | open <folder> | close | discard | status");
  }
}

try {
  console.log(JSON.stringify(main(), null, 2));
  console.error(`Total: ${((Date.now() - started) / 1000).toFixed(1)} s`);
} catch (error) {
  console.error(error instanceof Refusal ? error.message : "Stopped by an unexpected error.");
  process.exitCode = 1;
}
