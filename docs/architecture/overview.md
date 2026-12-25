# Architecture

A reader can find a guide while the account service is down. Saving it to an account takes a different route. The public catalogue never needs the reader's session.

## Find a guide

[Blueprint](../../app/) builds each screen with Astro. [Pages](../../app/src/pages/) and layouts compose components. [Features](../../app/src/features/) own navigation, requests and browser storage. The [Atlas](../../app/src/atlas/) shows the public graph. [Private boards](../../app/src/features/desk-maps.js) keep the learner's own arrangement.

Search and **Check & place** share candidate matching. Word matching still works if the browser's embedding model fails. A suggested connection doesn't change the official map.

## Save a place

A device save stays in the browser. An account save goes through the [account proxy](../../app/account-proxy.mjs) to the [Rust API](../../api/README.md). Axum handles the request. The server checks the session, account status, roles and ownership before SQLx writes to PostgreSQL.

The [database](database.md) distinguishes a path's resume point from a world bookmark. To check a change, save a planet and an island on it, advance one step on a path, then reload. Both bookmarks should remain, but only the latest path position should reopen.

[Service connections](infrastructure.md) · [Build and release](deployment.md) · [All documentation](../../README.md)
