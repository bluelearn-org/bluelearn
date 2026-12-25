import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SQL } from "bun";
import { expect } from "../target";

type Db = Awaited<ReturnType<SQL["reserve"]>>;

const read = (name: string) => readFileSync(join(import.meta.dir, name), "utf8");
const exec = async (db: Db, sql: string) => { await db.unsafe(sql).simple(); };

export const baseline = read("../../supabase/migrations/20261224000000_create_application.sql");

// The statements that give Next the sign-up and the readers. Staging leaves them
// out of the migration, and opening runs the same text.
const withheld = [
  ...baseline.matchAll(/^create trigger \w+\n(?:before|after) (?:insert|update|delete) on auth\.users\n[^;]+;/gm),
  ...baseline.matchAll(/^grant usage on schema app_api to anon, authenticated;/gm),
].map(([text]) => text);
const accountKey = "references auth.users (id) on delete cascade";

export function closedBaseline() {
  const script = withheld
    .reduce((text, statement) => text.replace(statement, ""), baseline)
    .replace(`id uuid primary key ${accountKey},`, "id uuid primary key,")
    .replace("(values ('media'), ('drafts'), ('protected'))", "(values ('drafts'), ('protected'))");

  expect(withheld.length === 4 && !script.includes("references auth.users")
    && !/\b(insert|update|delete) on auth\.users/.test(script),
    "Staging must not change when legacy identities change.");

  return script;
}

// What the first site has today. Going back restores exactly this.
const signup = "CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user()";
const profileKey = "FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE RESTRICT";
const openProfileKey = "FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE";
// It lets anyone with a token fill the public bucket. Next has limits of its
// own, so this right must not stay beside them.
const uploadPolicy = "Authenticated users can upload to the media bucket";
const uploadCheck = "((bucket_id = 'media'::text) AND (owner = ( SELECT auth.uid() AS uid)))";
const nextPolicies = [...baseline.matchAll(/^create policy "([^"]+)"\non storage\.objects /gm)]
  .map(([, name]) => name).sort().join("\n");
const nextTriggers = [...withheld.join("\n").matchAll(/create trigger (\w+)/g)].map(([, name]) => name);

type Hooks = { triggers: string[]; key: string; policies: string[]; upload: string | null };

async function hooks(db: Db): Promise<Hooks> {
  const [found] = await db`select
    array(select policyname::text from pg_policies
      where schemaname = 'storage' and tablename = 'objects' order by policyname collate "C") as policies,
    (select with_check from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname = ${uploadPolicy} and cmd = 'INSERT' and roles = '{authenticated}') as upload,
    array(select pg_get_triggerdef(oid) from pg_trigger
      where tgrelid = 'auth.users'::regclass and not tgisinternal and tgenabled = 'O' order by tgname) as triggers,
    (select pg_get_constraintdef(oid) from pg_constraint
      where conrelid = 'public.profiles'::regclass and conname = 'profiles_id_fkey') as key`;

  return found;
}

async function expectFirstSite(db: Db) {
  const { triggers, key, upload } = await hooks(db);

  expect(triggers.length === 1 && triggers[0] === signup && key === profileKey,
    "The sign-up of the first site is not in its known form.");
  expect(upload === uploadCheck, "The upload policy of the first site is not in its known form.");
}

// Sign-in and sign-up wait from here to the end of the transaction.
export const lockSignup = (db: Db) => db`lock table auth.users, public.profiles in access exclusive mode`;

async function takeOver(db: Db) {
  await expectFirstSite(db);

  await exec(db, `alter table app.accounts add constraint accounts_id_fkey foreign key (id) ${accountKey}`);
  // Next deletes the Auth user in one step. The old profile must go with it.
  await exec(db, `alter table public.profiles drop constraint profiles_id_fkey,
    add constraint profiles_id_fkey ${openProfileKey}`);
  await db`drop trigger on_auth_user_created on auth.users`;
  await exec(db, `drop policy "${uploadPolicy}" on storage.objects`);
  await exec(db, read("history-open.sql"));

  for (const statement of withheld) await exec(db, statement);

  const { triggers, policies } = await hooks(db);

  expect(triggers.length === 3 && triggers.every(text => text.includes(" EXECUTE FUNCTION app.")),
    "The new sign-up is not complete.");
  expect(policies.join("\n") === nextPolicies, "Storage has a policy that Next does not know.");
}

