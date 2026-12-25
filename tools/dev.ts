import { spawn } from "node:child_process";

const args = process.argv.slice(2);
const useBun = Boolean(process.versions.bun);

if (args.length > 1 || (args.length === 1 && args[0] !== "--seeded")) {
  console.error("Usage: bun tools/dev.ts [--seeded] (or node tools/dev.ts)");
  process.exit(1);
}

async function run(...args: string[]) {
  const child = spawn(useBun ? process.execPath : "npm", args, {
    cwd: `${import.meta.dirname}/../app`,
    stdio: "inherit",
    shell: !useBun && process.platform === "win32",
  });

  const code = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (status) => resolve(status ?? 1));
  });

  if (code !== 0) process.exit(code);
}

if (useBun) {
  await run("install", "--frozen-lockfile");
} else {
  await run("install", "--no-package-lock", "--no-audit", "--no-fund");
}

const mode = args.length ? ["--mode", "seeded"] : [];

if (!useBun && mode.length) mode.unshift("--");
await run("run", "dev", ...mode);
