# Edge

A Hono Worker that serves the built app, the catalogue reads and the account routes on one address. Accounts work only on your machine for now: the Worker passes them to the local [account API](../api/README.md).

## Run locally

Build the app first. In `app/`, run `bun run build` for the public catalogue or `bun run build --mode seeded` for the sample. Then, in `edge/`:

```sh
bun install --frozen-lockfile
bun run dev:preview   # public catalogue
bun run dev           # sample catalogue on port 8803
```

Open <http://127.0.0.1:4953>. `localhost` is a different address and its catalogue and account requests get 421.

If the account API is not on port 8810, add `--var ACCOUNT_ORIGIN:http://127.0.0.1:<port>`. On NixOS, set `NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt` to read the public catalogue.

## The stored catalogue

`GET /api/catalogue` returns every public list in one file: `guides`, `objectives`, `subjects`, `paths` (the path slugs of each subject) and `requests`. [`src/catalogue-file.ts`](src/catalogue-file.ts) builds it, and the Vite preview uses the same code.

A schedule rebuilds the file each minute and writes it to the `CATALOGUE_STORE` binding only when it changed. If a list fails, is incomplete or changes during the read, the last good copy stays. If only the request board fails, the new file keeps the last good board. `requests` is `null` when there is no earlier board. If the store is empty, the first request builds the file.

A free Worker gets 10 ms of CPU time and 50 subrequests for each run. In Node, the work of one refresh took 3 to 5 ms for 162 guides and 10 to 12 ms for a file three times as large. Check the CPU time of the first hosted refreshes: a run that Cloudflare stops leaves the old copy and writes no log line. One refresh can read at most 43 subjects with paths. Above that, it fails and the old copy stays.

### Beta

Beta reads its guides from the database of its accounts. PostgreSQL builds the whole file in `app_api.catalogue_file`, so a refresh is one database call. The Worker keeps the digest of its copy as metadata in the store and sends it with the call. While nothing changed, the file does not leave the database.

Each single read under `/api` is one call to an `app_api` function, listed in [`src/guides.ts`](src/guides.ts). The Worker passes the answer on without reading it. A guide marked as mature says so and keeps its title and credit, but has no summary, text or images. Portraits are SVG drawings of the same picture that the guide API sends as PNG.

The world map of beta is a stored file too. In `app/`, run this before each release build:

```sh
SUPABASE_URL=<project address> SUPABASE_KEY=<publishable key> node scripts/world-snapshot.mjs beta
bun run build
```

Set the same two variables for the build, because the pages need the address of the old images. Then run `bun run bundle:beta` in `edge/`. It stops when the map is missing. The [workflow](../docs/architecture/deployment.md#how-beta-is-deployed) does all of this and deploys.

Texts of the first site name an image by its public address. The pages read such an image from `/api/media/uploads/<name>`. The Worker asks the database first, and refuses an image that only mature, withdrawn or purged work uses.

### Verification

On `/check/`, authors can preview an account draft and either publish it to Community or send that version for verification. Submitted editions stay private until approval. The author can read the submission and feedback in `/drafts/`. To resubmit, edit the draft first.

Verifiers and admins can claim a case at `/review/`, adjust its prerequisites and next steps, and approve it or return feedback. The author cannot claim their own submission. Apply the review migration before deploying the Worker.
### Community guides

`GET /api/community` returns the published Community guides in the same shape as the catalogue file. The database function `app_api.community_file` builds it, and [`src/community-file.ts`](src/community-file.ts) reads it with one request. The file is the same for every reader: a mature guide has its title and no summary. A guide's slug is the id of its edition. A subject that is only a name gets a slug that starts with `name:`.

The schedule refreshes this file before the catalogue, in the same run.

`?after=<edition id>` skips a stored copy without that edition. The app sends it after a writer publishes. A stage without accounts answers 503.

`/map/` shows only the Verified catalogue. The Community snapshot is still generated separately. In `app/`, set `SUPABASE_URL` and `SUPABASE_KEY`, run `node scripts/world-snapshot.mjs community`, then build. A guide published later is not on the map until you do this again. The file in the repository has no guides.

`wrangler dev` does not run the schedule, and it keeps its store between runs. To refresh your local copy:

```sh
curl http://127.0.0.1:4953/cdn-cgi/handler/scheduled
```

No store has an `id`, because none is hosted. The first `wrangler deploy` would create one, so set the `id` before you deploy if a store already exists.

Each API and account response has a `Server-Timing` header with `total`, `store` and `upstream` in milliseconds. The log line has the same numbers.

A request that emails a link answers after two seconds with the same result for every address, so it does not show who has an account. When Auth refused to send, only the log line says so, with `"failure":"email limit"`.

## Request boundary

Send `X-Bluelearn: 1` on every `/account` request, including reads. Writes also require the site's exact `Origin`. The Worker returns 413 for an oversized body, 414 for an address over 2,048 characters, 421 for a different origin in the request URL and 503 for a missing service. A redirect, connection failure or timeout waiting for response headers returns 502.

The Worker waits up to 15 seconds for headers, or 60 seconds when sending a request body. It does not cut off a response already streaming to the reader. Use `X-Request-Id` to match a failure to its log line.

## Shared maps

`/maps/?share=<token>` opens a map by its link, and `/maps/?shared=<id>` opens one for an invited account. The Worker serves `/maps/` so that these two addresses get `noindex`, `no-store` and a referrer policy that hides the token. `GET /account/shared?share=<token>` is the only sharing route without an account. A wrong, revoked or uninvited request gets 404.

## Old addresses

Links to the first site and mail that is already sent keep working. [`src/links.ts`](src/links.ts) sends each old address to its page. A link to one revision opens that revision or says that it is unavailable. No static file has one of these paths, so they need no entry in `run_worker_first`.

## Settings

[`src/settings.ts`](src/settings.ts) checks `STAGE`, `SITE_ORIGIN`, `CATALOGUE_ORIGIN`, `SUPABASE_URL` and `SUPABASE_KEY` together. If one is missing or belongs to another stage, every catalogue and account request gets 503 and nothing is sent.

Local, preview and live read their guides from `CATALOGUE_ORIGIN`. Beta must not have one. Only beta has a public address.

## Check a change

```sh
bun run check         # types
bun run bundle:beta   # builds the bundle, uploads nothing
bun run bundle:live   # builds the bundle, uploads nothing
```

To add a list, add it to [`src/catalogue-file.ts`](src/catalogue-file.ts). To add any other request, list its route in [`src/guides.ts`](src/guides.ts) or [`src/account.ts`](src/account.ts). A route that is not listed gets 404.
