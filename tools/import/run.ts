import type { SQL } from "bun";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, openDatabase, Refusal } from "../target";
import { baseline, close, closedBaseline, discard, lockSignup, open, rehearse, status } from "./handover";
import sources from "./source.json";

const read = (name: string) => readFileSync(join(import.meta.dir, name), "utf8");
const digest = (input: string) => createHash("sha256").update(input).digest("hex");
const pinned = "0f0fc9717e273b9147281724757349fd3f65ef86839666287c20a3b758b84b39";
const sourceTables = Object.keys(sources);
const excluded = new Set(["api.sessions", "api.community_previews"]);
const files = ["accounts", "catalogue", "relations", "catalogue-links", "reader", "media"];
const [command, ticket, manifest, reportFile] = Bun.argv.slice(2);

type Db = Awaited<ReturnType<SQL["reserve"]>>;
// Migration code is fixed at build time. Values from operators and records use bound parameters.
const exec = async (db: Db, sql: string) => { await db.unsafe(sql).simple(); };

async function schema(db: Db) {
  const actual: { name: string; columns: string; keys: string[] }[] = await db`
    select n.nspname || '.' || c.relname as name,
           string_agg(a.attname || ':' || format_type(a.atttypid,a.atttypmod)
             || case when a.attnotnull then '!' else '' end, ',' order by a.attname collate "C") as columns,
           (select array_agg(k.attname::text order by x.ord)
            from pg_constraint pk cross join lateral unnest(pk.conkey) with ordinality x(num,ord)
            join pg_attribute k on k.attrelid = c.oid and k.attnum = x.num
            where pk.conrelid = c.oid and pk.contype = 'p') as keys
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where n.nspname in ('public','api') and c.relkind in ('r','p')
    group by c.oid, n.nspname order by 1`;
  const next = actual.some(r => r.name.startsWith("api."));
  const expected = sourceTables.filter(n => next || n.startsWith("public."));

  expect(actual.length === expected.length, "Unexpected source tables.");
  for (const name of expected) {
    const [keys, spec] = sources[name as keyof typeof sources] as [string[], string];
    const fields = !next && name === "public.account_details" ? spec.replace("updated_at:timestamp with time zone!,", "") : spec;
    const table = actual.find(row => row.name === name);

    expect(table?.columns === fields && table.keys?.join() === keys.join(), `Source shape mismatch: ${name}`);
  }
  return { next, expected, version: digest(JSON.stringify(actual)) };
}

async function stage(db: Db) {
  // Keep the legacy signup trigger and public bucket. The new API stays closed throughout the copy.
  const [state] = await db`select to_regnamespace('app') is null and to_regnamespace('app_api') is null
    and to_regnamespace('app_import') is null
    and exists(select from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'on_auth_user_created' and tgenabled = 'O')
    and exists(select from storage.buckets where id = 'media' and public)
    and not exists(select from storage.buckets where id in ('drafts','protected')) as ready`;
  expect(state.ready, "Expected the unmodified legacy project, not an existing installation.");
  // The foreign key would cascade legacy Auth deletions into the staging copy.
  await exec(db, closedBaseline());
  await db`comment on schema app_import is 'Offline import staging'`;
}

// An upstream-only installation has none of the optional Next extension. A partial one is refused.
function sourceSQL(sql: string, next: boolean) {
  if (next) return sql;
  return sql.replace(/\b(from|join)\s+api\.(\w+)/gi, (_match, verb, name) => {
    const [, columns] = sources[`api.${name}` as keyof typeof sources] as [string[], string];
    const fields = columns.split(",").map(column => {
      const [key, type] = column.replace("!", "").split(":");

      return `null::${type} as ${key}`;
    });
    return `${verb} (select ${fields.join(",")} where false)`;
  });
}

