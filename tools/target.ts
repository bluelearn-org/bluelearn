import { SQL } from "bun";
import { closeSync, openSync, readFileSync, readSync, writeSync } from "node:fs";

// The only hosted project that these tools can reach: the database of the beta.
const BETA = "kohuabilgjagqzxvnxwo";

// Its message is safe to print. Any other error can hold an address or a value.
export class Refusal extends Error {}

export function expect(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Refusal(reason);
}

// Asks the terminal itself, so neither a script nor a pipe can answer.
function confirm(action: string) {
  const phrase = `${action} ${BETA}`;
  const answer = Buffer.alloc(256);
  let terminal: number;
  let length: number;

  try {
    terminal = openSync("/dev/tty", "r+");
  } catch {
    throw new Refusal("The hosted beta needs a person at a terminal.");
  }

  try {
    writeSync(terminal, `This is the HOSTED beta. Type "${phrase}" to continue: `);
    length = readSync(terminal, answer);
  } finally {
    closeSync(terminal);
  }

  expect(answer.toString("utf8", 0, length).trim() === phrase, "Not confirmed. Nothing was done.");
}

export function openDatabase(action: string) {
  const { PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE, PGSSLROOTCERT } = process.env;

  expect(PGHOST && PGPORT && PGUSER && PGPASSWORD && PGDATABASE === "postgres",
    "Set PGHOST, PGPORT, PGUSER, PGPASSWORD and PGDATABASE=postgres.");
  const options = { adapter: "postgres", hostname: PGHOST, port: Number(PGPORT), username: PGUSER,
    password: PGPASSWORD, database: PGDATABASE, max: 1 } as const;

  if (PGHOST === "127.0.0.1" && PGUSER === "postgres") return new SQL({ ...options, tls: false });

  const direct = PGHOST === `db.${BETA}.supabase.co` && PGUSER === "postgres";
  const pooled = /^aws-\d-[a-z\d-]+\.pooler\.supabase\.com$/.test(PGHOST) && PGUSER === `postgres.${BETA}`;

  // The pooler on port 6543 changes the session between transactions, which
  // drops the lock and the temporary tables of a run.
  expect((direct || pooled) && PGPORT === "5432",
    "These tools open 127.0.0.1 or the beta database on port 5432, and nothing else.");
  // A rehearsal has a local password. It must never start against the real host.
  expect(PGPASSWORD.length >= 12 && !PGPASSWORD.includes("postgres"),
    "This is a local password. The beta database needs its own.");
  expect(PGSSLROOTCERT, "Set PGSSLROOTCERT to the certificate of the project's database settings.");
  expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED === undefined, "Unset NODE_TLS_REJECT_UNAUTHORIZED.");
  const ca = readFileSync(PGSSLROOTCERT, "utf8");

  confirm(action);

  return new SQL({ ...options, tls: { ca, rejectUnauthorized: true, serverName: PGHOST } });
}

// Storage and the database must be one project. The callers compare the buckets
// that both of them report.
export function openStorage() {
  const { STORAGE_URL, STORAGE_KEY, HTTP_PROXY, http_proxy } = process.env;
  const url = URL.parse(STORAGE_URL ?? "");
  const path = url?.pathname.replace(/\/$/, "");

  expect(url && !url.username && !url.password && !url.search && !url.hash && (path === "" || path === "/storage/v1")
    && (url.origin === `https://${BETA}.supabase.co`
      || (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))),
    "Set STORAGE_URL to a loopback address or to the beta project.");
  expect(STORAGE_KEY && /^[\w.-]+$/.test(STORAGE_KEY), "Set STORAGE_KEY to the service key of the same project.");
  // A proxy would receive the service key and the private bytes.
  expect(!HTTP_PROXY && !http_proxy, "Unset HTTP_PROXY for this command.");

  // The runbook gives the address of the project, and Storage answers below it.
  return { base: `${url.origin}/storage/v1`, key: STORAGE_KEY };
}
