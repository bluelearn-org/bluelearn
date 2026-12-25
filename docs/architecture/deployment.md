# Build and deployment

## Test a build locally

After [installing dependencies](../../README.md#run-the-preview), stop the dev server on the port you want to use. Run both commands in `app/` with the same mode.

| Catalogue | Build | Serve locally | Output |
| --- | --- | --- | --- |
| Public | `bun run build` | `bun run preview` | `dist/live` |
| Sample | `bun run build --mode seeded` | `bun run preview --mode seeded` | `dist/seeded` |

Open Home, search for a guide, open its map and go Back. Check an image as well as the text. For account changes, [check a session](../../api/README.md#check-a-session) and reopen a saved draft after a reload.

## How beta is deployed

A push to the branch `beta` runs [`deploy-beta.yml`](../../.github/workflows/deploy-beta.yml). It checks the code, applies new migrations, reads the maps from the database, builds the app and deploys the [Worker](../../edge/README.md) to `beta.bluelearn.org`. It never runs the switch below.

- The branch must hold only the Next migrations. Delete the migrations of the first site from it.
- Add each later change as a new file in `supabase/migrations`. The site that is already live must work with it, because it runs before the new site is there.
- Before the switch, the step "Apply later migrations" fails and the run stops there. That is correct.
- The deploy cannot take `beta.bluelearn.org` from Cloudflare Pages while its DNS record exists. It then uploads the Worker and fails. Step 5 of the switch removes both first.
- Do not push to `beta` between the way back and a new switch.

### What must exist first

| Where | What |
| --- | --- |
| GitHub environment `beta` | Secrets `CLOUDFLARE_API_TOKEN`, `SUPABASE_DB_URL`. Variables `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`. All of them must name the project in [`wrangler.jsonc`](../../edge/wrangler.jsonc). `SUPABASE_DB_URL` must be the session pooler on port 5432, because GitHub has no IPv6. |
| Cloudflare token | Edit rights for Workers scripts, Workers KV and, for `bluelearn.org`, Workers routes and DNS. The old workflow only proves that the token can deploy Workers and Pages. Check the rest before the day. |
| KV store | Nothing. The first deploy creates it. If one exists already, put its `id` in `wrangler.jsonc`. |

## The switch from the first site

One person runs this once, at a terminal, with the checkout that will be deployed. The first site is closed from step 1, and Next is open after step 6.

Practise first with a private local copy. The commands are the same, and only the addresses differ.

### Before the day

1. Write down the present settings, because the way back needs them: the Data API schemas, the Auth emails, address and password rules, and the Pages project with the DNS record of `beta.bluelearn.org`.
2. Make a private backup of the database and of the stored files.
3. Make a private folder outside the checkout: `mkdir -m 700 "$FOLDER"`. Use a new folder for each attempt.
4. Download the database certificate from the project's database settings. Then set these in `bash`. The two secrets stay out of its history:

   ```sh
   export PGHOST=… PGPORT=5432 PGUSER=… PGDATABASE=postgres PGSSLROOTCERT=…
   export SUPABASE_URL=https://….supabase.co SUPABASE_KEY=sb_publishable_…
   export STORAGE_URL="$SUPABASE_URL"
   read -rsp "Database password: " PGPASSWORD && export PGPASSWORD
   read -rsp "Service key: " STORAGE_KEY && export STORAGE_KEY
   ```

5. At a quiet hour, run `bun tools/switch.ts try`. It goes to Next and back in one transaction and cancels it, so nothing stays. Sign-ins wait for a few seconds. It must print `"rights": "complete"`. Otherwise the project refuses something that the switch needs, and you must not start.

Every command shows a sentence that you must type before it opens the hosted beta. The tools refuse every other host, port 6543 and a local password. They do not ask on `127.0.0.1`, so close any tunnel to another database first.

### On the day

| Step | Do | Go on when |
| --- | --- | --- |
| 1 | In Supabase, turn off the Data API and new sign-ups. | The first site shows no guides. |
| 2 | `bun tools/switch.ts copy "$FOLDER"` | It prints `"verdict": "pass"`. |
| 3 | `bun tools/switch.ts open "$FOLDER"` | It prints `"state": "open"`. |
| 4 | Turn on the Data API with `app_api` as the only schema. Copy the [emails and Auth settings](database.md#sign-in-emails-and-auth-settings). Leave sign-ups off. | The first command below prints 200. |
| 5 | In Cloudflare, remove `beta.bluelearn.org` from the Pages project and delete its DNS record. Then push Next to `beta`, or run the workflow. | The workflow is green. |
| 6 | Turn on sign-ups. The saved setting can be on while Auth still refuses, so wait until `$SUPABASE_URL/auth/v1/settings` shows `"disable_signup":false`, and save it again if it does not. Open `beta.bluelearn.org`. Sign in with an old password, open an old draft with an image, publish a test guide, and sign up with a new address. | All four work. |

```sh
# Step 4: Next answers.
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$SUPABASE_URL/rest/v1/rpc/map_edges" \
  -H "apikey: $SUPABASE_KEY" -H 'Content-Profile: app_api' -H 'Content-Type: application/json' -d '{}'

# Step 3 of the way back: the first site answers.
curl -s -o /dev/null -w '%{http_code}\n' "$SUPABASE_URL/rest/v1/guides?select=id&limit=1" -H "apikey: $SUPABASE_KEY"
```

Stop and ask when a step does not give its result:

- **Before step 3** nothing of the first site has changed. Run `bun tools/switch.ts discard`, then turn the Data API and sign-ups on again.
- **`open` or `close` did not report success.** The connection can break after the database has finished. Run `bun tools/switch.ts status`. The state `first site` or `open` says which one has the sign-up.
- **"Source, target, mapping or media changed"** means that someone wrote after the copy. Discard, use a new folder and start again at step 2.
- **"Expected the unmodified legacy project"** or `unreadable` after an interruption means that a step finished without its report. Discard, then use a new folder.
- **After step 3** use the way back.

`discard` refuses while the `drafts` or `protected` bucket holds files. Remove those files first.

**After every restart, prove that no file was lost in between.** A new capture cannot know a file that is already gone. Compare the two folders after the new copy. This must print `[]`:

```sh
jq -n --slurpfile old "$OLD_FOLDER/snapshot.json" --slurpfile new "$FOLDER/snapshot.json" \
  '($old[0].media | keys) - ($new[0].media | keys)'
```

If it prints an identifier, restore that file from the backup, discard and copy again. The practice run on 25 December 2026 counted 13 for `images_already_missing`. Find the reason for any higher number before you open.

A stopped copy prints a reason, a count and identifiers, never a title. Correct the source, discard, and use a new folder:

| It stopped at | The rows are |
| --- | --- |
| `capture` | Printed. `unregistered_source_object` is a stored file that no record of the first site names. |
| `media-copy` | Under `exceptions` in `images.json` of the folder. `media_protected_public` means that a mature guide uses a public image. A person must decide about it, because the tools do not. |
| `plan` | Printed under `examples`, at most 50. |
| `prepare`, `apply` | In `app_import.exceptions`. |
| `check` | Counted by kind in the printed report. `media_assets.lost_object` is a file that disappeared after `capture`. Restore it from the backup first. |

People must sign in again. Sessions of the first site do not carry over. Someone who signed up before the switch and opens that email after it is confirmed, but must then use **Forgot password?** to set a password.

### The way back

| Step | Do | Go on when |
| --- | --- | --- |
| 1 | Disable the workflow. In Supabase, turn off the Data API and new sign-ups. | Next shows no accounts. |
| 2 | `bun tools/switch.ts close` | It prints `"state": "closed"`. |
| 3 | Restore the Data API schemas and the Auth settings that you wrote down. Turn on sign-ups. | A read of `public.guides` answers 200. |
| 4 | Remove the domain from the Worker `bluelearn-next-beta`. Add it to the Pages project again and check its DNS record. | `beta.bluelearn.org` shows the first site. |
| 5 | Sign in with an old account and with one that joined on Next. Sign up with a new address. | All three work. |

- An account that joined on Next works on the first site with the same password. If its name belongs to an old profile, a longer name is made from it. Its birth date does not come along. Someone who had not used the link in the email yet asks for a new one.
- Guides, drafts, votes, changed names, and roles or bans given on Next do not appear. They stay in the closed Next tables.
- A draft that was deleted on Next is there again, but its image can be missing. An account that was deleted on Next stays deleted.
- `open`, `refresh` and `discard` refuse after Next was used, because each would lose work. A second switch needs a decision about that work first.

### What changes for the first site

| Command | Change |
| --- | --- |
| `copy` | Adds the schemas `app`, `app_api` and `app_import`, two private buckets and four Storage policies. Fills in the owner of a stored file only when it has none and its uploader is known. |
| `open` | Moves sign-up from `public.handle_new_user` to Next and adds two more triggers on `auth.users`. Changes the key `public.profiles_id_fkey` from `on delete restrict` to `on delete cascade`. Drops the policy that let everyone upload to the public bucket. Renames the list of old migrations to `supabase_migrations.first_site_migrations`. |
| Next, while open | Deleting an account also deletes its old profile, votes, follows, notices, roles and birth date. Old guides and reviews stay, without the person's name, as on the first site. Its public images go too, unless a published guide, another draft or an open review uses them. |
| `close` | Takes back everything that `open` did. Adds one row in `public.profiles` and one in `public.user_statuses` for each account that joined on Next. The schemas, buckets and policies of `copy` stay. |
