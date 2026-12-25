import { request } from "node:http";

const accountPort = () => Number(process.env.BLUEPRINT_ACCOUNT_PORT || 8810);

// The Community list comes from the local database, as it does in the Worker.
export const databaseService = () => ({
  url: process.env.SUPABASE_URL || "http://127.0.0.1:18621",
  key: process.env.SUPABASE_KEY || "",
});

// Keep account traffic out of the anonymous catalogue and its on-disk copies.
// Cookies are shared across localhost ports, so give each preview its own name.
export function accountProxy(live) {
  const cookie = live ? "bl_live_session" : "bl_seeded_session";
  const port = accountPort();

  return (req, res, next) => {
    if (!req.url.startsWith("/account/")) return next();

    res.setHeader("Cache-Control", "private, no-store");
    const path = req.url.slice("/account".length);

    // Forward only the account service's route families. Never resolve a
    // browser-supplied URL against the upstream or forward browser cookies.
    const route = path.split("?", 1)[0];

    if (
      !/^\/(?:session|me|drafts|identity|profile|notices|follows|reader|community|shelf|boards|requests)(?:\/[\w-]+)*$/.test(
        route,
      )
    ) {
      res.writeHead(404).end();
      return;
    }

    const { headers, method } = req;
    const origin = `${req.socket.encrypted ? "https" : "http"}://${headers.host}`;

    if (
      headers["x-bluelearn"] !== "1" ||
      (headers.origin && headers.origin !== origin) ||
      (headers["sec-fetch-site"] && headers["sec-fetch-site"] !== "same-origin")
    ) {
      res.writeHead(403).end();
      return;
    }

    const session = headers.cookie
      ?.split(/;\s*/)
      .find((c) => c.startsWith(`${cookie}=`));

    // Without this preview's cookie there is no identity for Rust to resolve.
    if (!session && method === "GET" && route === "/me") {
      res.writeHead(401).end();
      return;
    }

    const upstream = { "x-bluelearn": "1" };
    for (const key of ["content-type", "content-length", "x-bluelearn-user"]) {
      if (headers[key]) upstream[key] = headers[key];
    }

    if (session)
      upstream.cookie = `bl_session=${session.slice(cookie.length + 1)}`;

    const api = request(
      { host: "127.0.0.1", port, method, path, headers: upstream },
      (response) => {
        const type = response.headers["content-type"];
        const token = response.headers["set-cookie"]?.find((c) =>
          c.startsWith("bl_session="),
        );

        if (type) res.setHeader("Content-Type", type);
        if (token) {
          res.setHeader(
            "Set-Cookie",
            token
              .replace(/^bl_session=/, `${cookie}=`)
              .replace("Path=/;", "Path=/account;"),
          );
        }

        res.writeHead(response.statusCode);
        response.on("error", () => res.destroy());
        response.pipe(res);
      },
    );
    api.on("error", () => {
      if (!res.headersSent) res.writeHead(502).end();
      else res.destroy();
    });
    api.setTimeout(15000, () => api.destroy());
    res.on("close", () => api.destroy());
    req.pipe(api);
  };
}
