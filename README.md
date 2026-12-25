# Bluelearn Next

Bluelearn connects guides to the ideas they build on. Start with something you want to learn, follow a path, or draw your own map.

[Run locally](#run-the-preview) · [Contribute code](CONTRIBUTING.md) · [Report a vulnerability privately](SECURITY.md)

## Project

- [Find your way around](docs/project/overview.md) — explore the map, save a place and return to a path.
- [Write a guide](docs/project/writing-guidelines.md) — check a draft, publish an edition and understand verification.
- [Who decides what?](docs/project/governance.md) — propose a change or challenge a decision.
- [Code of conduct](CODE_OF_CONDUCT.md) — work together and report misconduct.

## Architecture

| I want to… | Start here |
| --- | --- |
| Trace a search or save through the code | [Architecture overview](docs/architecture/overview.md) |
| Understand what a migration must preserve | [Database](docs/architecture/database.md) |
| Diagnose missing data, images or sign-in | [Infrastructure](docs/architecture/infrastructure.md) |
| Test a build or plan a release | [Deployment and rollback](docs/architecture/deployment.md) |
| Run the built site and API routes together | [Local Hono Worker](edge/README.md) |
| Work on account requests | [Rust API setup](api/README.md) · [OpenAPI contract](api/openapi.yaml) |

## Run the preview

You need Git and [Bun](https://bun.sh/docs/installation) (tested with 1.4.4). No database or Rust installation is needed to browse the public catalogue.

```sh
git clone --branch beta https://github.com/bluelearn-org/bluelearn.git
cd bluelearn
bun tools/dev.ts
```

Already have the checkout? Run just `bun tools/dev.ts` from the root. It installs dependencies from `app/bun.lock`, reuses them on subsequent runs and starts Astro. Press Ctrl+C to stop.

**No Bun?** With Node.js 22.23.4 or newer and npm, run `node tools/dev.ts` instead. This fallback installs from `app/package.json` without creating an npm lockfile. Use Bun for reproducible builds.

Open [Home](http://127.0.0.1:3045/), type **Godot** and press Enter. The map should open on the page. Catalogue reads need an internet connection. The artwork ships with the app.

- **Local sample:** `bun tools/dev.ts --seeded` starts the [sample preview](http://127.0.0.1:3044/) and requires a [local catalogue service](docs/architecture/infrastructure.md).
- **Sign-in and publishing:** start the [account API](api/README.md#start-locally) separately. The launcher never starts or migrates a database.

This is a development preview. Policy drafts here do not change the [public project's rules](https://github.com/bluelearn-org/bluelearn/blob/main/CONTRIBUTING.md).
