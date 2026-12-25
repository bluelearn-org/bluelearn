# Database

## Clean local Supabase

Use a new local project for the [application schema](../../supabase/migrations/). It does not import the old database or support the Rust preview. From the repository root, with Docker and Supabase CLI 2.105.0:

```sh
supabase start
supabase migration up --local
psql -X -v ON_ERROR_STOP=1 postgresql://postgres:postgres@127.0.0.1:18622/postgres -f supabase/manifest.sql
supabase gen types typescript --local --schema app_api > edge/src/database.types.ts
```

The migration installs the required reference rows without a seed. The [inventory](../../supabase/manifest.sql) lists tables, command access, reference data and Storage policies. Run migrations explicitly, never at application startup. Use `supabase stop` to keep your local data.

Use the [Worker database type](../../edge/src/database.ts) for RPC calls. The raw generator cannot tell which arguments and returned fields can be null.

Only `app_api` is exposed to the Data API. Call it with the caller's token. The application tables and import records are private. Only ungated published images belong in `media`. Drafts use the author's account ID as the first path segment in `drafts`. A published edition keeps using the private object of its draft. Storage policies let a reader download the images of an edition that they may open, but never list a private bucket.

## Sign-in emails and Auth settings

The emails are in [`supabase/templates`](../../supabase/templates/). Each link opens `/settings/` at `site_url` with its token after the `#`, which a browser never sends to a server. Opening it changes nothing. The button in the dialog uses the link up. Two triggers on `auth.users` do the rest: the first confirmation drops a password that was set before it, and a new email ends every older session.

[`config.toml`](../../supabase/config.toml) only sets up a local project. After you edit it or a template, run `supabase stop` and `supabase start`. A hosted project needs the three templates with their subjects, and these settings:

| Setting | Value |
| --- | --- |
| Site URL | The address of the site, for beta `https://beta.bluelearn.org`. The emails link there. |
| Confirm email | On |
| Secure email change, which confirms both addresses | On |
| Secure password change | On |
| Minimum password length | 8 |
| Anonymous sign-ins | Off |

These exist only there:

