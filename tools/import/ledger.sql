create temporary table source_rows (
  relation text not null,
  row_key jsonb not null,
  digest bytea not null,
  primary key (relation, row_key)
);

create temporary table media_manifest (data jsonb not null);

create temporary table issues (
  relation text not null,
  row_key jsonb not null,
  policy text not null,
  affected jsonb not null,
  primary key (relation, row_key, policy)
);

create temporary table prior_credits (account_id uuid primary key, id uuid not null);

-- The first site keeps the drafts and the status of a deleted account. Nobody can
-- open them, and here they go with the account. The ledger records each row.
create temporary table abandoned (
  relation text not null,
  row_key jsonb not null,
  primary key (relation, row_key)
);

create function pg_temp.key(id uuid) returns jsonb
language sql immutable strict as $$ select jsonb_build_object('id', id) $$;

create function pg_temp.credit(actor uuid) returns uuid
language sql stable strict as $$ select id from app.credits where account_id = actor $$;

create function pg_temp.new_id(namespace text, source_key jsonb) returns uuid
language sql immutable strict as $$
  select left(encode(sha256(convert_to(jsonb_build_array(namespace, source_key)::text, 'UTF8')), 'hex'), 32)::uuid
$$;

create function pg_temp.derived(namespace text, source_id uuid) returns uuid
language sql immutable strict as $$ select pg_temp.new_id(namespace, pg_temp.key(source_id)) $$;

create function pg_temp.reject(src text, k jsonb, policy text, affected jsonb default '[]')
returns void language sql as $$
  insert into issues select src, k, policy, affected
  where not exists (select from abandoned a where a.relation = src and a.row_key = k)
  on conflict do nothing
$$;

create function pg_temp.link(src text, k jsonb, dst text, target jsonb, extra jsonb default null)
returns void language plpgsql as $$
begin
  insert into app_import.identity_map (
    run_id, source_relation, source_key, target_relation, target_key, residue, source_digest
  )
  select current_setting('app.import_run')::uuid, src, k, dst, target, extra, digest
  from source_rows where relation = src and row_key = k;
  if not found then
    perform pg_temp.reject(src, k, 'unknown_source_key');
  end if;
end;
$$;

create function pg_temp.skip(src text, k jsonb, reason text) returns void
language sql as $$
  select pg_temp.link(src, k, 'excluded', k, jsonb_build_object('reason', reason))
$$;

-- Only these tables are durable inputs. Never read passwords or session values.
create function pg_temp.scan_source(src regclass, keys text[]) returns void
language plpgsql as $$
declare
  row_key text;
  body text := 'to_jsonb(s)';
begin
  select string_agg(format('%L, s.%I', k, k), ', ') into row_key from unnest(keys) k;
  if src = 'public.guide_revisions'::regclass then
    body := 'case when s.is_purged then to_jsonb(s) - ''body'' else to_jsonb(s) end';
  end if;
  execute format('insert into source_rows select $1, jsonb_build_object(%s),
    sha256(convert_to((%s)::text, ''UTF8'')) from %s s', row_key, body, src)
  using src::text;
end;
$$;

-- Hold source writes through the final copy. Missing FK parents are reported by child key.
create function pg_temp.check_parents(src regclass, keys text[]) returns void
language plpgsql as $$
declare
  fk record;
  row_key text;
begin
  select string_agg(format('%L, s.%I', k, k), ', ') into row_key from unnest(keys) k;
  for fk in
    select c.conname, c.confrelid::regclass as parent,
      string_agg(format('s.%I is not null', a.attname), ' and ') as present,
      string_agg(format('s.%I = p.%I', a.attname, b.attname), ' and ') as matches
    from pg_constraint c
    cross join lateral unnest(c.conkey, c.confkey) u(child_col, parent_col)
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = u.child_col
    join pg_attribute b on b.attrelid = c.confrelid and b.attnum = u.parent_col
    where c.contype = 'f' and c.conrelid = src
    group by c.conname, c.confrelid
  loop
    execute format('select pg_temp.reject($1, jsonb_build_object(%s), $2, jsonb_build_array($3))
      from %s s where %s and not exists (select from %s p where %s)',
      row_key, src, fk.present, fk.parent, fk.matches)
    using src::text, 'missing_parent:' || fk.conname, fk.parent::text;
  end loop;
end;
$$;

create function pg_temp.target_digest() returns text
language plpgsql as $$
declare
  relation regclass;
  fingerprint text;
  result text := '';
begin
  for relation in
    select oid::regclass from pg_class where relnamespace = 'app'::regnamespace and relkind = 'r' order by relname
  loop
    execute format('select encode(sha256(convert_to(coalesce(string_agg(d, '''' order by d), ''''), ''UTF8'')), ''hex'')
      from (select encode(sha256(convert_to(to_jsonb(t)::text, ''UTF8'')), ''hex'') d from %s t) q', relation)
    into fingerprint;
    result := result || relation::text || fingerprint;
  end loop;
  return encode(sha256(convert_to(result, 'UTF8')), 'hex');
end;
$$;
