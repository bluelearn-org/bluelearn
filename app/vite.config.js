import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defineConfig } from "vite";
import { assembleCatalogue } from "../edge/src/catalogue-file.ts";
import { assembleCommunity } from "../edge/src/community-file.ts";
import { accountProxy, databaseService } from "./account-proxy.mjs";

// Keeps each answer of the catalogue in `folder` the first time it is read.
// A later read of the same address never reaches the catalogue. One file
// holds the content type, a line break, then the body.
// enough: a copy never expires, so a copied list does not follow a new guide.
// Remove the folder to read the catalogue again. Add a lifetime when a
// preview must follow the catalogue without a person who removes the folder.
function localCopy(folder) {
  const fileOf = (address) =>
    join(folder, createHash("sha256").update(address).digest("hex"));

  return {
    async read(address) {
      let bytes;

      try {
        bytes = await readFile(fileOf(address));
      } catch (error) {
        if (error.code === "ENOENT") return;

        throw error;
      }

      const end = bytes.indexOf(10);

      return {
        type: bytes.subarray(0, end).toString(),
        body: bytes.subarray(end + 1),
      };
    },
    async keep(address, type, body) {
      const file = fileOf(address);
      const draft = `${file}.${process.pid}.tmp`;

      await mkdir(folder, { recursive: true });
      await writeFile(draft, Buffer.concat([Buffer.from(`${type}\n`), body]));
      // A reader never sees a file that is half written.
      await rename(draft, file);
    },
  };
}

async function localTopics(server, origin) {
  const [{ Pool }, { syncTopics }, { lookupTopics }] = await Promise.all([
    import("pg"),
    import("./topic-sync.mjs"),
    import("./topic-api.mjs"),
  ]);
  const interval = Number(process.env.BLUEPRINT_SYNC_SECONDS || 86400);

  if (!Number.isInteger(interval) || interval < 1 || interval > 2147483)
    throw new Error(
      "Set BLUEPRINT_SYNC_SECONDS to a positive interval of at most 2147483 seconds.",
    );

  const pool = new Pool({
    host: process.env.BLUEPRINT_TOPIC_SOCKET,
    max: 3,
    connectionTimeoutMillis: 3000,
    statement_timeout: 10000,
  });
  pool.on("error", (error) => console.error("Topic database:", error.message));
  let stopped = false;
  let timer;

  async function refresh() {
    try {
      const counts = await syncTopics(pool, origin, origin);
      console.info("Topic sync:", counts);
    } catch (error) {
      console.error("Topic sync failed:", error.message);
    }

    if (!stopped) timer = setTimeout(refresh, interval * 1000);
  }

  server.httpServer.once("close", () => {
    stopped = true;
    clearTimeout(timer);
    void pool.end();
  });
  server.middlewares.use((req, res, next) => {
    if (req.url !== "/api/topic-matches") return next();

    if (req.socket.remoteAddress !== "127.0.0.1") {
      res.writeHead(403).end();
      return;
    }

    lookupTopics(req, res, pool, origin).catch(next);
  });

  await refresh();
}

// The deployed Worker builds the same file with the same code, then stores it.
async function wholeCatalogue(origin) {
  const { file, requestsFault } = await assembleCatalogue(origin);

  if (requestsFault) console.warn("Catalogue:", requestsFault);

  return {
    status: 200,
    type: "application/json",
    body: Buffer.from(JSON.stringify(file)),
    partial: Boolean(requestsFault),
  };
}

// Never copied to the disk: the database is local and changes.
async function wholeCommunity() {
  const { file } = await assembleCommunity(databaseService());

  return {
    status: 200,
    type: "application/json",
    body: Buffer.from(JSON.stringify(file)),
  };
}

// Only forward anonymous reads. Never forward a query vector to the catalogue.
async function classroom(server, live) {
  server.middlewares.use(accountProxy(live));
  const apiOrigin = live
    ? "https://api.bluelearn.org"
    : `http://127.0.0.1:${process.env.BLUEPRINT_API_PORT || 8803}`;
  const copy =
    process.env.BLUEPRINT_COPY_DIR && localCopy(process.env.BLUEPRINT_COPY_DIR);

  // Astro also configures a temporary middleware-only server during builds.
  if (server.httpServer && process.env.BLUEPRINT_TOPIC_SOCKET) {
    if (!process.env.BLUEPRINT_TOPIC_SOCKET.startsWith("/"))
      throw new Error(
        "BLUEPRINT_TOPIC_SOCKET must be a local PostgreSQL socket directory.",
      );
    await localTopics(server, apiOrigin);
  }

  server.middlewares.use(async (req, res, next) => {
    const url = new URL(req.url, "http://localhost");

    if (!url.pathname.startsWith("/api/")) return next();
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }

    const path = url.pathname.slice(4);
    const portrait = /^\/avatar\/[^/]+$/.test(path);
    const whole = path === "/catalogue";
    const community = path === "/community";

    if (
      !portrait &&
      !whole &&
      !community &&
      !/^\/(guides|objectives|profiles|users)\/./.test(path)
    ) {
      res.writeHead(404).end();
      return;
    }

    const address = `${apiOrigin}${path}${url.search}`;
    const copied = copy && !community && req.method === "GET";

    try {
      let answer = copied && (await copy.read(address));

      if (answer) answer.status = 200;
      else {
        if (whole) answer = await wholeCatalogue(apiOrigin);
        else if (community) answer = await wholeCommunity();
        else {
          const response = await fetch(address, {
            method: req.method,
            redirect: "error",
            signal: AbortSignal.timeout(15000),
          });
          answer = {
            status: response.status,
            type: portrait && response.ok ? "image/png" : "application/json",
            body: Buffer.from(await response.arrayBuffer()),
          };
        }

        if (copied && answer.status === 200 && !answer.partial)
          await copy.keep(address, answer.type, answer.body);
      }

      res.writeHead(answer.status, {
        "Content-Type": answer.type,
        "Cache-Control":
          portrait && answer.status < 300
            ? "private, max-age=3600"
            : "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(answer.body);
    } catch (error) {
      if (whole || community) console.error("Catalogue:", error.message);
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
}

export default defineConfig(({ mode }) => {
  const live = mode !== "seeded";
  const configure = (server) => classroom(server, live);
  const local = {
    host: "127.0.0.1",
    port: live ? 3045 : 3044,
    strictPort: true,
  };

  return {
    define: {
      "import.meta.env.BLUEPRINT_LIVE": live,
      // Where the first site stored its images. Only the build of a stage that
      // holds its guides knows it.
      "import.meta.env.BLUEPRINT_OLD_IMAGES": JSON.stringify(
        process.env.SUPABASE_URL
          ? `${process.env.SUPABASE_URL}/storage/v1/object/public/media/`
          : null,
      ),
      "import.meta.env.BLUEPRINT_VECTOR_LOOKUP": Boolean(
        process.env.BLUEPRINT_TOPIC_SOCKET,
      ),
    },
    build: { outDir: live ? "dist/live" : "dist/seeded" },
    server: local,
    preview: local,
    plugins: [
      {
        name: "blueprint-catalogue",
        configureServer: configure,
        configurePreviewServer: configure,
      },
    ],
  };
});
