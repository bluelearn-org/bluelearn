# Contributing to Bluelearn

Start with what went wrong for someone. “Tab skips every page number” gives us a way to check a fix. “Rewrite pagination” doesn't.

## Before you start

Search [existing issues](https://github.com/bluelearn-org/bluelearn/issues) and ask for assignment before opening a PR. Confirm the target branch. Keep private preview material out of public reports. Use [private reporting](SECURITY.md) for vulnerabilities.

[Run the preview](README.md#run-the-preview). Work on a focused branch such as `fix/keyboard-pagination`. If the change affects who can see or publish work, [settle that decision](docs/project/governance.md) before implementing it.

## Check your change

Choose the check that can expose the failure. For navigation, use a keyboard and a phone. For a save, reload the result and try a stale edit. For permissions, try a different account and a signed-out browser. Keep a regression test when it catches a real failure that existing coverage misses.

Run the relevant commands from the repository root:

```sh
(cd app && bun run check && bun run build)
(cd api && cargo fmt --check && cargo clippy --locked --all-targets -- -D warnings && cargo build --locked)
```

Update the [HTTP contract](api/openapi.yaml) with API changes. Compilation alone cannot prove that a write persisted.

## Review process

Use a short title such as `fix(app): make pagination reachable by keyboard`. Sign off each commit with `git commit -s` under the [Developer Certificate of Origin](https://developercertificate.org/). Only submit material you can license under the project's [code](https://github.com/bluelearn-org/bluelearn/blob/main/LICENSE) or [content](https://github.com/bluelearn-org/bluelearn/blob/main/LICENSE-CONTENT) terms.

Link the issue, explain the outcome and say what you checked. You must understand and test what you submit. Never share credentials or private user data.

For public PRs, follow the [published review requirements](https://github.com/bluelearn-org/bluelearn/blob/main/CONTRIBUTING.md). A merge doesn't mean the change is live.
