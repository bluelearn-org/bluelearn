import type { SQL } from "bun";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { openDatabase, Refusal } from "../target";
import { Audit, digest, requireCheck } from "./audit";
import { access, createWalk } from "./access";
import { verify as catalogue } from "./catalogue";
import { verify as identity } from "./identity";
import { lineage } from "./lineage";
import { captureMedia, verify as media } from "./media";
import { verify as reader } from "./reader";
import { verify as relations } from "./relations";

const [mode, file, seal] = Bun.argv.slice(2);
const format = "bluelearn.verification/1";
const contract = digest(readFileSync(join(import.meta.dir, "contract.json"), "utf8"));
let phase = "input";

type Capture = {
  format: string;
  contract: string;
  project: string;
  source: Audit["source"];
  media: Record<string, string>;
};

function load(path: string): Capture {
  const text = readFileSync(path, "utf8");
  requireCheck(digest(text) === seal, "snapshot_digest");
  const capture = JSON.parse(text);
  requireCheck(capture.format === format && capture.contract === contract, "snapshot_contract");
  return capture;
}

// The actor walk needs the API that the copy keeps closed. This opens it for
// this transaction only, then writes nothing more and takes the grant back.
async function examine<T>(pool: SQL, work: (tx: SQL) => Promise<T>) {
  const db = await pool.reserve();
  await db`begin isolation level repeatable read`;
  try {
    if (mode === "check") {
      await db`grant usage on schema app_api to anon, authenticated`;
      await createWalk(db as unknown as SQL);
    }
    await db`set transaction read only`;
    return await work(db as unknown as SQL);
  } finally {
    await db`rollback`;
    db.release();
  }
}

async function main() {
  requireCheck((mode === "capture" || mode === "check") && file && isAbsolute(file), "usage");
  const dir = realpathSync(dirname(file));
  requireCheck(relative(realpathSync(join(import.meta.dir, "../..")), dir).split("/")[0] === "..", "private_directory_required");
  const path = join(dir, basename(file));
  const before = mode === "check" ? load(path) : null;
  const db = openDatabase(mode);
  phase = "connection";
  try {
    const report = await examine(db, async tx => {
      await tx`set local search_path = pg_catalog, pg_temp`;
      await tx`set local timezone = 'UTC'`;
      const [origin] = await tx`select system_identifier::text || ':' || oid::text as id
        from pg_control_system(), pg_database where datname = current_database()`;
      const project = digest(origin.id);
      requireCheck(!before || before.project === project, "snapshot_project");
      const audit = new Audit(tx, new Map(Object.entries(before?.media ?? {})));
      try {
        await audit.inventory(!!before);
        if (!before) {
          audit.phase = "source_media";
          const media = await captureMedia(audit);
          requireCheck(!Object.keys(audit.failures).length, "source_media_unreadable");
          const text = JSON.stringify({ format, contract, project, source: audit.source, media }) + "\n";
          writeFileSync(path, text, { mode: 0o600, flag: "wx" });
          return { verdict: "captured", sha256: digest(text), classes: Object.keys(audit.source).length };
        }
        requireCheck(JSON.stringify(before.source) === JSON.stringify(audit.source), "source_changed");
        const coverage = await lineage(audit);
        for (const verify of [identity, catalogue, relations, reader, media]) await verify(audit);
        const actors = await access(audit);
        const verdict = audit.finish() ? "pass" : "blocked";
        // Opening the copy asks for the report of exactly this run.
        const [run] = await tx`select id, checkpoint->>'ticket' as ticket from app_import.runs
          where state = 'complete' order by finished_at desc, id desc limit 1`;
        const source = Object.fromEntries(Object.entries(audit.source).map(([name, row]) => [name, {
          rows: row.rows, disposition: row.disposition, ...coverage[name],
        }]));
        return { format, verdict, contract, run: run?.id, ticket: run?.ticket, snapshot: seal,
          target: digest(JSON.stringify(audit.target)),
          source, comparisons: audit.comparisons, actors, failures: audit.failures };
      } finally {
        phase = audit.phase;
      }
    });
    console.log(JSON.stringify(report));
    if (report.verdict === "blocked") process.exitCode = 2;
  } finally {
    await db.close();
  }
}

main().catch(error => {
  // Errors can contain row data, including private manuscripts. Emit closed diagnostics only.
  const reason = error instanceof Refusal ? error.message : "unreadable";
  const sqlstate = /^[A-Z0-9]{5}$/.test(error?.errno) ? error.errno : undefined;
  console.log(JSON.stringify({ verdict: "blocked", phase, reason, sqlstate }));
  process.exitCode = 1;
});