async function scan(db: Db, expected: string[]) {
  const [target] = await db`select
    system_identifier::text || ':' || d.oid::text as source,
    'app'::regnamespace::oid::text as id,
    obj_description('app_import'::regnamespace, 'pg_namespace') = 'Offline import staging'
    and not has_schema_privilege('authenticated', 'app_api', 'usage')
    and not has_schema_privilege('anon', 'app_api', 'usage')
    and not exists (select from pg_trigger t join pg_proc p on p.oid = t.tgfoid
      where t.tgrelid = 'auth.users'::regclass and p.pronamespace = 'app'::regnamespace)
    and not exists (select from pg_constraint where conrelid = 'app.accounts'::regclass
      and confrelid = 'auth.users'::regclass) as isolated
    from pg_control_system(), pg_database d where d.datname = current_database()`;
  expect(target.isolated, "Not an isolated staging schema.");
  for (const name of expected) {
    if (excluded.has(name)) continue;
    const [keys] = sources[name as keyof typeof sources] as [string[], string];
    const pk = keys.join(",");
    await db`select pg_temp.scan_source(${name}::regclass, string_to_array(${pk}, ',')),
      pg_temp.check_parents(${name}::regclass, string_to_array(${pk}, ','))`;
  }
  await db`insert into source_rows
    select 'auth.users', pg_temp.key(id), sha256(convert_to(jsonb_build_array(id, deleted_at)::text,'UTF8')) from auth.users`;
  const [excludedCounts] = expected.includes("api.sessions")
    ? await db`select (select count(*)::int from api.sessions) as sessions,
        (select count(*)::int from api.community_previews) as confirmations`
    : [{ sessions: 0, confirmations: 0 }];
  const counts = await db`select relation, count(*)::int as rows from source_rows group by relation order by relation`;
  const [media] = await db`select encode(sha256(convert_to(jsonb_build_array(
    (select jsonb_agg(jsonb_build_array(id, public) order by id) from storage.buckets),
    (select jsonb_agg(jsonb_build_array(id, bucket_id, name, version, metadata) order by id) from storage.objects)
  )::text, 'UTF8')), 'hex') as id`;
  const [snapshot] = await db`select encode(sha256(convert_to(coalesce(string_agg(
    encode(sha256(convert_to(jsonb_build_array(relation, row_key, encode(digest,'hex'))::text, 'UTF8')), 'hex'),
    '' order by relation, row_key), ''), 'UTF8')), 'hex') as id from source_rows`;
  return { source: target.source, target: target.id, snapshot: snapshot.id, storage: media.id, counts, excluded: excludedCounts };
}

async function issues(db: Db) {
  return await db`select relation, policy, count(*)::int as rows from issues group by relation, policy order by 1, 2`;
}

async function persistIssues(db: Db, run: string) {
  await db`insert into app_import.exceptions (run_id, source_relation, source_key, policy_code, affected)
    select ${run}::uuid, relation, row_key, policy, jsonb_build_object('dependents', affected,
      'resolution', case when policy like 'statement:%' then 'Inspect the failed conversion step before retrying.'
        else 'Correct the source or approve a mapping change, then prepare a fresh snapshot.' end)
    from issues on conflict do nothing`;
  await db`update app_import.runs set state = 'stopped', finished_at = now() where id = ${run}::uuid`;
}

async function guardTarget(db: Db) {
  const [current] = await db`select pg_temp.target_digest() as id`;
  const [last] = await db`select id, checkpoint, source_identity, mapping_version from app_import.runs
    where state = 'complete' order by finished_at desc, id desc limit 1`;
  if (last) {
    expect(last.checkpoint.result === current.id, "Target changed after import; refusing replacement.");
    // A copy assigns draft ownership, so it cannot be part of the pre-copy ticket.
    const [attachments] = await db`select exists (
      select from app.draft_assets x
      join app.guide_drafts d on d.id = x.draft_id
      join app.media_assets a on a.id = x.asset_id
      left join storage.objects o on o.bucket_id = a.bucket and o.name = a.object_key
      where a.bucket = 'drafts' and o.owner_id is distinct from d.owner_id::text
    ) as wrong_owner`;

    expect(!attachments.wrong_owner, "A private attachment changed ownership; refusing replay.");
  } else {
    const [empty] = await db`select not exists (select from app_import.identity_map) and
      not exists (select from app_import.runs where state = 'reversed') as ready`;
    expect(empty.ready, "Unrecognized staging data.");
    for (const row of await db`select relname from pg_class where relnamespace = 'app'::regnamespace and relkind = 'r'
        and relname not in ('disclaimers', 'notification_types')`) {
      const [check] = await db`select exists(select from app.${db(row.relname)}) as populated`;

      expect(!check.populated, "Target contains non-imported rows.");
    }
  }
  return { last, id: current.id as string };
}

