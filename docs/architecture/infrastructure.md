# Preview infrastructure

The [preview server](../../app/vite.config.js) connects the browser to separate services. Check the failing request in the browser's Network panel before restarting anything.

| Request | Destination | What to check |
| --- | --- | --- |
| `/api/` catalogue reads | `https://api.bluelearn.org` in public mode; local port `8803` in sample mode | Network access or the sample service. `BLUEPRINT_API_PORT` only changes the sample port. |
| Adam and logo images under `/assets/` | [Bundled assets](../../app/public/assets/) | Astro serves them directly in both modes. |
| `/account/` | Rust on local port `8810` | Start the [account API](../../api/README.md). If you change `BIND`, match its port with `BLUEPRINT_ACCOUNT_PORT`. |

The two preview modes use different session cookies. They can still share account records if they use the same database. A public guide with the same slug as a local guide isn't necessarily the same revision. Use **Explore → Local guides** to test voting.

## Optional services

- **Catalogue snapshots:** `BLUEPRINT_COPY_DIR` keeps successful anonymous reads on disk. Choose a fresh directory to see changed data. Never put account responses in this cache.
- **Vector search:** use a separate pgvector database. Set `PGDATABASE`, `PGUSER`, `PGPORT` and `BLUEPRINT_TOPIC_SOCKET` (an absolute PostgreSQL socket directory) before build and preview. `BLUEPRINT_SYNC_SECONDS` defaults to 86400. Device drafts can send a vector to the local `/api/topic-matches` endpoint. Treat vectors as private. Account drafts use browser matching.

## Identity

The [identity transport](../../api/src/identity.rs) expects a loopback database and a local HTTP GoTrue endpoint. A missing or incompatible auth URL can return 503 even when the catalogue works. Use the [local identity setup](../../api/README.md#start-locally), not hosted credentials.