- Turn on **Require current password when changing password**. The Worker already sends that password, and recovery still works. CLI 2.105.0 refuses the setting in `config.toml`, so it is off locally.
- Set up your own mail service. A free project [cannot change its templates](https://supabase.com/docs/guides/auth/auth-email-templates#hosted-projects) without one. Turn off link tracking there, because it rewrites the links.
- Auth [limits sign-ins, renewals and emails by address](https://supabase.com/docs/guides/auth/rate-limits), and every reader arrives from the Worker. Raise those limits before you open a site.

## Rehearse an import locally

Use a disposable local Supabase project containing the historical tables and synthetic accounts. Do not start with the clean application schema. The importer accepts the original database or the original database with all ten preview extensions. It reads a consistent snapshot in the same project. It does not export passwords or copy sessions.

Set `PGHOST=127.0.0.1`, `PGDATABASE=postgres`, `PGUSER=postgres`, `PGPORT` and `PGPASSWORD` for that project. Set `STORAGE_URL` and `STORAGE_KEY`, the service key, for the same project. Then run every step in order, with a new private folder outside the checkout:

```sh
bun tools/switch.ts copy "$FOLDER"
bun tools/switch.ts open "$FOLDER"
bun tools/switch.ts close
```

The [switch](deployment.md#the-switch-from-the-first-site) uses the same commands. After an interruption, repeat `copy` with the same folder. A step that left its report there does not run again. `bun tools/switch.ts discard` removes a copy that never opened.

The steps can also run alone. Use an absolute `MANIFEST` path in a private directory outside the checkout. Keep the file across retries.

```sh
bun tools/import/run.ts stage
bun tools/import/media.ts plan --manifest "$MANIFEST"
bun tools/import/media.ts copy --manifest "$MANIFEST"
bun tools/import/media.ts verify --manifest "$MANIFEST"
bun tools/import/run.ts plan "$MANIFEST"
```

`stage` installs a closed copy of the application schema. The legacy signup trigger stays in charge. The staging account table deliberately has no cascading key to Auth, and none of our triggers on `auth.users` are installed. `open` adds them in one transaction, after it compares the source, the copy and the check report with the ticket.

Stop source and Storage writes before copying. Both plans are read-only. The database plan checks structure and parent keys, not every conversion. New image copies stay private. The first site made every upload public. Such an image stays where it is, even when only a draft uses it, and the ledger marks it `unpublished`. An image of a mature guide, or one that only purged text uses, stops the copy. A record whose file was already missing is copied and counted as `images_already_missing`, and its image shows as missing. A file that disappears after `capture` stops the check. An early account without a row in `user_statuses` is active, as on the first site. The plan counts the guides for each warning. It also counts the rows that a deleted account left behind, which are not copied. Stop on any exception. Use the plan's `ticket` as `TICKET`:

```sh
bun tools/import/run.ts prepare "$TICKET" "$MANIFEST"
bun tools/import/run.ts apply "$TICKET" "$MANIFEST"
```

`prepare` records the snapshot. `apply` copies the rows in one transaction. After interruption, verify the bytes and repeat `apply` with the same ticket. A stopped copy leaves its reasons and source keys in `app_import.exceptions`. The previous complete copy remains intact.

For a later source snapshot, repeat the media checks and database plan. Use a new manifest path if the source media changed. `refresh` with the new ticket replaces the previous staging copy, including deletions. It refuses changed target rows. Never use it to merge work from two writers.

For a standalone link check, set `DATABASE_URL` for the same local project and pipe one old address to `bun tools/import/links.ts`. Use `--actor` with a synthetic account UUID to check a private link. The resolver returns a destination, not permission to bypass reading checks. `--aliases <kind> <uuid>` lists former addresses; keep this output private.

## Check a disposable copy independently

Freeze the source and Storage first. Use the same settings as above. Use an absolute `CAPTURE` path outside the checkout in a private directory. **Before `stage`**, run:

```sh
bun tools/verify/run.ts capture "$CAPTURE"
```

Keep the printed SHA-256 separately as `SEAL`. A later capture cannot prove what existed before the copy. The file contains restricted identifiers and digests, not passwords or manuscripts.

Finish the copy, then run the check:

```sh
bun tools/verify/run.ts check "$CAPTURE" "$SEAL"
```

The check reads as each account, which needs the closed API. It opens the API inside its own transaction, makes that transaction read-only and rolls it back, so nobody else sees it open. It compares source identities, target fields, the reverse ledger, served bytes and private reads. Give a second operator the frozen database and Storage, the same verifier revision, the capture and its seal. They run only `check`. Compare the JSON reports. A pass exits 0, discrepancies exit 2, and an unreadable or incomplete check exits 1.

## Rust preview

The [Rust migrations](../../api/migrations/) extend a Bluelearn PostgreSQL database. They assume existing Auth users, profiles, roles, account status, guides, revisions and requests. Use a separate local copy with synthetic data. Point GoTrue and Rust at the same database.

## What must survive a change

All names below are in the `api` schema unless qualified. Read the SQL for columns and constraints.

| Data | Rule |
| --- | --- |
| `sessions` | Store a token digest, not the cookie. Credential changes revoke sessions through a trigger on `auth.users`. |
| `boards`, `draft_details` | Check ownership. Details belong to a draft revision. Reject stale writes rather than replacing the newer copy. |
| `shelf_items` | A path has one resume point. A planet, an island on it and a guide there are three independent bookmarks. Preserve the selected explanation and catalogue. |
| `reading_preferences` | History starts off. A write from an older consent epoch must not repopulate cleared history. |
| `community_previews`, `community_guides`, `community_editions` | Check the preview before publishing. Removing the draft or author must not remove the edition. Verification applies to one edition. |
| `request_authors`, `request_answers`, `request_board` | Only the requester chooses an answer. It must belong to that request. |
| `reader_editions` | Check the local guide and revision. A shared slug does not establish identity. |

## Before changing stored data

Add a migration instead of editing one already applied. Start the [API](../../api/README.md) twice against an isolated copy. Check old and new records. Try a second account and a signed-out reader. Inspect stored rows as well as responses. Know the [way back](deployment.md#the-way-back) before a hosted migration.