async function run(db: Db) {
  expect(["stage", "plan", "prepare", "apply", "refresh", "open", "close", "discard", "try", "status"].includes(command),
    "Usage: bun run.ts stage | plan [media.json] | prepare|apply|refresh <ticket> [media.json]"
      + " | open <ticket> <media.json> <check.json> | close | discard | try | status");
  expect(digest(baseline) === pinned, "Baseline changed. Review the staging installation before continuing.");
  await db`set search_path = pg_catalog, pg_temp`;
  await db`set timezone = 'UTC'`;
  await db`set lock_timeout = '5s'`;
  await db`set statement_timeout = '10min'`;
  await db`select pg_advisory_lock(hashtextextended('bluelearn.offline-import', 0))`;
  if (command === "status") return status(db);
  if (command === "try") {
    const [{ staged }] = await db`select to_regnamespace('app') is not null as staged`;

    await db`begin`;
    await schema(db);

    if (!staged) await stage(db);
    await lockSignup(db);
    const result = await rehearse(db);
    await db`rollback`;
    return result;
  }
  if (command === "stage") {
    await db`begin`;
    await schema(db);
    await stage(db);
    await db`commit`;
    return { state: "staged" };
  }
  if (command === "close" || command === "discard") {
    await db`begin`;
    await lockSignup(db);
    const result = await (command === "close" ? close : discard)(db);
    await db`commit`;
    return result;
  }

  const plan = command === "plan";
  const mediaFile = plan ? ticket : manifest;
  const evidence = mediaFile ? readFileSync(mediaFile, "utf8") : "{}";
  const scripts = files.map(name => [name, read(name + ".sql")] as const);
  const ledger = read("ledger.sql");
  const preflight = read("preflight.sql");
  const version = digest(JSON.stringify([pinned, read("run.ts"), sources, scripts, ledger, preflight]));
  await exec(db, ledger);
  await db`insert into media_manifest values (${evidence}::text::jsonb)`;
  if (plan) await db`begin isolation level repeatable read read only`;
  else await db`begin`;
  const layout = await schema(db);

  if (command === "open") await lockSignup(db);
  if (!plan) {
    // No cutover or live writes: the final copy takes a short, exclusive staging window.
    await exec(db, `lock table ${layout.expected.join(", ")}, auth.users, storage.buckets, storage.objects in share mode`);
    await db`do $$
      declare t regclass;
      begin
        for t in select oid::regclass from pg_class where relnamespace = 'app'::regnamespace and relkind = 'r' order by oid
        loop execute format('lock table %s in access exclusive mode', t); end loop;
      end $$`;
  }
  const snapshot = await scan(db, layout.expected);
  const target = await guardTarget(db);
  const token = digest(JSON.stringify([snapshot.source, snapshot.target, layout.version, snapshot.snapshot, snapshot.storage, version, digest(evidence)]));
  const report = { ...snapshot, schema: layout.version, mapping: version, ticket: token };
  await exec(db, preflight);
  const problems = await issues(db);

  if (plan) {
    // Guides for each warning, and rows of deleted accounts that stay behind.
    const warnings = await db`select d.slug, count(distinct w.guide_id)::int as guides
      from public.disclaimers d left join (
        select guide_id, disclaimer_id from public.guide_disclaimers
        union all
        select r.guide_id, x.disclaimer_id from public.guide_revision_disclaimers x
        join public.guide_revisions r on r.id = x.guide_revision_id
      ) w on w.disclaimer_id = d.id group by d.slug order by d.slug`;
    const left_out = await db`select relation, count(*)::int as rows from abandoned group by relation order by relation`;
    // Only identifiers, so that a person can find the rows of a stopped copy.
    const examples = await db`select relation, row_key, policy from issues order by policy, relation, row_key::text limit 50`;
    await db`rollback`;
    return { ...report, state: "plan", scope: "inventory_and_preflight", problems, examples, warnings, left_out };
  }
  expect(token === ticket, "Source, target, mapping or media changed since the plan.");
  if (command === "open") {
    const text = readFileSync(reportFile ?? "", "utf8");
    const check = JSON.parse(text);
    const [unfinished] = await db`select from app_import.runs where state = 'running'`;

    expect(target.last?.checkpoint.ticket === token && !unfinished, "There is no complete copy for this ticket.");
    expect(check.verdict === "pass" && check.run === target.last.id && check.ticket === token,
      "The check report does not pass this copy.");

    const result = await open(db, target.last.id, digest(text));
    await db`commit`;
    return result;
  }
  if (target.last?.checkpoint.ticket === token && !problems.length) {
    await db`rollback`;
    return { state: "unchanged", run: target.last.id, ticket: token };
  }
  expect(!target.last || command === "refresh" || command === "prepare",
    "Use refresh with the new plan to replace a verified, unchanged staging copy.");
  const [pending] = await db`select id, checkpoint from app_import.runs
    where state = 'running' order by started_at desc limit 1 for update`;
  if (pending && (pending.checkpoint.ticket !== token || pending.checkpoint.before !== target.id)) {
    expect(command === "prepare", "The unfinished checkpoint does not match. Prepare the new plan explicitly.");
    await db`update app_import.runs set state = 'stopped', finished_at = now() where id = ${pending.id}::uuid`;
  }
  const resume = pending?.checkpoint.ticket === token && pending.checkpoint.before === target.id;
  const [run] = resume ? [pending] : await db`insert into app_import.runs
    (source_identity, source_schema_digest, snapshot_at, mapping_version, state, checkpoint)
    values (${snapshot.source}, ${layout.version}, clock_timestamp(), ${version}, 'running',
      ${db.json({ ticket: token, before: target.id, snapshot: snapshot.snapshot, target: snapshot.target, excluded: snapshot.excluded })}) returning id`;
  if (problems.length) {
    await persistIssues(db, run.id);
    await db`commit`;
    return { state: "stopped", run: run.id, problems };
  }
  if (command === "prepare") {
    await db`commit`;
    return { state: "prepared", run: run.id, ticket: token };
  }

  return copy(db, scripts, layout.next, run.id, Boolean(target.last), Boolean(resume));
}