export async function open(db: Db, run: string, report: string) {
  await takeOver(db);
  await db`comment on schema app_import is null`;
  await db`update app_import.runs set checkpoint = checkpoint - 'closed_at'
    || jsonb_build_object('opened_at', clock_timestamp(), 'report', ${report}::text) where id = ${run}::uuid`;

  return { state: "open", run };
}

async function giveBack(db: Db) {
  const { key } = await hooks(db);
  // A later migration can add triggers of its own. They go too.
  const triggers: { name: string }[] = await db`select t.tgname as name from pg_trigger t
    join pg_proc p on p.oid = t.tgfoid
    where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal and p.pronamespace = to_regnamespace('app')`;

  expect(nextTriggers.every(name => triggers.some(trigger => trigger.name === name)) && key === openProfileKey,
    "Next is not open.");

  await db`revoke usage on schema app_api from anon, authenticated`;

  for (const { name } of triggers) await exec(db, `drop trigger "${name}" on auth.users`);

  await db`alter table app.accounts drop constraint accounts_id_fkey`;
  await exec(db, `alter table public.profiles drop constraint profiles_id_fkey,
    add constraint profiles_id_fkey ${profileKey}`);
  await exec(db, signup);
  await exec(db, `create policy "${uploadPolicy}" on storage.objects for insert to authenticated
    with check (bucket_id = 'media' and owner = (select auth.uid()))`);
  const [added] = await db.unsafe(read("return-people.sql"));
  await exec(db, read("history-close.sql"));
  await expectFirstSite(db);

  return added;
}

export async function close(db: Db) {
  const [last] = await db`select id from app_import.runs
    where checkpoint ? 'opened_at' and not checkpoint ? 'closed_at' order by finished_at desc limit 1`;

  expect(last, "Next is not open.");
  const added = await giveBack(db);

  await db`comment on schema app_import is 'Offline import staging'`;
  await db`update app_import.runs set checkpoint = checkpoint
    || jsonb_build_object('closed_at', clock_timestamp()) where id = ${last.id}::uuid`;

  return { state: "closed", run: last.id, ...added };
}

// Goes there and back inside one transaction that the caller rolls back. A
// hosted project can refuse a right that a local one gives.
export async function rehearse(db: Db) {
  const [server] = await db`select current_setting('server_version') as postgres`;

  await takeOver(db);
  await giveBack(db);

  return { state: "nothing changed", rights: "complete", ...server };
}

// Says which site has the sign-up, for example after a lost connection.
export async function status(db: Db) {
  const { triggers, key } = await hooks(db);
  const [{ staged }] = await db`select to_regclass('app_import.runs') is not null as staged`;
  const [run] = staged ? await db`select state, checkpoint ->> 'opened_at' as opened_at,
    checkpoint ->> 'closed_at' as closed_at from app_import.runs order by started_at desc limit 1` : [];
  const first = triggers.length === 1 && triggers[0] === signup && key === profileKey;
  const next = triggers.length >= 3 && triggers.every(text => text.includes(" EXECUTE FUNCTION app.")) && key === openProfileKey;

  return { state: first ? "first site" : next ? "open" : "unknown", staged, last_copy: run ?? null };
}

// Removes a copy that never opened, so that a later attempt starts clean.
export async function discard(db: Db) {
  const [{ staged }] = await db`select to_regclass('app_import.runs') is not null as staged`;

  // A copy can stop before it adds anything.
  if (!staged) {
    await expectFirstSite(db);

    return { state: "nothing to discard" };
  }
  const [state] = await db`select
    not exists(select from app_import.runs where checkpoint ? 'opened_at') as unopened,
    not exists(select from storage.objects where bucket_id in ('drafts', 'protected')) as empty`;

  expect(state.unopened, "This copy was open. It can hold new work, so it stays.");
  expect(state.empty, "Remove the files of the drafts and protected buckets first.");

  await db`drop schema app_api, app, app_import cascade`;
  // Storage refuses a plain delete, because one can leave files behind.
  await db`select set_config('storage.allow_delete_query', 'true', true)`;
  await db`delete from storage.buckets where id in ('drafts', 'protected')`;
  await expectFirstSite(db);

  return { state: "discarded" };
}
