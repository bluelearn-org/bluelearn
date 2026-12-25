# Account API

Use a Rust toolchain supporting edition 2024 and a **disposable local Bluelearn database**. Startup applies [migrations](migrations/) to an existing schema. A blank PostgreSQL database is not enough. See [database prerequisites](../docs/architecture/database.md).

## Start locally

From `api/`, with local Supabase running on the example ports:

```sh
export DATABASE_URL=postgres://postgres:postgres@127.0.0.1:18522/postgres
export BLUELEARN_AUTH_URL=http://127.0.0.1:18521/auth/v1
export COOKIE_SECURE=false
cargo run --locked
```

`DATABASE_URL` is required. `BIND` defaults to `127.0.0.1:8810`. Disable secure cookies only for local HTTP. GoTrue must use the same database. The preview accepts only loopback identity URLs; without one, identity routes return 503.

## Check a session

In [Blueprint](../README.md#run-the-preview), open **Personal → Sign in**. On the local sample seed use `seed@bluelearn.org` / `password123`. For registration or recovery, copy the link from the [test inbox](http://127.0.0.1:18524/) into the form without opening it.

Inspect `/account/me` in the browser's Network panel. Expect your account after sign-in and 401 after sign-out. When calling Rust directly, omit `/account`.

The [HTTP contract](openapi.yaml) lists routes and payloads. Send `X-Bluelearn: 1` on writes and all proxy requests. For account-specific operations, send `X-Bluelearn-User` with the ID from `/me`. This guards against a different account signing in from another tab; the server still checks the session and permissions.