async function copy(
  db: Db,
  scripts: readonly (readonly [string, string])[],
  next: boolean,
  runId: string,
  refresh: boolean,
  resume: boolean,
) {
  // Keep the checkpoint outside the savepoint. Failed copies leave no visible partial graph.
  await db`select set_config('app.import_run', ${runId}::text, true)`;
  await db`savepoint copy_rows`;
  let phase = "accounts";
  let refused: { relation: string; key: string; policy: string; affected: string }[] = [];
  try {
    if (refresh) {
      await db`insert into prior_credits select account_id, id from app.credits where account_id is not null`;
      await db`do $$
        declare tables text;
        begin
          select string_agg(oid::regclass::text, ', ' order by oid) into tables
          from pg_class where relnamespace = 'app'::regnamespace and relkind = 'r'
            and relname <> 'notification_types';
          execute 'truncate table ' || tables;
        end $$`;
      await db`delete from app_import.identity_map`;
    }
    for (const [name, script] of scripts) {
      phase = name;
      await exec(db, sourceSQL(script, next));
      if (name === "accounts") await db`select pg_temp.link('auth.users', pg_temp.key(id),
        'auth.users', pg_temp.key(id)) from auth.users`;
      if ((await issues(db)).length) break;
    }
    if (!(await issues(db)).length) {
      phase = "coverage";
      await db`select pg_temp.skip(relation, row_key, 'Left by a deleted account') from abandoned`;
      await db`select pg_temp.reject(s.relation, s.row_key, 'unmapped_row') from source_rows s
        where not exists(select from app_import.identity_map i where i.source_relation = s.relation and i.source_key = s.row_key)`;
      await db`set constraints all immediate`;
    }
    refused = await db`select relation, row_key::text as key, policy, affected::text from issues`;
  } catch (error) {
    const e = error as { errno?: string; code?: string; constraint?: string; column?: string; table?: string };
    const sqlstate = e.errno ?? e.code ?? "error";
    refused = [{ relation: phase, key: "{}", policy: `statement:${sqlstate}`, affected: JSON.stringify([phase, e.table, e.column, e.constraint].filter(Boolean)) }];
  }
  if (refused.length) {
    await db`rollback to savepoint copy_rows`;
    for (const x of refused) await db`insert into issues values
      (${x.relation}, ${x.key}::text::jsonb, ${x.policy}, ${x.affected}::text::jsonb) on conflict do nothing`;
    await persistIssues(db, runId);
    const problems = await issues(db);
    await db`commit`;
    return { state: "stopped", run: runId, problems };
  }
  await db`do $$
    declare t regclass; next_id bigint;
    begin
      foreach t in array array['app.saved_places'::regclass, 'app.reading_history'::regclass] loop
        execute format('select greatest(coalesce(max(id),0),0)+1 from %s', t) into next_id;
        execute format('alter sequence %s restart with %s', pg_get_serial_sequence(t::text,'id')::regclass, next_id);
      end loop;
    end $$`;
  const [done] = await db`update app_import.runs set state = 'complete', finished_at = clock_timestamp(),
    checkpoint = checkpoint || jsonb_build_object('result', pg_temp.target_digest(),
      'links', (select count(*) from app_import.identity_map))
    where id = ${runId}::uuid returning checkpoint`;
  await db`commit`;
  return { state: "complete", run: runId, resumed: resume, ...done.checkpoint };
}

async function main() {
  const pool = openDatabase(command ?? "");
  try {
    const db = await pool.reserve();
    try {
      const result: { state: string; problems?: unknown[] } = await run(db);
      console.log(JSON.stringify(result));
      if (result.problems?.length) process.exitCode = 2;
    } finally {
      db.release();
    }
  } finally {
    await pool.close();
  }
}

main().catch(error => {
  // PostgreSQL can include manuscript text in DETAIL. Never forward database messages.
  console.error(error instanceof Refusal ? error.message : "Import refused: " + (error.errno ?? error.code ?? "connection"));
  process.exitCode = 1;
});
