create schema app;

create schema app_api;

create schema app_import;

revoke all on schema app, app_api, app_import from public, anon, authenticated, service_role;

grant usage on schema app_api to anon, authenticated;

create type app.app_role as enum (
  'verifier',
  'moderator',
  'curator',
  'admin',
  'official',
  'lead-verifier'
);

create type app.case_status as enum (
  'pending',
  'in_review',
  'approved',
  'rejected'
);

create type app.case_type as enum (
  'guide_publish',
  'guide_edit',
  'official_publish',
  'official_edit',
  'default_choice',
  'map_change',
  'path_change'
);

create type app.decision_reason as enum (
  'hierarchy_issue',
  'factual_error',
  'duplicate_content',
  'scope_violation',
  'clarity_issue',
  'missing_required_information'
);

create type app.downvote_reason as enum (
  'unclear',
  'factually_wrong',
  'missing_step',
  'outdated',
  'broken_link',
  'prereq_gap',
  'wrong_level',
  'scope_creep'
);

create type app.edge_type as enum (
  'prerequisite',
  'related'
);

create type app.knowledge_type as enum (
  'theoretical',
  'practical'
);

create type app.publication_state as enum (
  'draft',
  'published',
  'withdrawn'
);

create type app.notice_category as enum (
  'guide_statuses',
  'variant_statuses',
  'community_engagement',
  'review_workflows'
);

create type app.notice_channel as enum (
  'in_app'
);

create type app.path_revision_state as enum (
  'draft',
  'published',
  'proposed',
  'rejected'
);

create type app.anchor_kind as enum (
  'passage',
  'block'
);

create type app.review_outcome as enum (
  'approved',
  'rejected'
);

create type app.suggestion_status as enum (
  'pending',
  'accepted',
  'rejected'
);

create type app.seat_status as enum (
  'assigned',
  'recused',
  'replaced',
  'completed'
);

create type app.subject_state as enum (
  'draft',
  'published'
);

create type app.account_status as enum (
  'active',
  'inactive',
  'suspended'
);

create type app.vote_direction as enum (
  'up',
  'down'
);

create table app.accounts (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null check (btrim(username) <> ''),
  display_name text,
  bio text,
  status app.account_status not null default 'active',
  status_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index accounts_username on app.accounts (lower(username));

create index accounts_status_username on app.accounts (status, username);

create table app.account_private (
  account_id uuid primary key references app.accounts (id) on delete cascade,
  date_of_birth date check (date_of_birth <= (now() at time zone 'UTC')::date),
  updated_at timestamptz not null default now()
);

create table app.account_roles (
  account_id uuid not null references app.accounts (id) on delete cascade,
  role app.app_role not null,
  granted_at timestamptz not null default now(),
  primary key (account_id, role)
);

create index account_roles_members on app.account_roles (role, account_id);

create table app.credits (
  id uuid primary key default gen_random_uuid(),
  account_id uuid unique references app.accounts (id),
  byline text,
  withheld_at timestamptz,
  ended_at timestamptz,
  check (id <> account_id),
  check (
    (account_id is not null and byline is null and ended_at is null)
    or (account_id is null and ended_at is not null and (byline is not null or withheld_at is not null))
  )
);

-- User metadata supplies a requested name, never a role or account status.
create function app.create_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested text := coalesce(new.raw_user_meta_data ->> 'username', 'user-' || left(new.id::text, 8));
begin
  if requested !~ '^[A-Za-z0-9_-]{3,30}$' then
    raise check_violation using message = 'Use 3 to 30 letters, numbers, underscores or hyphens.';
  end if;

  insert into app.accounts (id, username) values (new.id, requested);
  insert into app.credits (account_id) values (new.id);
  return new;
end;
$$;

revoke all on function app.create_account() from public, anon, authenticated, service_role;

create trigger create_account
after insert on auth.users
for each row execute function app.create_account();

-- Someone can sign up with an address that is not theirs. Only the emailed link
-- proves who holds the mailbox, so a password chosen before that is dropped and
-- the holder sets a new one. An account that an administrator creates confirmed
-- never got a link, and keeps its password.
create function app.drop_unproven_password()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.encrypted_password := null;
  return new;
end;
$$;

revoke all on function app.drop_unproven_password() from public, anon, authenticated, service_role;

create trigger drop_unproven_password
before update on auth.users
for each row
when (
  old.email_confirmed_at is null and new.email_confirmed_at is not null
  and old.confirmation_sent_at is not null
)
execute function app.drop_unproven_password();

-- Whoever could read the old mailbox may still be signed in. Auth keeps those
-- sessions, whichever link or route confirmed the new address. The session that
-- Auth opens for the confirmation comes later and stays.
create function app.end_sessions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from auth.sessions where user_id = new.id;
  return null;
end;
$$;

revoke all on function app.end_sessions() from public, anon, authenticated, service_role;

create trigger end_sessions
after update on auth.users
for each row
when (old.email is distinct from new.email)
execute function app.end_sessions();

create function app.keep_credit_owner()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.account_id is not null and new.account_id is distinct from old.account_id then
    raise check_violation using message = 'An author credit cannot change owners.';
  end if;
  return new;
end;
$$;

revoke all on function app.keep_credit_owner() from public, anon, authenticated, service_role;

create trigger keep_credit_owner
before update of account_id on app.credits
for each row execute function app.keep_credit_owner();

-- Detach public work before deleting the private account, including on Auth deletion.
create function app.detach_credit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from app.graph_proposals g
  using app.path_revisions r, app.credits c
  where c.account_id = old.id and r.credit_id = c.id and r.status = 'draft'
    and g.path_revision_id = r.id and g.state in ('open', 'withdrawn');

  delete from app.path_revisions r using app.credits c
  where c.account_id = old.id and r.credit_id = c.id and r.status = 'draft';

  delete from app.paths p using app.credits c
  where c.account_id = old.id and p.creator_credit_id = c.id and p.state = 'draft'
    and not exists (select from app.path_revisions r where r.path_id = p.id)
    and not exists (select from app.requests q where q.path_id = p.id);

  delete from app_import.identity_map
  where source_relation = 'public.profiles' and source_key = jsonb_build_object('id', old.id)
    and target_relation = 'app.credits';

  update app_import.identity_map set residue = jsonb_build_object('deleted', true)
  where source_relation = 'public.profiles' and source_key = jsonb_build_object('id', old.id)
    and target_relation = 'app.accounts';

  update app.credits
  set byline = case when withheld_at is null then old.username end,
      ended_at = now(), account_id = null
  where account_id = old.id;
  return old;
end;
$$;

revoke all on function app.detach_credit() from public, anon, authenticated, service_role;

create trigger detach_credit
before delete on app.accounts
for each row execute function app.detach_credit();

-- An access token stays valid until it expires, even after its session ends. A
-- caller without an account has no session to end.
create function app.has_open_session()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.jwt() ->> 'session_id' is null or exists (
    select from auth.sessions s
    where s.id = (auth.jwt() ->> 'session_id')::uuid and s.user_id = auth.uid()
      and (s.not_after is null or s.not_after > now())
  );
$$;

revoke all on function app.has_open_session() from public, anon, authenticated, service_role;

-- Names the reader of this request, or nobody. Every function asks here and never
-- auth.uid(), so sign-out, a password change and account deletion take effect at
-- once. The session is looked up once in each transaction.
create function app.reader_id()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  session text := auth.jwt() ->> 'session_id';
begin
  if session is distinct from nullif(current_setting('app.open_session', true), '') then
    if not app.has_open_session() then
      raise sqlstate 'PT401' using message = 'Sign in again.';
    end if;

    perform set_config('app.open_session', session, true);
  end if;

  return auth.uid();
end;
$$;

revoke all on function app.reader_id() from public, anon, authenticated, service_role;

-- Serialize owner writes before counting drafts or checking consent and versions.
-- The lock lets other people add rows that name this account. With a full update lock,
-- two people who send each other a notice at the same time would block each other.
create function app.require_active()
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor uuid;
begin
  select id into actor from app.accounts
  where id = (select app.reader_id()) and status = 'active'
  for no key update;
  if not found then
    raise insufficient_privilege using message = 'An active account is required.';
  end if;
  return actor;
end;
$$;

revoke all on function app.require_active() from public, anon, authenticated, service_role;

create function app_api.profile(p_username text)
returns table (id uuid, username text, display_name text, bio text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.username, a.display_name, a.bio, a.created_at
  from app.accounts a
  where lower(a.username) = lower(p_username) and a.status <> 'suspended';
$$;

revoke all on function app_api.profile(text) from public, anon, authenticated, service_role;

grant execute on function app_api.profile(text) to anon, authenticated;

-- Usernames are public. Sign-up needs a clear answer for a name in use,
-- including one that belongs to a suspended account.
create function app_api.username_taken(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- An account without a confirmed address does not hold its name yet. Its owner
  -- can still choose it, and this answer does not show that someone signed up.
  select exists (
    select from app.accounts a join auth.users u on u.id = a.id
    where lower(a.username) = lower(p_username) and u.email_confirmed_at is not null
  );
$$;

revoke all on function app_api.username_taken(text) from public, anon, authenticated, service_role;

grant execute on function app_api.username_taken(text) to anon, authenticated;

-- The person who opens the emailed link picks the username. A name chosen at
-- sign-up would show whether an address has an account, because only a new
-- address would take it.
create function app_api.choose_username(p_username text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
begin
  if (p_username ~ '^[A-Za-z0-9_-]{3,30}$') is not true then
    raise check_violation using message = 'Use 3 to 30 letters, numbers, underscores or hyphens.';
  end if;

  update app.accounts set username = p_username, updated_at = now() where id = actor;
end;
$$;

revoke all on function app_api.choose_username(text) from public, anon, authenticated, service_role;

grant execute on function app_api.choose_username(text) to authenticated;

-- Only a session opened moments ago may delete the account, so the owner has
-- just entered the password.
create function app.require_fresh_session()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (
    select from auth.sessions s
    where s.id = (auth.jwt() ->> 'session_id')::uuid and s.user_id = (select app.reader_id())
      and s.created_at > now() - interval '5 minutes'
  ) then
    raise insufficient_privilege using message = 'Enter your password again.';
  end if;
end;
$$;

revoke all on function app.require_fresh_session() from public, anon, authenticated, service_role;

-- Names the stored files of the caller that no record uses. The policy for
-- deleting images allows exactly these.
create function app.unused_images()
returns text[]
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  return array(
    select o.bucket_id || '/' || o.name from storage.objects o
    where o.bucket_id in ('drafts', 'media') and o.owner_id = (select app.reader_id())::text
      and not app.is_image_used(o.bucket_id, o.name)
  );
end;
$$;

revoke all on function app.unused_images() from public, anon, authenticated, service_role;

-- Forgets the images of this account that no draft, published edition or open
-- review uses, and returns their files. Images of the first site are public
-- files, and a text can name one by its address only.
create function app.release_images(p_account_id uuid, p_images uuid[], p_before timestamptz)
returns text[]
language plpgsql
security invoker
set search_path = ''
as $$
declare
  unused uuid[] := array(
    select m.id
    from app.media_assets m
    join app.credits c on c.id = m.uploader_credit_id
    where c.account_id = p_account_id and (m.id = any (p_images) or m.created_at < p_before)
      and not exists (select from app.draft_assets a where a.asset_id = m.id)
      and not exists (
        select from app.guide_drafts d where m.bucket = 'media' and strpos(d.body, m.object_key) > 0
      )
      and not exists (
        select from app.guide_editions e
        left join app.edition_contents t on t.edition_id = e.id and m.bucket = 'media'
        where (
            exists (select from app.edition_assets a where a.edition_id = e.id and a.asset_id = m.id)
            or strpos(t.body, m.object_key) > 0
          )
          and (
            (e.published_at is not null and e.access <> 'purged')
            or exists (
              select from app.review_cases r
              where r.edition_id = e.id and r.status in ('pending', 'in_review')
            )
          )
      )
  );
  files text[];
begin
  delete from app.edition_assets a where a.asset_id = any (unused);

  with removed as (
    delete from app.media_assets m where m.id = any (unused)
    returning m.bucket || '/' || m.object_key as file
  )
  select coalesce(array_agg(r.file), '{}') into files from removed r;

  return files;
end;
$$;

revoke all on function app.release_images(uuid, uuid[], timestamptz) from public, anon, authenticated, service_role;

-- SQL cannot remove stored files, and nobody can after the account is gone. So
-- the drafts go first, and the caller removes the files that this returns. Every
-- other session ends, or another tab would keep adding files.
create function app_api.prepare_deletion()
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_fresh_session();
  perform 1 from app.accounts a where a.id = (select app.reader_id()) for update;

  delete from auth.sessions s
    where s.user_id = (select app.reader_id()) and s.id <> (auth.jwt() ->> 'session_id')::uuid;
  delete from app.guide_drafts d where d.owner_id = (select app.reader_id());
  perform app.release_images((select app.reader_id()), '{}', 'infinity');

  return app.unused_images();
end;
$$;

revoke all on function app_api.prepare_deletion() from public, anon, authenticated, service_role;

grant execute on function app_api.prepare_deletion() to authenticated;

-- The delete cascades to the private records, and detach_credit keeps the byline
-- of published work. Two people who voted for each other would lock each other's
-- records, so deletions run one after the other.
create function app_api.delete_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_fresh_session();
  perform pg_advisory_xact_lock(hashtextextended('bluelearn.delete-account', 0));
  perform 1 from app.accounts a where a.id = (select app.reader_id()) for update;

  -- A draft saved since the first step would hide its private images from this check.
  delete from app.guide_drafts d where d.owner_id = (select app.reader_id());
  perform app.release_images((select app.reader_id()), '{}', 'infinity');

  if cardinality(app.unused_images()) > 0 then
    raise sqlstate 'PT409' using message = 'Private images are still stored. Try again.';
  end if;

  delete from auth.users where id = (select app.reader_id());
end;
$$;

revoke all on function app_api.delete_account() from public, anon, authenticated, service_role;

grant execute on function app_api.delete_account() to authenticated;

create function app_api.my_account()
returns table (
  id uuid, username text, display_name text, status text, roles text[],
  date_of_birth date, updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.username, a.display_name, a.status::text,
    array(select r.role::text from app.account_roles r where r.account_id = a.id order by r.role::text),
    p.date_of_birth, p.updated_at
  from app.accounts a
  left join app.account_private p on p.account_id = a.id
  where a.id = (select app.reader_id());
$$;

revoke all on function app_api.my_account() from public, anon, authenticated, service_role;

grant execute on function app_api.my_account() to authenticated;

create function app_api.save_birth_date(p_date date, p_expected timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  previous timestamptz;
  saved timestamptz;
begin
  select updated_at into previous from app.account_private where account_id = actor;
  if previous is distinct from p_expected then
    raise sqlstate 'PT412' using message = 'Your account changed. Reload before saving.';
  end if;
  insert into app.account_private (account_id, date_of_birth, updated_at)
  values (actor, p_date, greatest(clock_timestamp(), previous + interval '1 microsecond'))
  on conflict (account_id) do update
    set date_of_birth = excluded.date_of_birth, updated_at = excluded.updated_at
  returning updated_at into saved;
  return saved;
end;
$$;

revoke all on function app_api.save_birth_date(date, timestamptz) from public, anon, authenticated, service_role;

grant execute on function app_api.save_birth_date(date, timestamptz) to authenticated;

-- An absent field keeps its value, and null clears it. The unique index
-- decides about a name that another person takes at the same moment.
create function app_api.save_profile(p_expected timestamptz, p_changes jsonb)
returns table (username text, display_name text, bio text, created_at timestamptz, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
begin
  if jsonb_typeof(p_changes) is distinct from 'object' or p_changes = '{}' then
    raise check_violation using message = 'Send at least one change.';
  end if;

  if exists (
    select from jsonb_each(p_changes) as field(name, value)
    where not coalesce(case field.name
      when 'username' then jsonb_typeof(field.value) = 'string'
        and (field.value #>> '{}') ~ '^[A-Za-z0-9_-]{3,30}$'
      when 'display_name' then field.value = 'null' or app.is_text(field.value, 50)
      when 'bio' then field.value = 'null' or app.is_text(field.value, 500)
    end, false)
  ) then
    raise check_violation using message = 'This profile is not valid.';
  end if;

  return query
    update app.accounts as a
    set username = coalesce(p_changes ->> 'username', a.username),
        display_name = case when p_changes ? 'display_name'
          then nullif(p_changes ->> 'display_name', '') else a.display_name end,
        bio = case when p_changes ? 'bio' then nullif(p_changes ->> 'bio', '') else a.bio end,
        updated_at = greatest(clock_timestamp(), a.updated_at + interval '1 microsecond')
    where a.id = actor and a.updated_at = p_expected
    returning a.username, a.display_name, a.bio, a.created_at, a.updated_at;
  if not found then
    raise sqlstate 'PT412' using message = 'Your profile changed. Reload before saving.';
  end if;
exception when unique_violation then
  raise sqlstate 'PT409' using message = 'That username is taken.';
end;
$$;

revoke all on function app_api.save_profile(timestamptz, jsonb) from public, anon, authenticated, service_role;

grant execute on function app_api.save_profile(timestamptz, jsonb) to authenticated;

create function app_api.member_status(p_account_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select from app.account_roles r join app.accounts a on a.id = r.account_id
    where a.id = (select app.reader_id()) and a.status = 'active' and r.role = 'admin'
  ) then
    raise insufficient_privilege using message = 'Only admins can check member status.';
  end if;
  return (select status::text from app.accounts where id = p_account_id);
end;
$$;

revoke all on function app_api.member_status(uuid) from public, anon, authenticated, service_role;

grant execute on function app_api.member_status(uuid) to authenticated;

create function app.credit_label(p_credit_id uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select case when c.withheld_at is null then coalesce(a.username, c.byline, 'Former author') end
  from (values (p_credit_id)) as work(credit_id)
  left join app.credits c on c.id = work.credit_id
  left join app.accounts a on a.id = c.account_id;
$$;

revoke all on function app.credit_label(uuid) from public, anon, authenticated, service_role;

-- A null name was withheld or lost. Only a name with an account has a profile to link.
-- It sets no search path, because PostgreSQL then folds it into the calling query.
create function app.credit_names()
returns table (credit_id uuid, account_id uuid, name text)
language sql
stable
security invoker
as $$
  select c.id, a.id, case when c.withheld_at is null then coalesce(a.username, c.byline) end
  from app.credits c
  left join app.accounts a on a.id = c.account_id;
$$;

revoke all on function app.credit_names() from public, anon, authenticated, service_role;

create function app.can_read_mature(p_confirmed boolean)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select p_confirmed is true and exists (
    select from app.account_private p join app.accounts a on a.id = p.account_id
    where a.id = (select app.reader_id()) and a.status = 'active'
      and p.date_of_birth <= ((now() at time zone 'UTC')::date - interval '18 years')::date
  );
$$;

revoke all on function app.can_read_mature(boolean) from public, anon, authenticated, service_role;

create type app.edition_origin as enum (
  'legacy_approved',
  'legacy_submission',
  'community',
  'accepted_edits'
);

create type app.edition_access as enum (
  'available',
  'withdrawn',
  'purged'
);

create type app.content_format as enum (
  'markdown',
  'html'
);

create type app.pointer_kind as enum (
  'community',
  'approved',
  'canonical'
);

create type app.pointer_cause as enum (
  'import',
  'publish',
  'restore',
  'panel',
  'reviewer_choice',
  'withdrawal',
  'lift'
);

create type app.moderation_target as enum (
  'family',
  'variation',
  'edition',
  'path',
  'edge'
);

create type app.moderation_action as enum (
  'withdraw',
  'lift',
  'purge',
  'suspend'
);

create table app.guide_families (
  id uuid primary key default gen_random_uuid(),
  slug text unique check (slug = lower(slug)),
  knowledge_type app.knowledge_type,
  is_official boolean not null default false,
  state app.publication_state not null default 'draft',
  canonical_variation_id uuid,
  forked_from_family_id uuid references app.guide_families (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index guide_families_state on app.guide_families (state, created_at desc, id);

-- One teacher can hold several explanations of one topic, so the family and
-- the credit together are not unique.
create table app.guide_variations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references app.guide_families (id),
  slug text check (slug = lower(slug)),
  credit_id uuid references app.credits (id),
  state app.publication_state not null default 'draft',
  community_edition_id uuid,
  approved_edition_id uuid,
  derived_from_variation_id uuid references app.guide_variations (id),
  last_number integer not null default 0 check (last_number >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, family_id),
  unique (family_id, slug)
);

create index guide_variations_credit on app.guide_variations (credit_id);

create index guide_variations_family_state on app.guide_variations (family_id, state);

alter table app.guide_families
  add constraint guide_families_canonical_variation_fkey
  foreign key (canonical_variation_id, id)
  references app.guide_variations (id, family_id);

-- The source draft has no foreign key. The writer can delete that draft, and
-- the edition must still record which draft and version it came from.
create table app.guide_editions (
  id uuid primary key default gen_random_uuid(),
  variation_id uuid not null references app.guide_variations (id),
  number integer check (number > 0),
  credit_id uuid references app.credits (id),
  title text,
  summary text,
  change_summary text,
  word_count integer check (word_count >= 0),
  origin app.edition_origin not null,
  parent_edition_id uuid references app.guide_editions (id),
  restored_from_edition_id uuid references app.guide_editions (id),
  source_draft_id uuid,
  source_draft_version bigint check (source_draft_version > 0),
  access app.edition_access not null default 'available',
  created_at timestamptz not null default now(),
  published_at timestamptz,
  approved_at timestamptz,
  unique (id, variation_id),
  unique (variation_id, number),
  unique (source_draft_id, source_draft_version),
  check ((number is null) = (published_at is null)),
  check (approved_at is null or published_at is not null),
  check (origin = 'legacy_submission' or published_at is not null),
  check (origin <> 'legacy_approved' or approved_at is not null),
  check (source_draft_version is null or source_draft_id is not null)
);

create index guide_editions_parent on app.guide_editions (parent_edition_id);

create index guide_editions_credit on app.guide_editions (credit_id, published_at desc);

create index guide_editions_latest on app.guide_editions (published_at desc, id);

alter table app.guide_variations
  add constraint guide_variations_community_edition_fkey
  foreign key (community_edition_id, id)
  references app.guide_editions (id, variation_id),
  add constraint guide_variations_approved_edition_fkey
  foreign key (approved_edition_id, id)
  references app.guide_editions (id, variation_id);

create table app.edition_contents (
  edition_id uuid primary key references app.guide_editions (id),
  format app.content_format not null,
  body text not null
);

create table app.guide_drafts (
  id uuid primary key,
  owner_id uuid not null references app.accounts (id) on delete cascade,
  variation_id uuid not null references app.guide_variations (id),
  base_edition_id uuid,
  restored_from_edition_id uuid references app.guide_editions (id),
  source_variation_id uuid references app.guide_variations (id) on delete set null,
  source_label jsonb check (jsonb_typeof(source_label) = 'object'),
  answers_request_id uuid,
  title text,
  summary text,
  body text,
  change_summary text,
  placement jsonb check (jsonb_typeof(placement) = 'object'),
  assist jsonb check (jsonb_typeof(assist) = 'object'),
  version bigint not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (base_edition_id, variation_id)
    references app.guide_editions (id, variation_id)
);

create index guide_drafts_owner on app.guide_drafts (owner_id, updated_at desc, id);

create index guide_drafts_variation on app.guide_drafts (variation_id);

create table app.publication_confirmations (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references app.guide_drafts (id) on delete cascade,
  draft_version bigint not null check (draft_version > 0),
  base_edition_id uuid references app.guide_editions (id),
  result_digest bytea not null,
  expires_at timestamptz not null default now() + interval '30 minutes'
);

create index publication_confirmations_draft on app.publication_confirmations (draft_id);

create index publication_confirmations_expiry on app.publication_confirmations (expires_at);

-- A canonical event moves between variations of the family. The other two
-- pointers move between editions of the named variation. Approval and the
-- default can only be cleared by a withdrawal, never moved by one.
create table app.pointer_events (
  id uuid primary key default gen_random_uuid(),
  pointer app.pointer_kind not null,
  family_id uuid not null references app.guide_families (id),
  variation_id uuid,
  from_id uuid,
  to_id uuid,
  cause app.pointer_cause not null,
  case_id uuid,
  actor_credit_id uuid references app.credits (id),
  occurred_at timestamptz not null default now(),
  foreign key (variation_id, family_id)
    references app.guide_variations (id, family_id),
  check (pointer = 'canonical' or variation_id is not null),
  check (from_id is distinct from to_id),
  check (cause <> 'reviewer_choice' or case_id is not null),
  check (cause <> 'withdrawal' or pointer = 'community' or to_id is null),
  check (
    case pointer
      when 'community' then cause <> 'reviewer_choice'
      when 'approved' then cause in ('import', 'panel', 'withdrawal')
      when 'canonical' then cause in ('import', 'reviewer_choice', 'withdrawal')
    end
  )
);

create index pointer_events_variation on app.pointer_events (variation_id, pointer, occurred_at desc);

create index pointer_events_family on app.pointer_events (family_id, pointer, occurred_at desc, id);

-- The source records neither the actor nor the time of old moderation, so an
-- imported event has neither. Every other event has both.
create table app.moderation_events (
  id uuid primary key default gen_random_uuid(),
  target_kind app.moderation_target not null,
  target_id uuid not null,
  action app.moderation_action not null,
  reason text,
  actor_credit_id uuid references app.credits (id),
  occurred_at timestamptz,
  check ((actor_credit_id is null) = (occurred_at is null)),
  check (action <> 'purge' or target_kind = 'edition'),
  check (
    action <> 'suspend'
    or (target_kind = 'edge' and occurred_at is not null and reason is not null and reason ~ '[^[:space:]]')
  )
);

create index moderation_events_target
  on app.moderation_events (target_kind, target_id, occurred_at desc nulls last);

create table app.edition_verifications (
  edition_id uuid primary key references app.guide_editions (id),
  verifier_credit_id uuid references app.credits (id),
  verified_at timestamptz not null default now()
);

create index edition_verifications_verifier on app.edition_verifications (verifier_credit_id);

create table app.subjects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text unique check (slug = lower(slug)),
  summary text,
  status app.subject_state not null default 'draft',
  creator_credit_id uuid references app.credits (id),
  created_at timestamptz not null default now()
);

create index subjects_status_name on app.subjects (status, name, id);

create table app.edition_subjects (
  edition_id uuid not null references app.guide_editions (id),
  position integer not null check (position >= 0),
  subject_id uuid references app.subjects (id),
  label text,
  primary key (edition_id, position),
  unique (edition_id, subject_id),
  check (num_nonnulls(subject_id, label) = 1)
);

create index edition_subjects_subject on app.edition_subjects (subject_id, edition_id);

-- The position range and the primary key together allow at most 64 subjects.
create table app.draft_subjects (
  draft_id uuid not null references app.guide_drafts (id) on delete cascade,
  position integer not null check (position between 0 and 63),
  subject_id uuid references app.subjects (id),
  label text,
  slug_hint text,
  primary key (draft_id, position),
  unique (draft_id, subject_id),
  check (num_nonnulls(subject_id, label) > 0)
);

create table app.disclaimers (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  label text not null,
  description text
);

insert into app.disclaimers (id, slug, label, description) values
  ('951771d1-e2aa-41e1-b8b7-9f873be49e01', 'medical', 'Medical', 'Content discusses medical topics'),
  ('951771d1-e2aa-41e1-b8b7-9f873be49e02', 'financial', 'Financial', 'Content discusses financial topics'),
  ('951771d1-e2aa-41e1-b8b7-9f873be49e03', 'legal', 'Legal', 'Content discusses legal topics'),
  ('951771d1-e2aa-41e1-b8b7-9f873be49e04', 'mature', 'Mature', 'Content is age-restricted 18+'),
  ('951771d1-e2aa-41e1-b8b7-9f873be49e05', 'profanity', 'Profanity', 'Content contains profanity');

create table app.variation_disclaimers (
  variation_id uuid not null references app.guide_variations (id) on delete cascade,
  disclaimer_id uuid not null references app.disclaimers (id),
  primary key (variation_id, disclaimer_id)
);

create table app.edition_disclaimers (
  edition_id uuid not null references app.guide_editions (id),
  disclaimer_id uuid not null references app.disclaimers (id),
  primary key (edition_id, disclaimer_id)
);

create table app.draft_disclaimers (
  draft_id uuid not null references app.guide_drafts (id) on delete cascade,
  disclaimer_id uuid not null references app.disclaimers (id),
  primary key (draft_id, disclaimer_id)
);

create table app.media_assets (
  id uuid primary key default gen_random_uuid(),
  bucket text not null,
  object_key text not null,
  uploader_credit_id uuid references app.credits (id),
  mime_type text,
  byte_size bigint check (byte_size >= 0),
  sha256 bytea check (octet_length(sha256) = 32),
  created_at timestamptz not null default now(),
  unique (bucket, object_key)
);

create table app.edition_assets (
  edition_id uuid not null references app.guide_editions (id),
  asset_id uuid not null references app.media_assets (id),
  placeholder text,
  primary key (edition_id, asset_id),
  unique (edition_id, placeholder)
);

create index edition_assets_asset on app.edition_assets (asset_id);

create table app.draft_assets (
  draft_id uuid not null references app.guide_drafts (id) on delete cascade,
  asset_id uuid not null references app.media_assets (id),
  placeholder text,
  primary key (draft_id, asset_id),
  unique (draft_id, placeholder)
);

create index draft_assets_asset on app.draft_assets (asset_id);

-- Either set of warnings can restrict an edition. This function and the next one
-- set no search path, because PostgreSQL then folds them into the calling query.
create function app.edition_warnings(p_variation_id uuid, p_edition_id uuid)
returns table (warnings text[])
language sql
stable
security invoker
as $$
  select array(
    select d.slug from app.disclaimers d
    where exists (
      select from app.variation_disclaimers vd
      where vd.variation_id = p_variation_id and vd.disclaimer_id = d.id
    ) or exists (
      select from app.edition_disclaimers ed
      where ed.edition_id = p_edition_id and ed.disclaimer_id = d.id
    )
    order by d.slug
  );
$$;

revoke all on function app.edition_warnings(uuid, uuid) from public, anon, authenticated, service_role;

-- Every edition that a link can open, and which links open it. No other view
-- or function repeats these rules. The summaries here can be mature.
create view app.open_editions as
select
  e.id, e.variation_id, v.family_id, f.slug as family_slug, v.slug as variation_slug, f.is_official,
  v.credit_id, e.title, e.summary, e.change_summary, e.word_count, e.created_at, e.published_at, e.approved_at,
  v.approved_edition_id, v.community_edition_id,
  v.approved_edition_id is not null as has_approval,
  f.canonical_variation_id = v.id as is_canonical,
  (f.canonical_variation_id = v.id and v.approved_edition_id = e.id) as is_default,
  -- The default explanation shows its approved edition. Every other link to a
  -- teacher follows the latest edition of that teacher.
  e.id = case when f.canonical_variation_id = v.id
    then v.approved_edition_id else v.community_edition_id end as is_shown,
  v.community_edition_id = e.id as is_latest
from app.guide_editions e
join app.guide_variations v on v.id = e.variation_id and v.state = 'published'
join app.guide_families f on f.id = v.family_id and f.state = 'published'
where e.published_at is not null and e.access = 'available';

-- A topic link opens the approved edition of the default explanation. A teacher link
-- opens that teacher's latest edition. They are often the same row.
create function app.shown_editions()
returns table (
  family_id uuid,
  slug text,
  is_official boolean,
  variation_id uuid,
  variant text,
  is_canonical boolean,
  is_approved boolean,
  edition_id uuid,
  opens_topic boolean,
  opens_variation boolean,
  credit_id uuid,
  title text,
  word_count integer,
  published_at timestamptz,
  warnings text[]
)
language sql
stable
security invoker
as $$
  select e.family_id, e.family_slug, e.is_official, e.variation_id, e.variation_slug,
    coalesce(e.is_canonical, false),
    e.has_approval,
    e.id,
    coalesce(e.is_default, false),
    coalesce(e.is_latest, false),
    e.credit_id, e.title, e.word_count, e.published_at, w.warnings
  from app.open_editions e
  cross join lateral app.edition_warnings(e.variation_id, e.id) w
  where e.id in (e.approved_edition_id, e.community_edition_id);
$$;

revoke all on function app.shown_editions() from public, anon, authenticated, service_role;

create function app.refuse_history_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise check_violation using message = 'A history record cannot be changed or deleted.';
end;
$$;

revoke all on function app.refuse_history_change() from public, anon, authenticated, service_role;

create trigger keep_pointer_event
before update or delete on app.pointer_events
for each row execute function app.refuse_history_change();

create trigger keep_moderation_event
before update or delete on app.moderation_events
for each row execute function app.refuse_history_change();

create trigger keep_edition
before delete on app.guide_editions
for each row execute function app.refuse_history_change();

-- The shared lock on the variation stops its approval from being cleared
-- while the family starts to use it as the default.
create function app.guard_family()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.state <> old.state and (old.state, new.state) not in (
    ('draft', 'published'), ('published', 'withdrawn'), ('withdrawn', 'published')
  ) then
    raise check_violation using message = 'A topic cannot make this state change.';
  end if;

  if new.canonical_variation_id is not null
    and new.canonical_variation_id is distinct from old.canonical_variation_id then
    perform 1 from app.guide_variations v
      where v.id = new.canonical_variation_id and v.approved_edition_id is not null
      for share;
    if not found then
      raise check_violation using message = 'The default explanation must have an approved edition.';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function app.guard_family() from public, anon, authenticated, service_role;

create trigger guard_family
before insert or update on app.guide_families
for each row execute function app.guard_family();

-- The shared lock on the edition stops it from being withdrawn while the
-- variation starts to point to it. The foreign keys check that the edition
-- belongs to this variation.
create function app.guard_variation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.credit_id is distinct from old.credit_id then
      raise check_violation using message = 'An explanation cannot change authors.';
    end if;

    if new.state <> old.state and (old.state, new.state) not in (
      ('draft', 'published'), ('published', 'withdrawn'), ('withdrawn', 'published')
    ) then
      raise check_violation using message = 'An explanation cannot make this state change.';
    end if;

    if old.approved_edition_id is not null and new.approved_edition_id is null and exists (
      select from app.guide_families f where f.canonical_variation_id = old.id and f.id = old.family_id
    ) then
      raise check_violation using message = 'Clear the default before its approval.';
    end if;
  end if;

  if new.community_edition_id is not null
    and new.community_edition_id is distinct from old.community_edition_id then
    perform 1 from app.guide_editions e
      where e.id = new.community_edition_id and e.published_at is not null and e.access = 'available'
      for share;
    if not found then
      raise check_violation using message = 'The Community edition must be published and available.';
    end if;
  end if;

  if new.approved_edition_id is not null
    and new.approved_edition_id is distinct from old.approved_edition_id then
    perform 1 from app.guide_editions e
      where e.id = new.approved_edition_id and e.approved_at is not null and e.access = 'available'
      for share;
    if not found then
      raise check_violation using message = 'The approved edition must be approved and available.';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function app.guard_variation() from public, anon, authenticated, service_role;

create trigger guard_variation
before insert or update on app.guide_variations
for each row execute function app.guard_variation();

-- The number and the two dates can each be set once. Access can change, but a
-- purge is final. Every other column keeps its first value.
create function app.guard_edition()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  allowed app.guide_editions := old;
begin
  allowed.number := coalesce(old.number, new.number);
  allowed.published_at := coalesce(old.published_at, new.published_at);
  allowed.approved_at := coalesce(old.approved_at, new.approved_at);
  allowed.access := new.access;

  if new is distinct from allowed then
    raise check_violation using message = 'A published edition cannot be rewritten.';
  end if;

  if new.access <> old.access then
    if (old.access, new.access) not in (
      ('available', 'withdrawn'), ('withdrawn', 'available'), ('withdrawn', 'purged')
    ) then
      raise check_violation using message = 'An edition cannot make this access change.';
    end if;

    if new.access <> 'available' and exists (
      select from app.guide_variations v
      where v.id = old.variation_id and old.id in (v.community_edition_id, v.approved_edition_id)
    ) then
      raise check_violation using message = 'Move the current edition before withdrawing it.';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function app.guard_edition() from public, anon, authenticated, service_role;

create trigger guard_edition
before update on app.guide_editions
for each row execute function app.guard_edition();

-- Only a purge removes the text. The purge marks the edition first.
create function app.guard_edition_content()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  purged boolean;
begin
  if tg_op = 'UPDATE' then
    raise check_violation using message = 'The text of an edition cannot be changed.';
  end if;

  select e.access = 'purged' into purged from app.guide_editions e
    where e.id = coalesce(new.edition_id, old.edition_id) for update;

  if tg_op = 'DELETE' then
    if not purged then
      raise check_violation using message = 'Only a purge can remove the text of an edition.';
    end if;
    return old;
  end if;

  if purged then
    raise check_violation using message = 'A purged edition cannot have text.';
  end if;
  return new;
end;
$$;

revoke all on function app.guard_edition_content() from public, anon, authenticated, service_role;

create trigger guard_edition_content
before insert or update or delete on app.edition_contents
for each row execute function app.guard_edition_content();

-- A publication and its text can arrive in separate statements, but not separate commits.
create function app.check_edition_content()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  edition uuid;
  needs_text boolean;
begin
  if tg_table_name = 'guide_editions' then
    edition := new.id;
  else
    edition := coalesce(new.edition_id, old.edition_id);
  end if;
  select access <> 'purged' into strict needs_text from app.guide_editions where id = edition for update;
  if needs_text <> exists (select from app.edition_contents where edition_id = edition) then
    raise check_violation using message = 'Only a purged edition can be missing its text.';
  end if;
  return null;
end;
$$;

revoke all on function app.check_edition_content() from public, anon, authenticated, service_role;

create constraint trigger check_edition_content
after insert or update of access on app.guide_editions
deferrable initially deferred
for each row execute function app.check_edition_content();

create constraint trigger check_edition_content
after insert or delete on app.edition_contents
deferrable initially deferred
for each row execute function app.check_edition_content();

create function app.guard_verification()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select from app.guide_editions e
    where e.id = new.edition_id and e.credit_id = new.verifier_credit_id
  ) then
    raise check_violation using message = 'An author cannot verify their own edition.';
  end if;
  return new;
end;
$$;

revoke all on function app.guard_verification() from public, anon, authenticated, service_role;

create trigger guard_verification
before insert or update on app.edition_verifications
for each row execute function app.guard_verification();

-- An unpublished explanation goes with its last draft, whether the writer
-- deletes the draft or the account. The row locks wait for a draft that is
-- being added to the same explanation.
create function app.drop_unpublished_lineage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  family uuid;
begin
  select v.family_id into family from app.guide_variations v
    where v.id = old.variation_id and v.state = 'draft';
  if not found then
    return null;
  end if;

  perform 1 from app.guide_families f where f.id = family for update;
  perform 1 from app.guide_variations v where v.id = old.variation_id for update;

  begin
    delete from app.guide_variations v
      where v.id = old.variation_id and v.state = 'draft'
        and not exists (select from app.guide_drafts d where d.variation_id = v.id)
        and not exists (select from app.guide_editions e where e.variation_id = v.id);
    delete from app.guide_families f
      where f.id = family and f.state = 'draft'
        and not exists (select from app.guide_variations v where v.family_id = f.id);
  exception when foreign_key_violation then
    -- Another record still names this topic or explanation, so both stay.
    null;
  end;

  return null;
end;
$$;

revoke all on function app.drop_unpublished_lineage() from public, anon, authenticated, service_role;

create trigger drop_unpublished_lineage
after delete on app.guide_drafts
for each row execute function app.drop_unpublished_lineage();

-- The writer sends only the fields that changed. Details are one document, so
-- they arrive whole or not at all.
create function app.valid_draft(p_draft jsonb)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  details jsonb := p_draft -> 'details';
  images jsonb := details -> 'images';
  tags jsonb := details -> 'tags';
  placement jsonb := details -> 'placement';
  source jsonb := details -> 'source';
begin
  if jsonb_typeof(p_draft) is distinct from 'object'
    or p_draft - array['title', 'summary', 'body', 'warnings', 'details'] <> '{}' then
    return false;
  end if;

  if (p_draft ? 'title' and not app.is_text(p_draft -> 'title', 500))
    or (p_draft ? 'summary' and not app.is_text(p_draft -> 'summary', 4000))
    or (p_draft ? 'body' and not app.is_text(p_draft -> 'body', 1000000)) then
    return false;
  end if;

  if p_draft ? 'warnings' and (
    jsonb_typeof(p_draft -> 'warnings') <> 'array' or exists (
      select from jsonb_array_elements(p_draft -> 'warnings') w(slug)
      where not exists (select from app.disclaimers d where to_jsonb(d.slug) = w.slug)
    )
  ) then
    return false;
  end if;

  if details is null then
    return true;
  end if;

  if jsonb_typeof(details) <> 'object'
    or details - array['images', 'tags', 'tagsEdited', 'placement', 'summarySuggested', 'source'] <> '{}'
    or coalesce(jsonb_typeof(details -> 'tagsEdited'), 'boolean') <> 'boolean'
    or coalesce(jsonb_typeof(details -> 'summarySuggested'), 'boolean') <> 'boolean'
    or (details -> 'tagsEdited' = 'true' and tags is null)
    or coalesce(jsonb_typeof(images), 'array') <> 'array'
    or coalesce(jsonb_typeof(tags), 'array') <> 'array' then
    return false;
  end if;

  if images is not null and (
    jsonb_array_length(images) > 16
    or (select count(distinct i.name) from jsonb_array_elements(images) i(name)) <> jsonb_array_length(images)
    or exists (
      select from jsonb_array_elements(images) i(name)
      where not (app.is_text(i.name, 27) and i.name #>> '{}' ~ '^image-[0-9]{1,10}-[0-9]{1,10}$')
    )
  ) then
    return false;
  end if;

  if tags is not null and (
    jsonb_array_length(tags) > 64
    or (select count(distinct t.tag -> 'slug') from jsonb_array_elements(tags) t(tag)) <> jsonb_array_length(tags)
    or exists (
      select from jsonb_array_elements(tags) t(tag)
      where not (
        jsonb_typeof(t.tag) = 'object'
        and app.is_identifier(t.tag -> 'slug')
        and app.is_text(t.tag -> 'name', 256)
        and t.tag ->> 'name' ~ '\S'
        and t.tag - array['slug', 'name'] = '{}'
      )
    )
  ) then
    return false;
  end if;

  if placement is not null and not coalesce(
    jsonb_typeof(placement -> 'suggested') = 'boolean'
    and case placement ->> 'mode'
      when 'alone' then placement - array['mode', 'suggested'] = '{}'
      when 'beside' then placement - array['mode', 'suggested', 'first', 'variant'] = '{}'
        and app.is_identifier(placement -> 'first')
      when 'between' then placement - array['mode', 'suggested', 'first', 'second', 'variant'] = '{}'
        and app.is_identifier(placement -> 'first')
        and app.is_identifier(placement -> 'second')
        and placement -> 'first' <> placement -> 'second'
      else false
    end
    and (not placement ? 'variant' or app.is_identifier(placement -> 'variant')),
    false
  ) then
    return false;
  end if;

  if source is not null and not coalesce(
    case source ->> 'kind'
      when 'guide' then source - array['kind', 'slug', 'local', 'variant', 'title', 'author'] = '{}'
        and source ? 'slug'
      when 'request' then source - array['kind', 'id', 'title', 'summary'] = '{}'
        and source ? 'id'
      else false
    end
    and not exists (
      select from jsonb_each(source) as field(key, value)
      where not case field.key
        when 'kind' then true
        when 'local' then field.value = '"1"'
        when 'title' then app.is_text(field.value, 500)
        when 'summary' then app.is_text(field.value, 4000)
        when 'author' then app.is_text(field.value, 256)
        else app.is_identifier(field.value)
      end
    ),
    false
  ) then
    return false;
  end if;

  return true;
end;
$$;

revoke all on function app.valid_draft(jsonb) from public, anon, authenticated, service_role;

-- Version 0 creates the draft. The account lock from require_active makes two
-- concurrent creations count one after the other. An id that an edition already
-- names as its source is refused, or a later publication would return that edition.
-- A field that is absent keeps its saved value. Details replace all earlier details.
create function app_api.save_draft(p_id uuid, p_version bigint, p_draft jsonb)
returns table (id uuid, version bigint, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  author uuid;
  family uuid;
  variation uuid;
  details jsonb := p_draft -> 'details';
  images jsonb := coalesce(details -> 'images', '[]');
  source jsonb := details -> 'source';
  origin app.guide_variations;
begin
  if p_id is null or p_version is null or p_version < 0 or not app.valid_draft(p_draft) then
    raise check_violation using message = 'This draft is not valid.';
  end if;

  select c.id into strict author from app.credits c where c.account_id = actor;

  -- A topic link names no teacher, so it means the default explanation.
  select v.* into origin
  from app.guide_families f join app.guide_variations v on v.family_id = f.id
  where source ->> 'kind' = 'guide' and f.slug = source ->> 'slug'
    and f.state = 'published' and v.state = 'published'
    and case when source ->> 'variant' is null then v.id = f.canonical_variation_id
      else v.slug = source ->> 'variant' end;

  if p_version = 0 then
    if exists (select from app.guide_drafts d where d.id = p_id)
      or exists (select from app.guide_editions e where e.source_draft_id = p_id) then
      raise sqlstate 'PT409' using message = 'This draft already exists. Reload before saving.';
    end if;

    if (select count(*) from app.guide_drafts d where d.owner_id = actor) >= 50 then
      raise sqlstate 'PT409' using message = 'You have 50 drafts. Delete one before you start another.';
    end if;

    -- A draft that starts from a guide joins its topic. It follows another
    -- teacher's explanation until publication makes a new one beside it. An
    -- official topic has one explanation, so there the draft starts its own topic.
    if exists (select from app.guide_families f where f.id = origin.family_id and not f.is_official) then
      family := origin.family_id;

      if origin.credit_id is distinct from author then
        variation := origin.id;
      end if;
    end if;

    if family is null then
      insert into app.guide_families (knowledge_type, is_official)
        values ('theoretical', exists (
          select from app.account_roles r where r.account_id = actor and r.role = 'official'
        ))
        returning guide_families.id into family;
    end if;

    if variation is null then
      insert into app.guide_variations (family_id, credit_id)
        values (family, author)
        returning guide_variations.id into variation;
    end if;

    insert into app.guide_drafts (id, owner_id, variation_id) values (p_id, actor, variation);
  end if;

  update app.guide_drafts d
    set title = case when p_draft ? 'title' then nullif(p_draft ->> 'title', '') else d.title end,
      summary = case when p_draft ? 'summary' then nullif(p_draft ->> 'summary', '') else d.summary end,
      body = case when p_draft ? 'body' then nullif(p_draft ->> 'body', '') else d.body end,
      placement = case when details is null then d.placement else details -> 'placement' end,
      assist = case when details is null then d.assist else nullif(jsonb_strip_nulls(jsonb_build_object(
        'tagsEdited', details -> 'tagsEdited', 'summarySuggested', details -> 'summarySuggested'
      )), '{}') end,
      version = p_version + 1, updated_at = now()
    where d.id = p_id and d.owner_id = actor and d.version = greatest(p_version, 1);
  if not found then
    if exists (select from app.guide_drafts d where d.id = p_id and d.owner_id = actor) then
      raise sqlstate 'PT409' using message = 'This draft changed. Reload before saving.';
    end if;
    raise sqlstate 'PT404' using message = 'This draft is not available.';
  end if;

  delete from app.publication_confirmations c where c.draft_id = p_id;

  if p_draft ? 'warnings' then
    delete from app.draft_disclaimers w where w.draft_id = p_id;
    insert into app.draft_disclaimers (draft_id, disclaimer_id)
      select p_id, w.id from app.disclaimers w where p_draft -> 'warnings' ? w.slug;
  end if;

  if details is not null then
    update app.guide_drafts d
      set source_label = source,
        source_variation_id = origin.id,
        answers_request_id = (
          select q.id from app.requests q
          where q.id = case
            when source ->> 'kind' = 'request' and pg_input_is_valid(substr(source ->> 'id', 7), 'uuid')
              and starts_with(source ->> 'id', 'local-')
            then substr(source ->> 'id', 7)::uuid
          end
        )
      where d.id = p_id and d.source_label is distinct from source;

    delete from app.draft_subjects t where t.draft_id = p_id;
    insert into app.draft_subjects (draft_id, position, subject_id, label, slug_hint)
      select p_id, t.position - 1, s.id, t.tag ->> 'name', t.tag ->> 'slug'
      from jsonb_array_elements(coalesce(details -> 'tags', '[]')) with ordinality t(tag, position)
      left join app.subjects s on s.slug = t.tag ->> 'slug' and s.status = 'published';

    -- An image keeps its bytes for as long as it has its name, so a save only
    -- names it. The bytes of a new one are already in Storage.
    delete from app.draft_assets a
      where a.draft_id = p_id and a.placeholder is not null and not images ? a.placeholder;
    insert into app.media_assets (bucket, object_key, uploader_credit_id, mime_type, byte_size)
      select o.bucket_id, o.name, author, o.metadata ->> 'mimetype', (o.metadata ->> 'size')::bigint
      from jsonb_array_elements_text(images) i(name)
      join storage.objects o on o.bucket_id = 'drafts' and o.name = actor || '/' || i.name
      where o.owner_id = actor::text and not exists (
        select from app.draft_assets a where a.draft_id = p_id and a.placeholder = i.name
      )
      on conflict do nothing;
    insert into app.draft_assets (draft_id, asset_id, placeholder)
      select p_id, m.id, i.name
      from jsonb_array_elements_text(images) i(name)
      join app.media_assets m on m.bucket = 'drafts' and m.object_key = actor || '/' || i.name
      where not exists (
        select from app.draft_assets a where a.draft_id = p_id and a.placeholder = i.name
      );

    if (select count(a.placeholder) from app.draft_assets a where a.draft_id = p_id)
      <> jsonb_array_length(images) then
      raise check_violation using message = 'Upload each image before saving it in a draft.';
    end if;
  end if;

  return query
    select d.id, d.version, d.updated_at from app.guide_drafts d where d.id = p_id;
end;
$$;

revoke all on function app_api.save_draft(uuid, bigint, jsonb) from public, anon, authenticated, service_role;

grant execute on function app_api.save_draft(uuid, bigint, jsonb) to authenticated;

-- One missing or changed draft cancels the whole selection. A restricted account
-- can still delete its own drafts, so this does not require an active one.
-- Returns the stored images that nothing uses any more. Storage deletes the
-- bytes, because SQL cannot. A recent image without a use can still be in an
-- open editor.
create function app_api.delete_drafts(p_drafts jsonb)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid := (select app.reader_id());
  images uuid[];
  deleted integer;
begin
  perform 1 from app.accounts a where a.id = owner for update;

  if jsonb_typeof(p_drafts) is distinct from 'array' or jsonb_array_length(p_drafts) not between 1 and 100 then
    raise check_violation using message = 'Choose 1 to 100 drafts.';
  end if;

  images := array(
    select a.asset_id
    from jsonb_to_recordset(p_drafts) as picked(id uuid)
    join app.guide_drafts d on d.id = picked.id and d.owner_id = owner
    join app.draft_assets a on a.draft_id = d.id
  );

  delete from app.guide_drafts d
    using jsonb_to_recordset(p_drafts) as picked(id uuid, version bigint)
    where d.id = picked.id and d.owner_id = owner and d.version = picked.version;
  get diagnostics deleted = row_count;
  if deleted <> jsonb_array_length(p_drafts) then
    raise sqlstate 'PT409' using message = 'A selected draft changed. Reload before deleting.';
  end if;

  return app.release_images(owner, images, now() - interval '1 day');
end;
$$;

revoke all on function app_api.delete_drafts(jsonb) from public, anon, authenticated, service_role;

grant execute on function app_api.delete_drafts(jsonb) to authenticated;

-- A restricted account can still read its own drafts.
create function app_api.my_drafts()
returns table (id uuid, title text, version bigint, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.title, d.version, d.updated_at
  from app.guide_drafts d
  where d.owner_id = (select app.reader_id())
  order by d.updated_at desc, d.id;
$$;

revoke all on function app_api.my_drafts() from public, anon, authenticated, service_role;

grant execute on function app_api.my_drafts() to authenticated;

-- Fetch a manuscript only when the writer opens it, never for the entire list.
-- Details name the images. Their bytes have a route of their own.
create function app_api.my_draft(p_id uuid)
returns table (
  id uuid, guide_id uuid, guide_base_id uuid, title text, summary text, body text,
  version bigint, created_at timestamptz, updated_at timestamptz, warnings text[], details jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.variation_id, v.family_id, d.title, d.summary, d.body,
    d.version, d.created_at, d.updated_at,
    array(
      select w.slug from app.disclaimers w
      join app.draft_disclaimers used on used.disclaimer_id = w.id
      where used.draft_id = d.id order by w.slug
    ),
    jsonb_strip_nulls(jsonb_build_object(
      'images', (
        select jsonb_agg(a.placeholder order by a.placeholder)
        from app.draft_assets a where a.draft_id = d.id and a.placeholder is not null
      ),
      'tags', coalesce((
        select jsonb_agg(jsonb_build_object(
          'slug', coalesce(t.slug_hint, s.slug, s.id::text), 'name', coalesce(t.label, s.name)
        ) order by t.position)
        from app.draft_subjects t left join app.subjects s on s.id = t.subject_id
        where t.draft_id = d.id
      ), case when d.assist -> 'tagsEdited' = 'true' then '[]'::jsonb end),
      'tagsEdited', d.assist -> 'tagsEdited',
      'placement', d.placement,
      'summarySuggested', d.assist -> 'summarySuggested',
      'source', d.source_label
    ))
  from app.guide_drafts d
  join app.guide_variations v on v.id = d.variation_id
  where d.id = p_id and d.owner_id = (select app.reader_id());
$$;

revoke all on function app_api.my_draft(uuid) from public, anon, authenticated, service_role;

grant execute on function app_api.my_draft(uuid) to authenticated;

create type app.proposal_kind as enum (
  'edge_add',
  'edge_suspend',
  'edge_restore',
  'emergency_suspension',
  'path_revision'
);

create type app.proposal_state as enum (
  'open',
  'in_review',
  'applied',
  'declined',
  'withdrawn'
);

-- Trigger arguments name the only columns an update may change.
create function app.keep_fixed_columns()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if to_jsonb(new) - coalesce(tg_argv, '{}') is distinct from to_jsonb(old) - coalesce(tg_argv, '{}') then
    raise check_violation using message = 'This record is final and cannot be rewritten.';
  end if;
  return new;
end;
$$;

revoke all on function app.keep_fixed_columns() from public, anon, authenticated, service_role;

-- The first argument names the state column. Each other argument is one permitted move.
create function app.follow_lifecycle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  previous text := to_jsonb(old) ->> tg_argv[0];
  proposed text := to_jsonb(new) ->> tg_argv[0];
begin
  if proposed <> previous and (previous || '>' || proposed) <> all (tg_argv) then
    raise check_violation using message = format('This record cannot move from %s to %s.', previous, proposed);
  end if;
  return new;
end;
$$;

revoke all on function app.follow_lifecycle() from public, anon, authenticated, service_role;

-- Topic cleanup after a draft is deleted keeps the topic on a foreign key error.
-- A cascade that reaches a decided proposal must stop it in the same way.
create function app.refuse_delete()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise foreign_key_violation using message = 'This record is part of the history and cannot be deleted.';
end;
$$;

revoke all on function app.refuse_delete() from public, anon, authenticated, service_role;

create table app.prerequisite_edges (
  id uuid primary key default gen_random_uuid(),
  from_family_id uuid not null references app.guide_families (id),
  to_family_id uuid not null references app.guide_families (id),
  edge_type app.edge_type not null,
  is_suspended boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_family_id <> to_family_id)
);

create unique index prerequisite_edges_pair on app.prerequisite_edges (from_family_id, to_family_id)
where edge_type = 'prerequisite';

create index prerequisite_edges_from on app.prerequisite_edges (from_family_id);

create index prerequisite_edges_to on app.prerequisite_edges (to_family_id);

-- Map commands take this lock before any edge row. An older snapshot would hide
-- edges committed while the lock was awaited, so only read committed is accepted.
create function app.lock_prerequisite_graph()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
    raise feature_not_supported using message = 'Map changes require read committed isolation.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('app.prerequisite_edges', 0));
end;
$$;

revoke all on function app.lock_prerequisite_graph() from public, anon, authenticated, service_role;

create function app.serialize_edge_writes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.lock_prerequisite_graph();
  return null;
end;
$$;

revoke all on function app.serialize_edge_writes() from public, anon, authenticated, service_role;

create trigger serialize_edge_writes
before insert or update on app.prerequisite_edges
for each statement execute function app.serialize_edge_writes();

-- Suspended edges do not count, so restoring one checks the whole active map again.
create function app.refuse_prerequisite_cycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    with recursive reached (family_id) as (
      select new.to_family_id
      union
      select e.to_family_id
      from app.prerequisite_edges e
      join reached r on r.family_id = e.from_family_id
      where e.edge_type = 'prerequisite' and not e.is_suspended
    )
    select from reached where family_id = new.from_family_id
  ) then
    raise check_violation using message = 'This prerequisite would create a circle on the map.';
  end if;
  return null;
end;
$$;

revoke all on function app.refuse_prerequisite_cycle() from public, anon, authenticated, service_role;

create trigger refuse_prerequisite_cycle
after insert or update on app.prerequisite_edges
for each row when (new.edge_type = 'prerequisite' and not new.is_suspended)
execute function app.refuse_prerequisite_cycle();

create trigger keep_fixed_columns
before update on app.prerequisite_edges
for each row execute function app.keep_fixed_columns('is_suspended', 'updated_at');

create trigger refuse_delete
before delete on app.prerequisite_edges
for each row execute function app.refuse_delete();

-- An undecided proposal goes with an unpublished topic. A decided one keeps the topic.
create table app.graph_proposals (
  id uuid primary key default gen_random_uuid(),
  kind app.proposal_kind not null,
  from_family_id uuid references app.guide_families (id) on delete cascade,
  to_family_id uuid references app.guide_families (id) on delete cascade,
  edge_type app.edge_type,
  edge_id uuid references app.prerequisite_edges (id),
  path_revision_id uuid,
  case_id uuid,
  proposer_credit_id uuid references app.credits (id),
  rationale text,
  state app.proposal_state not null default 'open',
  decided_by_credit_id uuid references app.credits (id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint graph_proposals_target check (
    case kind
      when 'edge_add' then
        num_nulls(from_family_id, to_family_id, edge_type) = 0
        and from_family_id <> to_family_id
        and num_nonnulls(edge_id, path_revision_id) = 0
      when 'path_revision' then
        path_revision_id is not null
        and num_nonnulls(from_family_id, to_family_id, edge_type, edge_id) = 0
      else
        edge_id is not null
        and num_nonnulls(from_family_id, to_family_id, edge_type, path_revision_id) = 0
    end
  ),
  constraint graph_proposals_case check (
    (case_id is not null) = (state in ('in_review', 'applied', 'declined'))
  ),
  constraint graph_proposals_decided check (
    (decided_at is not null) = (state in ('applied', 'declined'))
  ),
  constraint graph_proposals_group_decides check (decided_by_credit_id is null),
  constraint graph_proposals_emergency check (
    kind <> 'emergency_suspension'
    or (case_id is not null and proposer_credit_id is not null and coalesce(rationale, '') ~ '[^[:space:]]')
  )
);

create unique index graph_proposals_pending_addition on app.graph_proposals (from_family_id, to_family_id)
where kind = 'edge_add' and edge_type = 'prerequisite' and state in ('open', 'in_review');

create unique index graph_proposals_pending_emergency on app.graph_proposals (edge_id)
where kind = 'emergency_suspension' and state = 'in_review';

create index graph_proposals_case on app.graph_proposals (case_id, id);

create trigger keep_fixed_columns
before update on app.graph_proposals
for each row execute function app.keep_fixed_columns('state', 'case_id', 'decided_at');

create trigger keep_case
before update on app.graph_proposals
for each row when (old.case_id is not null)
execute function app.keep_fixed_columns('state', 'decided_at');

create trigger follow_lifecycle
before update of state on app.graph_proposals
for each row execute function app.follow_lifecycle(
  'state', 'open>in_review', 'open>withdrawn', 'in_review>applied', 'in_review>declined'
);

create trigger refuse_delete
before delete on app.graph_proposals
for each row when (old.state not in ('open', 'withdrawn'))
execute function app.refuse_delete();

create table app.paths (
  id uuid primary key default gen_random_uuid(),
  slug text unique check (slug = lower(slug)),
  creator_credit_id uuid references app.credits (id),
  current_revision_id uuid,
  state app.publication_state not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index paths_listing on app.paths (state, created_at desc, id);

create trigger follow_lifecycle
before update of state on app.paths
for each row execute function app.follow_lifecycle(
  'state', 'draft>published', 'published>withdrawn', 'withdrawn>published'
);

create table app.path_revisions (
  id uuid primary key default gen_random_uuid(),
  path_id uuid not null references app.paths (id) on delete cascade,
  credit_id uuid references app.credits (id),
  title text,
  summary text,
  change_summary text,
  based_on_revision_id uuid,
  status app.path_revision_state not null default 'draft',
  version bigint not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  unique (id, path_id),
  foreign key (based_on_revision_id, path_id) references app.path_revisions (id, path_id)
    on delete set null (based_on_revision_id),
  check ((status = 'published') = (published_at is not null))
);

create index path_revisions_history on app.path_revisions (path_id, published_at desc, id);

create index path_revisions_own_drafts on app.path_revisions (credit_id) where status = 'draft';

alter table app.paths
  add foreign key (current_revision_id, id) references app.path_revisions (id, path_id);

alter table app.graph_proposals
  add foreign key (path_revision_id) references app.path_revisions (id);

-- Publication is final, so the pointer needs no check after it is set.
create function app.require_published_revision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select from app.path_revisions
    where id = new.current_revision_id and path_id = new.id and status = 'published'
  ) then
    raise check_violation using message = 'A path can only show one of its published versions.';
  end if;
  return new;
end;
$$;

revoke all on function app.require_published_revision() from public, anon, authenticated, service_role;

create trigger require_published_revision
before insert or update of current_revision_id on app.paths
for each row when (new.current_revision_id is not null)
execute function app.require_published_revision();

create trigger follow_lifecycle
before update of status on app.path_revisions
for each row execute function app.follow_lifecycle(
  'status', 'draft>proposed', 'proposed>published', 'proposed>rejected'
);

-- Submission freezes a version. Deleting a draft can still clear the link to it.
create function app.freeze_path_revision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  editable text[] := '{}';
begin
  if tg_op = 'DELETE' then
    raise check_violation using message = 'Only a draft path version can be deleted.';
  end if;
  if old.status = 'proposed' then
    editable := array['status', 'published_at', 'updated_at'];
  end if;
  if new.based_on_revision_id is null
    and not exists (select from app.path_revisions where id = old.based_on_revision_id) then
    editable := array_append(editable, 'based_on_revision_id');
  end if;
  if to_jsonb(new) - editable is distinct from to_jsonb(old) - editable then
    raise check_violation using message = 'A submitted path version cannot change. Start a new draft.';
  end if;
  return new;
end;
$$;

revoke all on function app.freeze_path_revision() from public, anon, authenticated, service_role;

create trigger freeze_path_revision
before update or delete on app.path_revisions
for each row when (old.status <> 'draft')
execute function app.freeze_path_revision();

create table app.path_nodes (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references app.path_revisions (id) on delete cascade,
  family_id uuid,
  variation_id uuid,
  request_id uuid,
  title text,
  summary text,
  note text,
  is_target boolean not null default false,
  is_included boolean not null default true,
  is_featured boolean not null default false,
  target_position integer,
  unique (id, revision_id),
  unique (revision_id, family_id),
  unique (revision_id, request_id),
  unique (revision_id, target_position),
  foreign key (variation_id, family_id) references app.guide_variations (id, family_id),
  constraint path_nodes_guide_or_request check (
    (num_nulls(family_id, variation_id) = 0 and num_nonnulls(request_id, title, summary) = 0)
    or (num_nonnulls(family_id, variation_id) = 0 and num_nulls(title, summary) = 0)
  ),
  check (is_target or not is_featured),
  check (is_target or target_position is null)
);

create unique index path_nodes_featured on app.path_nodes (revision_id) where is_featured;

create index path_nodes_family on app.path_nodes (family_id);

create index path_nodes_request on app.path_nodes (request_id);

create table app.path_edges (
  revision_id uuid not null,
  from_node_id uuid not null,
  to_node_id uuid not null,
  primary key (revision_id, from_node_id, to_node_id),
  foreign key (from_node_id, revision_id) references app.path_nodes (id, revision_id) on delete cascade,
  foreign key (to_node_id, revision_id) references app.path_nodes (id, revision_id) on delete cascade,
  check (from_node_id <> to_node_id)
);

create table app.path_node_orders (
  revision_id uuid not null,
  target_node_id uuid not null,
  node_id uuid not null,
  position integer not null check (position >= 0),
  primary key (revision_id, target_node_id, node_id),
  foreign key (target_node_id, revision_id) references app.path_nodes (id, revision_id) on delete cascade,
  foreign key (node_id, revision_id) references app.path_nodes (id, revision_id) on delete cascade
);

create table app.path_revision_subjects (
  revision_id uuid not null references app.path_revisions (id) on delete cascade,
  subject_id uuid not null references app.subjects (id) on delete cascade,
  primary key (revision_id, subject_id)
);

create index path_revision_subjects_subject on app.path_revision_subjects (subject_id);

-- A deleted request leaves its title on the path, and a subject merge moves tags.
-- The shared lock makes a concurrent submission wait for these writes, or refuse them.
create function app.freeze_path_content()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  revision_status app.path_revision_state;
begin
  if tg_table_name = 'path_nodes' then
    if tg_op = 'UPDATE' then
      if old.request_id is not null and new.request_id is null
        and to_jsonb(new) - 'request_id' = to_jsonb(old) - 'request_id'
        and not exists (select from app.requests where id = old.request_id) then
        return new;
      end if;
    end if;
  elsif tg_table_name = 'path_revision_subjects' then
    if tg_op = 'UPDATE' then
      if new.revision_id = old.revision_id then
        return new;
      end if;
    elsif tg_op = 'DELETE' then
      if not exists (select from app.subjects where id = old.subject_id) then
        return old;
      end if;
    end if;
  end if;

  for revision_status in
    select status from app.path_revisions
    where id in (old.revision_id, new.revision_id)
    order by id
    for share
  loop
    if revision_status <> 'draft' then
      raise check_violation using message = 'A submitted path version cannot change. Start a new draft.';
    end if;
  end loop;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function app.freeze_path_content() from public, anon, authenticated, service_role;

create trigger freeze_path_content
before insert or update or delete on app.path_nodes
for each row execute function app.freeze_path_content();

create trigger freeze_path_content
before insert or update or delete on app.path_edges
for each row execute function app.freeze_path_content();

create trigger freeze_path_content
before insert or update or delete on app.path_node_orders
for each row execute function app.freeze_path_content();

create trigger freeze_path_content
before insert or update or delete on app.path_revision_subjects
for each row execute function app.freeze_path_content();

create table app.requests (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  summary text not null,
  requester_credit_id uuid references app.credits (id),
  dependent_family_id uuid references app.guide_families (id) on delete cascade,
  path_id uuid references app.paths (id),
  chosen_edition_id uuid,
  official_family_id uuid references app.guide_families (id),
  created_at timestamptz not null default now(),
  constraint requests_standalone_content check (
    dependent_family_id is not null
    or (title ~ '[^[:space:]]' and char_length(title) between 1 and 50 and char_length(summary) <= 500)
  )
);

create index requests_open on app.requests (created_at desc, id) where official_family_id is null;

create index requests_dependent_family on app.requests (dependent_family_id);

create index requests_path on app.requests (path_id);

alter table app.path_nodes
  add foreign key (request_id) references app.requests (id) on delete set null;

create table app.request_claims (
  request_id uuid not null references app.requests (id),
  family_id uuid not null references app.guide_families (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (request_id, family_id)
);

create index request_claims_family on app.request_claims (family_id);

-- A null time means the source did not record one, so there is no default.
create table app.request_answers (
  request_id uuid not null references app.requests (id),
  edition_id uuid not null unique references app.guide_editions (id),
  answered_at timestamptz,
  primary key (request_id, edition_id)
);

alter table app.requests
  add foreign key (id, chosen_edition_id) references app.request_answers (request_id, edition_id);

create trigger keep_fixed_columns
before update on app.request_answers
for each row execute function app.keep_fixed_columns();

create trigger refuse_delete
before delete on app.request_answers
for each row execute function app.refuse_delete();

-- A request that hangs on withdrawn, unpublished or mature work stays off the board.
-- One value, not rows, so the row limit of the Data API cannot cut the board short.
create function app_api.request_board()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'title', r.title,
    'summary', r.summary,
    'created_at', r.created_at,
    'username', requester.name,
    'mine', coalesce(requester.account_id = (select app.reader_id()), false),
    'resolved_edition_id', r.chosen_edition_id,
    'guide_title', topic.title,
    'objective_title', path.title,
    'subjects', array(
      select s.name from app.subjects s
      where s.status = 'published' and s.id in (
        select es.subject_id from app.edition_subjects es where es.edition_id = topic.edition_id
        union all
        select ps.subject_id from app.path_revision_subjects ps where ps.revision_id = path.id
      )
      order by s.name
    ),
    'claim_count', (select count(*) from app.request_claims c where c.request_id = r.id),
    'answers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'edition_id', e.id,
        'number', e.number,
        'title', e.title,
        'username', writer.name,
        'mine', coalesce(writer.account_id = (select app.reader_id()), false),
        'published_at', e.published_at
      ) order by e.published_at desc, e.id)
      from app.request_answers a
      join app.guide_editions e on e.id = a.edition_id
      join app.guide_variations v on v.id = e.variation_id
      join app.guide_families f on f.id = v.family_id
      left join app.credit_names() writer on writer.credit_id = e.credit_id
      where a.request_id = r.id and e.published_at is not null and e.access = 'available'
        and v.state = 'published' and f.state = 'published'
    ), '[]')
  ) order by r.created_at desc, r.id), '[]')
  from app.requests r
  left join app.credit_names() requester on requester.credit_id = r.requester_credit_id
  left join lateral (
    select bool_or('mature' = any(s.warnings)) as mature,
      max(s.title) filter (where s.opens_topic) as title,
      (array_agg(s.edition_id) filter (where s.opens_topic))[1] as edition_id
    from app.shown_editions() s
    where s.family_id = r.dependent_family_id
  ) topic on true
  left join app.paths p on p.id = r.path_id and p.state = 'published'
  left join app.path_revisions path on path.id = p.current_revision_id
  where r.official_family_id is null
    and (r.dependent_family_id is null or topic.mature is false)
    and (r.path_id is null or exists (
      select from app.path_nodes n
      where n.revision_id = path.id and n.request_id = r.id and n.is_included
    ));
$$;

revoke all on function app_api.request_board() from public, anon, authenticated, service_role;

grant execute on function app_api.request_board() to authenticated;

create function app_api.create_request(p_title text, p_summary text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  topic text := regexp_replace(p_title, '^\s+|\s+$', '', 'g');
  created uuid;
begin
  if topic ~ '[\n\r]' then
    raise check_violation using message = 'Write the title on one line.';
  end if;

  insert into app.requests (title, summary, requester_credit_id)
  select topic, regexp_replace(p_summary, '^\s+|\s+$', '', 'g'), c.id
  from app.credits c where c.account_id = actor
  returning id into strict created;
  return created;
end;
$$;

revoke all on function app_api.create_request(text, text) from public, anon, authenticated, service_role;

grant execute on function app_api.create_request(text, text) to authenticated;

-- The requester can change the choice later. It never changes the map or an approval.
create function app_api.choose_answer(p_request_id uuid, p_edition_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  official uuid;
begin
  select r.official_family_id into official
  from app.requests r
  join app.credits c on c.id = r.requester_credit_id
  where r.id = p_request_id and c.account_id = actor
  for update of r;
  if not found then
    raise sqlstate 'PT404' using message = 'This request is not available.';
  end if;

  if official is not null or not exists (
    select from app.request_answers a
    join app.guide_editions e on e.id = a.edition_id
    join app.guide_variations v on v.id = e.variation_id
    join app.guide_families f on f.id = v.family_id
    where a.request_id = p_request_id and a.edition_id = p_edition_id
      and e.access = 'available' and v.state = 'published' and f.state = 'published'
  ) then
    raise sqlstate 'PT409' using message = 'This answer or request changed. Reload before choosing.';
  end if;

  update app.requests set chosen_edition_id = p_edition_id where id = p_request_id;
end;
$$;

revoke all on function app_api.choose_answer(uuid, uuid) from public, anon, authenticated, service_role;

grant execute on function app_api.choose_answer(uuid, uuid) to authenticated;

create table app.votes (
  voter_id uuid not null references app.accounts (id) on delete cascade,
  variation_id uuid not null references app.guide_variations (id),
  direction app.vote_direction not null,
  reason app.downvote_reason,
  note text,
  cast_on_edition_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  up_since timestamptz,
  primary key (voter_id, variation_id),
  foreign key (cast_on_edition_id, variation_id) references app.guide_editions (id, variation_id),
  check ((direction = 'down') = (reason is not null)),
  check (direction = 'up' or up_since is null)
);

create index votes_variation on app.votes (variation_id);

create index votes_recent on app.votes (up_since, variation_id) where direction = 'up';

create table app.review_cases (
  id uuid primary key default gen_random_uuid(),
  case_type app.case_type not null,
  edition_id uuid references app.guide_editions (id),
  opened_by_credit_id uuid references app.credits (id),
  status app.case_status not null default 'pending',
  time_limit interval,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, edition_id),
  check ((edition_id is null) = (case_type in ('map_change', 'path_change')))
);

create unique index review_cases_open_edition on app.review_cases (edition_id)
where status in ('pending', 'in_review');

create index review_cases_archive on app.review_cases (status, created_at, id);

create index review_cases_edition on app.review_cases (edition_id);

create trigger keep_fixed_columns
before update on app.review_cases
for each row execute function app.keep_fixed_columns('status', 'updated_at');

create trigger follow_lifecycle
before update of status on app.review_cases
for each row execute function app.follow_lifecycle(
  'status', 'pending>in_review', 'in_review>approved', 'in_review>rejected'
);

create trigger refuse_delete
before delete on app.review_cases
for each row execute function app.refuse_delete();

alter table app.graph_proposals
  add foreign key (case_id) references app.review_cases (id);

create table app.review_panels (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references app.review_cases (id),
  target_seat_count integer not null check (target_seat_count > 0),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  outcome app.review_outcome,
  check ((closed_at is null) = (outcome is null))
);

create unique index review_panels_open on app.review_panels (case_id) where closed_at is null;

create index review_panels_case on app.review_panels (case_id);

create trigger keep_fixed_columns
before update on app.review_panels
for each row execute function app.keep_fixed_columns('closed_at', 'outcome');

create trigger keep_closed
before update on app.review_panels
for each row when (old.closed_at is not null)
execute function app.keep_fixed_columns();

create trigger refuse_delete
before delete on app.review_panels
for each row execute function app.refuse_delete();

-- The first panel freezes the proposal set. This lock and the one in
-- open_review_panel keep a proposal from joining while a panel opens.
create function app.join_review_case()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  joined app.review_cases;
begin
  if tg_op = 'UPDATE' then
    if new.case_id is not distinct from old.case_id then
      return new;
    end if;
  end if;

  select * into joined from app.review_cases where id = new.case_id for share;
  if joined.status in ('approved', 'rejected')
    or exists (select from app.review_panels where case_id = new.case_id) then
    raise check_violation using message = 'This review has started. New proposals cannot join it.';
  end if;

  if not (
    case joined.case_type
      when 'path_change' then new.kind = 'path_revision'
      when 'map_change' then new.kind <> 'path_revision'
      when 'default_choice' then false
      else new.kind in ('edge_add', 'edge_suspend', 'edge_restore')
    end
  ) then
    raise check_violation using message = 'This proposal does not match the type of review.';
  end if;

  if new.kind = 'path_revision' and not exists (
    select from app.path_revisions where id = new.path_revision_id and status = 'proposed'
  ) then
    raise check_violation using message = 'Submit this path version before requesting its review.';
  end if;
  return new;
end;
$$;

revoke all on function app.join_review_case() from public, anon, authenticated, service_role;

create trigger join_review_case
before insert or update of case_id on app.graph_proposals
for each row when (new.case_id is not null)
execute function app.join_review_case();

create type app_import.run_state as enum ('dry_run', 'running', 'complete', 'stopped', 'reversed');

create table app_import.runs (
  id uuid primary key default gen_random_uuid(),
  source_identity text not null,
  source_schema_digest text not null,
  snapshot_at timestamptz not null,
  mapping_version text not null,
  state app_import.run_state not null,
  checkpoint jsonb not null default '{}',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (source_identity, snapshot_at, mapping_version),
  check (finished_at >= started_at)
);

create table app_import.identity_map (
  run_id uuid not null references app_import.runs (id),
  source_relation text not null,
  source_key jsonb not null,
  target_relation text not null,
  target_key jsonb not null,
  residue jsonb,
  source_digest bytea not null,
  primary key (source_relation, source_key, target_relation),
  unique (target_relation, target_key, source_relation, source_key)
);

create table app_import.exceptions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references app_import.runs (id),
  source_relation text not null,
  source_key jsonb not null,
  policy_code text not null,
  affected jsonb not null,
  resolution text,
  resolved_at timestamptz,
  unique (run_id, source_relation, source_key, policy_code),
  check ((resolution is null) = (resolved_at is null))
);

create index exceptions_unresolved on app_import.exceptions (run_id, policy_code) where resolved_at is null;

-- Only a direct database import with an active run may attach historical review records.
create function app_import.loading_history()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select session_user in ('postgres', 'supabase_admin') and exists (
    select from app_import.runs
    where id::text = current_setting('app.import_run', true) and state = 'running'
  );
$$;

revoke all on function app_import.loading_history() from public, anon, authenticated, service_role;

create function app.open_review_panel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  reviewed app.review_cases;
begin
  select * into reviewed from app.review_cases where id = new.case_id for no key update;
  if new.closed_at is not null and app_import.loading_history() then
    return new;
  end if;
  if reviewed.status in ('approved', 'rejected') or new.closed_at is not null then
    raise check_violation using message = 'This review is already closed.';
  end if;
  if reviewed.case_type in ('map_change', 'path_change')
    and not exists (select from app.graph_proposals where case_id = new.case_id) then
    raise check_violation using message = 'A map or path review needs a proposal.';
  end if;
  return new;
end;
$$;

revoke all on function app.open_review_panel() from public, anon, authenticated, service_role;

create trigger open_review_panel
before insert on app.review_panels
for each row when (new.closed_at is null)
execute function app.open_review_panel();

create table app.review_seats (
  id uuid primary key default gen_random_uuid(),
  panel_id uuid not null references app.review_panels (id),
  member_credit_id uuid references app.credits (id),
  status app.seat_status not null default 'assigned',
  assigned_at timestamptz not null default now(),
  expires_at timestamptz,
  unique (panel_id, member_credit_id)
);

create index review_seats_member on app.review_seats (member_credit_id, status, expires_at);

create index review_seats_expiry on app.review_seats (expires_at) where status = 'assigned';

-- Imported seats from closed panels stay as recorded. The conflict check covers open panels.
create function app.guard_review_seat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  panel record;
begin
  select p.closed_at, p.case_id, c.edition_id, c.opened_by_credit_id into panel
  from app.review_panels p
  join app.review_cases c on c.id = p.case_id
  where p.id = new.panel_id
  for share of p;

  if panel.closed_at is not null then
    if tg_op = 'INSERT' and new.assigned_at <= panel.closed_at and app_import.loading_history() then
      return new;
    end if;
    raise check_violation using message = 'This review group is closed.';
  end if;

  if tg_op = 'INSERT' and (
    new.member_credit_id = panel.opened_by_credit_id
    or exists (
      select from app.guide_editions
      where id = panel.edition_id and credit_id = new.member_credit_id
    )
    or exists (
      select from app.graph_proposals g
      left join app.path_revisions r on r.id = g.path_revision_id
      where g.case_id = panel.case_id and new.member_credit_id in (g.proposer_credit_id, r.credit_id)
    )
  ) then
    raise check_violation using message = 'Reviewers cannot decide their own work.';
  end if;
  return new;
end;
$$;

revoke all on function app.guard_review_seat() from public, anon, authenticated, service_role;

create trigger guard_review_seat
before insert or update on app.review_seats
for each row execute function app.guard_review_seat();

create trigger keep_fixed_columns
before update on app.review_seats
for each row execute function app.keep_fixed_columns('status');

create trigger follow_lifecycle
before update of status on app.review_seats
for each row execute function app.follow_lifecycle(
  'status', 'assigned>completed', 'assigned>recused', 'assigned>replaced'
);

create trigger refuse_delete
before delete on app.review_seats
for each row execute function app.refuse_delete();

create table app.review_replacements (
  old_seat_id uuid primary key references app.review_seats (id),
  new_seat_id uuid references app.review_seats (id),
  actor_credit_id uuid references app.credits (id),
  reason text not null check (reason ~ '[^[:space:]]'),
  replaced_at timestamptz not null default now(),
  check (new_seat_id <> old_seat_id),
  check (actor_credit_id is null or new_seat_id is not null)
);

create unique index review_replacements_new_seat on app.review_replacements (new_seat_id)
where new_seat_id is not null;

-- No actor means expiry. The successor must be assigned at or after the replacement,
-- so an existing member of the group cannot fill the vacancy on paper.
create function app.guard_review_replacement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous record;
begin
  select s.panel_id, s.status, s.expires_at, p.closed_at into previous
  from app.review_seats s
  join app.review_panels p on p.id = s.panel_id
  where s.id = new.old_seat_id
  for share of p;

  if previous.closed_at is not null then
    raise check_violation using message = 'This review group is closed.';
  end if;
  if previous.status <> 'replaced' then
    raise check_violation using message = 'Mark the old seat as replaced first.';
  end if;
  if new.actor_credit_id is null
    and (previous.expires_at is null or previous.expires_at > new.replaced_at) then
    raise check_violation using message = 'A replacement before expiry needs a named person.';
  end if;
  if new.new_seat_id is not null and not exists (
    select from app.review_seats
    where id = new.new_seat_id and panel_id = previous.panel_id and status = 'assigned'
      and member_credit_id is not null and assigned_at >= new.replaced_at
  ) then
    raise check_violation using message = 'The new reviewer needs a new seat in the same group.';
  end if;
  return new;
end;
$$;

revoke all on function app.guard_review_replacement() from public, anon, authenticated, service_role;

create trigger guard_review_replacement
before insert or update on app.review_replacements
for each row execute function app.guard_review_replacement();

create trigger keep_fixed_columns
before update on app.review_replacements
for each row execute function app.keep_fixed_columns('new_seat_id');

create trigger keep_filled
before update on app.review_replacements
for each row when (old.new_seat_id is not null)
execute function app.keep_fixed_columns();

create trigger refuse_delete
before delete on app.review_replacements
for each row execute function app.refuse_delete();

create table app.review_decisions (
  id uuid primary key default gen_random_uuid(),
  seat_id uuid not null unique references app.review_seats (id),
  decision app.review_outcome not null,
  notes text,
  created_at timestamptz not null default now(),
  map_decision app.review_outcome
);

-- An imported decision can join a closed panel only if it predates the closure.
create function app.guard_review_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  seat record;
begin
  select s.status, p.closed_at, p.case_id, c.case_type into seat
  from app.review_seats s
  join app.review_panels p on p.id = s.panel_id
  join app.review_cases c on c.id = p.case_id
  where s.id = new.seat_id
  for share of s, p;

  if seat.closed_at is not null and (
    tg_op = 'UPDATE' or new.created_at > seat.closed_at or not app_import.loading_history()
  ) then
    raise check_violation using message = 'This review group is closed.';
  end if;
  if seat.status in ('recused', 'replaced') then
    raise check_violation using message = 'This reviewer no longer holds the seat.';
  end if;
  if new.map_decision is not null and (
    seat.case_type in ('default_choice', 'map_change', 'path_change')
    or not exists (select from app.graph_proposals where case_id = seat.case_id)
  ) then
    raise check_violation using message = 'Only a guide review with linked prerequisites has a separate map decision.';
  end if;
  return new;
end;
$$;

revoke all on function app.guard_review_decision() from public, anon, authenticated, service_role;

create trigger guard_review_decision
before insert or update on app.review_decisions
for each row execute function app.guard_review_decision();

create trigger keep_fixed_columns
before update on app.review_decisions
for each row execute function app.keep_fixed_columns('decision', 'notes', 'map_decision');

create trigger refuse_delete
before delete on app.review_decisions
for each row execute function app.refuse_delete();

-- Both writes can happen in either order. Check the final seat and its decision at commit.
create function app.check_seat_outcome()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  seat uuid;
  outcome app.seat_status;
begin
  if tg_table_name = 'review_seats' then
    seat := new.id;
  else
    seat := new.seat_id;
  end if;
  select status into strict outcome from app.review_seats where id = seat for share;
  if exists (select from app.review_decisions where seat_id = seat) <> (outcome = 'completed') then
    raise check_violation using message = 'Only a completed seat has a decision.';
  end if;
  if outcome = 'replaced' and not (tg_op = 'INSERT' and app_import.loading_history())
    and not exists (select from app.review_replacements where old_seat_id = seat) then
    raise check_violation using message = 'Record why this reviewer was replaced.';
  end if;
  return null;
end;
$$;

revoke all on function app.check_seat_outcome() from public, anon, authenticated, service_role;

create constraint trigger check_seat_outcome
after insert or update of status on app.review_seats
deferrable initially deferred
for each row execute function app.check_seat_outcome();

create constraint trigger check_seat_outcome
after insert on app.review_decisions
deferrable initially deferred
for each row execute function app.check_seat_outcome();

create table app.review_decision_reasons (
  decision_id uuid not null references app.review_decisions (id),
  reason app.decision_reason not null,
  primary key (decision_id, reason)
);

create function app.keep_closed_reasons()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  closed timestamptz;
begin
  for closed in
    select p.closed_at from app.review_decisions d
    join app.review_seats s on s.id = d.seat_id
    join app.review_panels p on p.id = s.panel_id
    where d.id in (old.decision_id, new.decision_id)
    order by p.id for share of p
  loop
    if closed is not null and not (tg_op = 'INSERT' and app_import.loading_history()) then
      raise check_violation using message = 'This review group is closed.';
    end if;
  end loop;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function app.keep_closed_reasons() from public, anon, authenticated, service_role;

create trigger keep_closed_reasons
before insert or update or delete on app.review_decision_reasons
for each row execute function app.keep_closed_reasons();

create table app.review_threads (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null,
  edition_id uuid not null,
  author_credit_id uuid references app.credits (id),
  anchor_kind app.anchor_kind not null,
  start_block integer not null,
  start_offset integer not null,
  end_block integer not null,
  end_offset integer not null,
  quote text not null,
  body text not null,
  source_start integer,
  source_end integer,
  source_text text,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  foreign key (case_id, edition_id) references app.review_cases (id, edition_id),
  constraint review_threads_anchor check (
    start_block >= 0
    and start_offset >= 0
    and end_offset >= 0
    and end_block between start_block and 10000
    and (end_block > start_block or end_offset >= start_offset)
    and char_length(quote) <= 2000
    and (anchor_kind = 'passage' or (start_block = end_block and start_offset = 0))
  ),
  constraint review_threads_source check (
    num_nonnulls(source_start, source_end, source_text) = 0
    or (
      num_nulls(source_start, source_end, source_text) = 0
      and source_start >= 0 and source_end > source_start
    )
  ),
  constraint review_threads_body check (
    case when deleted_at is null then char_length(btrim(body)) between 1 and 10000 else body = '' end
  )
);

create index review_threads_case on app.review_threads (case_id, created_at, id);

create trigger keep_fixed_columns
before update on app.review_threads
for each row execute function app.keep_fixed_columns('body', 'edited_at', 'deleted_at');

create trigger keep_deleted
before update on app.review_threads
for each row when (old.deleted_at is not null)
execute function app.keep_fixed_columns();

create trigger refuse_delete
before delete on app.review_threads
for each row execute function app.refuse_delete();

create table app.review_replies (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references app.review_threads (id),
  author_credit_id uuid references app.credits (id),
  body text not null,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  constraint review_replies_body check (
    case when deleted_at is null then char_length(btrim(body)) between 1 and 10000 else body = '' end
  )
);

create index review_replies_thread on app.review_replies (thread_id, created_at, id);

create trigger keep_fixed_columns
before update on app.review_replies
for each row execute function app.keep_fixed_columns('body', 'edited_at', 'deleted_at');

create trigger keep_deleted
before update on app.review_replies
for each row when (old.deleted_at is not null)
execute function app.keep_fixed_columns();

create trigger refuse_delete
before delete on app.review_replies
for each row execute function app.refuse_delete();

create table app.review_suggestions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null,
  edition_id uuid not null,
  author_credit_id uuid references app.credits (id),
  block_index integer not null,
  block_length integer not null,
  quote text not null,
  source_start integer not null,
  source_end integer not null,
  source_text text not null,
  proposed text not null,
  note text,
  status app.suggestion_status not null default 'pending',
  decided_by_credit_id uuid references app.credits (id),
  decided_at timestamptz,
  applied_edition_id uuid references app.guide_editions (id),
  created_at timestamptz not null default now(),
  foreign key (case_id, edition_id) references app.review_cases (id, edition_id),
  constraint review_suggestions_anchor check (
    block_index between 0 and 10000
    and block_length >= 0
    and char_length(quote) <= 2000
    and source_start >= 0
    and source_end > source_start
  ),
  constraint review_suggestions_text check (
    proposed <> source_text
    and char_length(proposed) <= 20000
    and (note is null or char_length(btrim(note)) between 1 and 10000)
  ),
  constraint review_suggestions_decided check ((status = 'pending') = (decided_at is null)),
  constraint review_suggestions_decider check (status <> 'pending' or decided_by_credit_id is null),
  constraint review_suggestions_applied check (status = 'accepted' or applied_edition_id is null)
);

create index review_suggestions_case on app.review_suggestions (case_id, status);

create function app.guard_applied_edition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform from app.review_cases where id = new.case_id and status in ('pending', 'in_review') for share;
  if not found and not (tg_op = 'INSERT' and app_import.loading_history()) then
    raise check_violation using message = 'This review is closed.';
  end if;
  if new.applied_edition_id is not null and not exists (
    select from app.guide_editions reviewed
    join app.guide_editions applied on applied.variation_id = reviewed.variation_id
    where reviewed.id = new.edition_id and applied.id = new.applied_edition_id
      and applied.id <> reviewed.id and applied.parent_edition_id = reviewed.id
      and applied.credit_id is not distinct from reviewed.credit_id
      and applied.origin = 'accepted_edits' and applied.approved_at is not null
  ) then
    raise check_violation using message = 'Accepted edits belong to the reviewed explanation.';
  end if;
  return new;
end;
$$;

revoke all on function app.guard_applied_edition() from public, anon, authenticated, service_role;

create trigger guard_applied_edition
before insert or update on app.review_suggestions
for each row
execute function app.guard_applied_edition();

create trigger keep_fixed_columns
before update on app.review_suggestions
for each row execute function app.keep_fixed_columns(
  'status', 'decided_by_credit_id', 'decided_at', 'applied_edition_id'
);

create trigger keep_decided
before update on app.review_suggestions
for each row when (old.status <> 'pending')
execute function app.keep_fixed_columns('applied_edition_id');

create trigger keep_applied
before update on app.review_suggestions
for each row when (old.applied_edition_id is not null)
execute function app.keep_fixed_columns();

create trigger refuse_delete
before delete on app.review_suggestions
for each row execute function app.refuse_delete();

-- Closing a case takes several statements, so the result is checked at commit.
-- Imported cases are inserted closed and keep the history they arrived with.
create function app.check_case_closure()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  closing uuid := coalesce(to_jsonb(new) ->> 'case_id', to_jsonb(new) ->> 'id')::uuid;
  result text;
begin
  select status::text into result from app.review_cases where id = closing;

  if result not in ('approved', 'rejected')
    or (tg_table_name = 'review_panels' and (to_jsonb(new) ->> 'outcome') is distinct from result)
    or exists (select from app.review_panels where case_id = closing and closed_at is null)
    or not exists (select from app.review_panels where case_id = closing and outcome::text = result) then
    raise check_violation using message = 'A review and its group must close together with the same outcome.';
  end if;
  if exists (
    select from app.graph_proposals
    where case_id = closing
      and state <> case result when 'approved' then 'applied'::app.proposal_state else 'declined' end
  ) then
    raise check_violation using message = 'Every linked proposal must be decided with its review.';
  end if;
  if result = 'approved' and exists (
    select from app.review_suggestions where case_id = closing and status = 'pending'
  ) then
    raise check_violation using message = 'Answer every suggestion before approving this review.';
  end if;
  return null;
end;
$$;

revoke all on function app.check_case_closure() from public, anon, authenticated, service_role;

create constraint trigger check_case_closure
after update of status on app.review_cases
deferrable initially deferred
for each row when (new.status in ('approved', 'rejected'))
execute function app.check_case_closure();

create constraint trigger check_case_closure
after update of closed_at on app.review_panels
deferrable initially deferred
for each row when (new.closed_at is not null)
execute function app.check_case_closure();

create constraint trigger check_case_closure
after insert or update of state on app.graph_proposals
deferrable initially deferred
for each row when (new.state in ('applied', 'declined'))
execute function app.check_case_closure();

create table app.review_deadline_notices (
  seat_id uuid not null references app.review_seats (id) on delete cascade,
  member_id uuid not null references app.accounts (id) on delete cascade,
  expires_at timestamptz not null,
  primary key (seat_id, member_id, expires_at)
);

create index review_deadline_notices_member on app.review_deadline_notices (member_id);

create type app.place_kind as enum (
  'family',
  'variation',
  'edition',
  'path',
  'world'
);

create table app.subject_follows (
  account_id uuid not null references app.accounts (id) on delete cascade,
  subject_id uuid not null references app.subjects (id) on delete cascade,
  primary key (account_id, subject_id)
);

create index subject_follows_subject on app.subject_follows (subject_id);

create function app_api.my_follows()
returns table (slug text, name text, following boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.slug, s.name, f.account_id is not null
  from app.subjects s
  left join app.subject_follows f on f.subject_id = s.id and f.account_id = (select app.reader_id())
  where s.status = 'published' and s.slug is not null
  order by lower(s.name), s.slug;
$$;

revoke all on function app_api.my_follows() from public, anon, authenticated, service_role;

grant execute on function app_api.my_follows() to authenticated;

-- The shared lock makes a merge wait, so a new follow moves with its subject.
create function app_api.follow_subject(p_slug text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  subject uuid;
begin
  select s.id into subject from app.subjects s
  where s.slug = p_slug and s.status = 'published'
  for share;
  if not found then
    raise sqlstate 'PT404' using message = 'This subject is not available.';
  end if;

  insert into app.subject_follows (account_id, subject_id) values (actor, subject)
  on conflict do nothing;
end;
$$;

revoke all on function app_api.follow_subject(text) from public, anon, authenticated, service_role;

grant execute on function app_api.follow_subject(text) to authenticated;

-- A restricted account can still remove its own follows.
create function app_api.unfollow_subject(p_slug text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  subject uuid;
begin
  select s.id into subject from app.subjects s
  where s.slug = p_slug and s.status = 'published'
  for share;
  if not found then
    raise sqlstate 'PT404' using message = 'This subject is not available.';
  end if;

  delete from app.subject_follows f where f.account_id = (select app.reader_id()) and f.subject_id = subject;
end;
$$;

revoke all on function app_api.unfollow_subject(text) from public, anon, authenticated, service_role;

grant execute on function app_api.unfollow_subject(text) to authenticated;

create table app.notification_types (
  type text primary key,
  category app.notice_category not null,
  default_enabled boolean not null
);

insert into app.notification_types (type, category, default_enabled) values
  ('guide_review_decision', 'guide_statuses', true),
  ('variant_created', 'guide_statuses', true),
  ('variant_review_decision', 'variant_statuses', false),
  ('variant_edited', 'variant_statuses', false),
  ('guide_upvotes', 'community_engagement', true),
  ('guide_downvotes', 'community_engagement', false),
  ('review_assignment', 'review_workflows', false),
  ('review_deadline', 'review_workflows', true);

-- A missing row means that the default of the type applies.
create table app.notification_preferences (
  account_id uuid not null references app.accounts (id) on delete cascade,
  type text not null references app.notification_types (type),
  channel app.notice_channel not null default 'in_app',
  enabled boolean not null,
  primary key (account_id, type, channel)
);

create table app.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references app.accounts (id) on delete cascade,
  type text not null references app.notification_types (type),
  actor_credit_id uuid references app.credits (id),
  data jsonb not null default '{}',
  group_key text,
  group_count integer not null default 1 check (group_count > 0),
  occurred_at timestamptz not null default now(),
  read_at timestamptz
);

-- Events with one key share a row. A new event makes that row unread again.
create unique index notifications_group on app.notifications (recipient_id, type, group_key)
where group_key is not null;

create index notifications_inbox on app.notifications (recipient_id, occurred_at desc, id desc);

create index notifications_unread on app.notifications (recipient_id)
where read_at is null;

create table app.vote_notice_states (
  author_id uuid not null references app.accounts (id) on delete cascade,
  variation_id uuid not null references app.guide_variations (id) on delete cascade,
  type text not null references app.notification_types (type),
  total integer not null default 0,
  notified_total integer not null default 0,
  started_at timestamptz not null default now(),
  feedback jsonb not null default '[]',
  primary key (author_id, variation_id, type)
);

create table app.vote_notice_voters (
  author_id uuid not null,
  variation_id uuid not null,
  type text not null,
  voter_id uuid not null references app.accounts (id) on delete cascade,
  primary key (author_id, variation_id, type, voter_id),
  foreign key (author_id, variation_id, type)
    references app.vote_notice_states (author_id, variation_id, type) on delete cascade
);

-- Call this in the transaction of the event, so both commit or neither does. Events
-- with one group key share a notice, and a new event makes that notice unread again.
create function app.notify(
  p_recipient_id uuid,
  p_type text,
  p_actor_credit_id uuid default null,
  p_data jsonb default '{}',
  p_group_key text default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  wanted boolean;
begin
  if p_recipient_id is null or exists (
    select from app.credits c where c.id = p_actor_credit_id and c.account_id = p_recipient_id
  ) then
    return;
  end if;

  select coalesce(p.enabled, t.default_enabled) into strict wanted
  from app.notification_types t
  left join app.notification_preferences p
    on p.account_id = p_recipient_id and p.type = t.type and p.channel = 'in_app'
  where t.type = p_type;
  if not wanted then
    return;
  end if;

  insert into app.notifications as n (recipient_id, type, actor_credit_id, data, group_key, occurred_at)
  values (p_recipient_id, p_type, p_actor_credit_id, p_data, p_group_key, clock_timestamp())
  on conflict (recipient_id, type, group_key) where group_key is not null do update
    set group_count = n.group_count + 1,
        actor_credit_id = excluded.actor_credit_id,
        data = excluded.data,
        occurred_at = greatest(excluded.occurred_at, n.occurred_at + interval '1 microsecond'),
        read_at = null;
end;
$$;

revoke all on function app.notify(uuid, text, uuid, jsonb, text) from public, anon, authenticated, service_role;

-- Each voter counts once for each direction, so a vote that changes back and forth sends
-- no second notice. On the first day every new vote joins one notice. Later the author
-- gets a new total after 5 more votes in the first week, and then when the total doubles.
create function app.notify_vote(p_author_id uuid, p_vote app.votes)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  kind text := case p_vote.direction when 'up' then 'guide_upvotes' else 'guide_downvotes' end;
  tally app.vote_notice_states;
  notice jsonb := jsonb_build_object('guide_id', p_vote.variation_id);
  is_first_day boolean;
begin
  insert into app.vote_notice_states (author_id, variation_id, type)
  values (p_author_id, p_vote.variation_id, kind)
  on conflict do nothing;

  -- Votes by other people on this explanation wait here, so none is lost.
  select t.* into strict tally
  from app.vote_notice_states t
  where t.author_id = p_author_id and t.variation_id = p_vote.variation_id and t.type = kind
  for update;

  insert into app.vote_notice_voters (author_id, variation_id, type, voter_id)
  values (p_author_id, p_vote.variation_id, kind, p_vote.voter_id)
  on conflict do nothing;
  if not found then
    return;
  end if;

  tally.total := tally.total + 1;
  is_first_day := now() < tally.started_at + interval '24 hours';

  if p_vote.direction = 'down' then
    tally.feedback := jsonb_build_array(jsonb_build_object('reason', p_vote.reason, 'note', p_vote.note))
      || tally.feedback;
    notice := notice || jsonb_build_object('feedback', tally.feedback || case when is_first_day then coalesce((
      select n.data -> 'feedback' from app.notifications n
      where n.recipient_id = p_author_id and n.type = kind and n.group_key = p_vote.variation_id::text
    ), '[]') else '[]' end);
  end if;

  if is_first_day then
    -- A downvote never names its voter.
    perform app.notify(
      p_author_id, kind,
      (select c.id from app.credits c where c.account_id = p_vote.voter_id and p_vote.direction = 'up'),
      notice, p_vote.variation_id::text
    );
  elsif tally.total >= (case
    when now() < tally.started_at + interval '7 days' then tally.notified_total + 5
    else tally.notified_total * 2
  end) then
    perform app.notify(p_author_id, kind, null, notice || jsonb_build_object('total', tally.total));
  else
    update app.vote_notice_states t
    set total = tally.total, feedback = tally.feedback
    where t.author_id = p_author_id and t.variation_id = p_vote.variation_id and t.type = kind;
    return;
  end if;

  update app.vote_notice_states t
  set total = tally.total, notified_total = tally.total, feedback = '[]'
  where t.author_id = p_author_id and t.variation_id = p_vote.variation_id and t.type = kind;
end;
$$;

revoke all on function app.notify_vote(uuid, app.votes) from public, anon, authenticated, service_role;

-- Reads need no lock. A write uses require_active instead.
create function app.active_reader()
returns uuid
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not exists (select from app.accounts a where a.id = (select app.reader_id()) and a.status = 'active') then
    raise insufficient_privilege using message = 'An active account is required.';
  end if;
  return (select app.reader_id());
end;
$$;

revoke all on function app.active_reader() from public, anon, authenticated, service_role;

create function app.unread_notices(p_reader uuid, p_category app.notice_category default null)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*) from app.notifications n
  join app.notification_types t on t.type = n.type
  where n.recipient_id = p_reader and n.read_at is null
    and (p_category is null or t.category = p_category);
$$;

revoke all on function app.unread_notices(uuid, app.notice_category)
from public, anon, authenticated, service_role;

create function app_api.my_unread_count()
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return app.unread_notices(app.active_reader());
end;
$$;

revoke all on function app_api.my_unread_count() from public, anon, authenticated, service_role;

grant execute on function app_api.my_unread_count() to authenticated;

-- A title comes from the work itself, never from the notice, because the work can be
-- withdrawn or purged later. A mature title is for its author and for adults.
create function app_api.my_notices(
  p_unread boolean default false,
  p_category text default null,
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  reader uuid := app.active_reader();
  wanted app.notice_category := p_category;
  is_adult boolean := app.can_read_mature(true);
begin
  if (p_before is null) <> (p_before_id is null) then
    raise check_violation using message = 'This page of notices is not valid.';
  end if;

  return (
    with page as materialized (
      select n.*, row_number() over (order by n.occurred_at desc, n.id desc) as place
      from app.notifications n
      join app.notification_types t on t.type = n.type
      where n.recipient_id = reader
        and (wanted is null or t.category = wanted)
        and (n.read_at is null or not coalesce(p_unread, false))
        and (p_before is null or (n.occurred_at, n.id) < (p_before, p_before_id))
      order by n.occurred_at desc, n.id desc
      limit 21
    )
    select jsonb_build_object(
      'notifications', coalesce(jsonb_agg(jsonb_build_object(
        'id', n.id,
        'type', n.type,
        'occurred_at', n.occurred_at,
        'read_at', n.read_at,
        'actor', case when n.type <> 'guide_downvotes' then actor.name end,
        'count', coalesce(n.data -> 'total', to_jsonb(n.group_count)),
        'title', coalesce(guide.title, reviewed.title),
        'base_slug', guide.slug,
        'variant_slug', guide.variant,
        'feedback', case when n.type = 'guide_downvotes' then n.data -> 'feedback' end,
        'outcome', n.data -> 'outcome',
        'expires_at', n.data -> 'expires_at'
      ) order by n.place) filter (where n.place <= 20), '[]'),
      'has_more', count(*) > 20,
      'unread', app.unread_notices(reader, wanted)
    )
    from page n
    left join app.credit_names() actor on actor.credit_id = n.actor_credit_id
    left join lateral (
      select s.title, s.slug, s.variant
      from app.shown_editions() s
      left join app.credit_names() author on author.credit_id = s.credit_id
      where s.opens_variation and s.variation_id = case
          when pg_input_is_valid(n.data ->> 'guide_id', 'uuid') then (n.data ->> 'guide_id')::uuid
        end
        and (is_adult or author.account_id = reader or 'mature' <> all (s.warnings))
    ) guide on true
    left join lateral (
      select e.title
      from app.review_cases c
      join app.guide_editions e on e.id = c.edition_id and e.access = 'available'
      cross join lateral app.edition_warnings(e.variation_id, e.id) w
      left join app.credit_names() author on author.credit_id = e.credit_id
      where c.id = case
          when pg_input_is_valid(n.data ->> 'case_id', 'uuid') then (n.data ->> 'case_id')::uuid
        end
        and (is_adult or author.account_id = reader or 'mature' <> all (w.warnings))
    ) reviewed on true
  );
end;
$$;

revoke all on function app_api.my_notices(boolean, text, timestamptz, uuid)
from public, anon, authenticated, service_role;

grant execute on function app_api.my_notices(boolean, text, timestamptz, uuid) to authenticated;

-- A new vote can reopen a notice with the same id. The time stops an old tab from
-- marking an event that it never showed.
create function app_api.read_notice(p_id uuid, p_occurred_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
begin
  update app.notifications n set read_at = coalesce(n.read_at, now())
  where n.id = p_id and n.recipient_id = actor and n.occurred_at = p_occurred_at;
  if not found then
    if exists (select from app.notifications n where n.id = p_id and n.recipient_id = actor) then
      raise sqlstate 'PT409' using message = 'This notice changed. Reload before marking it.';
    end if;
    raise sqlstate 'PT404' using message = 'This notice is not available.';
  end if;
end;
$$;

revoke all on function app_api.read_notice(uuid, timestamptz) from public, anon, authenticated, service_role;

grant execute on function app_api.read_notice(uuid, timestamptz) to authenticated;

create function app_api.read_notices(p_through timestamptz, p_category text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  wanted app.notice_category := p_category;
begin
  update app.notifications n set read_at = now()
  from app.notification_types t
  where n.recipient_id = actor and n.read_at is null and n.occurred_at <= p_through
    and t.type = n.type and (wanted is null or t.category = wanted);
end;
$$;

revoke all on function app_api.read_notices(timestamptz, text) from public, anon, authenticated, service_role;

grant execute on function app_api.read_notices(timestamptz, text) to authenticated;

create function app_api.my_notice_preferences()
returns table (type text, enabled boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  reader uuid := app.active_reader();
begin
  return query
    select t.type, coalesce(p.enabled, t.default_enabled)
    from app.notification_types t
    left join app.notification_preferences p
      on p.account_id = reader and p.type = t.type and p.channel = 'in_app'
    order by t.category, t.type;
end;
$$;

revoke all on function app_api.my_notice_preferences() from public, anon, authenticated, service_role;

grant execute on function app_api.my_notice_preferences() to authenticated;

create function app_api.set_notice_preference(p_type text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
begin
  if not exists (select from app.notification_types t where t.type = p_type) then
    raise check_violation using message = 'This notice type does not exist.';
  end if;

  insert into app.notification_preferences (account_id, type, enabled)
  values (actor, p_type, p_enabled)
  on conflict (account_id, type, channel) do update set enabled = excluded.enabled;
end;
$$;

revoke all on function app_api.set_notice_preference(text, boolean) from public, anon, authenticated, service_role;

grant execute on function app_api.set_notice_preference(text, boolean) to authenticated;

-- can_read_mature owns the decision. The other answers only tell the reader what is missing.
create function app.reader_access(p_mature boolean, p_confirmed boolean)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when not exists (select from app.accounts a where a.id = (select app.reader_id()) and a.status = 'active') then 'inactive'
    when not p_mature or app.can_read_mature(p_confirmed) then 'allowed'
    when not exists (
      select from app.account_private p where p.account_id = (select app.reader_id()) and p.date_of_birth is not null
    ) then 'date_of_birth_required'
    when app.can_read_mature(true) then 'confirmation_required'
    else 'underage'
  end;
$$;

revoke all on function app.reader_access(boolean, boolean) from public, anon, authenticated, service_role;

-- Only an edition that a link opens now has an answer, so a page that shows an older
-- text finds out. The text itself leaves only when the caller asks for it.
create function app.reader_status(
  p_variation_id uuid,
  p_edition_id uuid,
  p_confirmed boolean,
  p_with_text boolean
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  author uuid;
  decision text;
begin
  select a.account_id, app.reader_access('mature' = any(s.warnings), p_confirmed) into author, decision
  from app.shown_editions() s
  left join app.credit_names() a on a.credit_id = s.credit_id
  where s.variation_id = p_variation_id and s.edition_id = p_edition_id;
  if not found then
    raise sqlstate 'PT409' using message = 'This explanation changed. Open it again.';
  end if;

  return (
    select jsonb_build_object(
      'access', decision,
      'format', c.format,
      'body', c.body,
      'images', case when c.body is not null then array(
        select x.placeholder from app.edition_assets x
        where x.edition_id = c.edition_id and x.placeholder is not null
        order by x.placeholder
      ) end,
      'summary', e.summary,
      'up', (select count(*) from app.votes v where v.variation_id = p_variation_id and v.direction = 'up'),
      'down', (select count(*) from app.votes v where v.variation_id = p_variation_id and v.direction = 'down'),
      'vote', (
        select jsonb_build_object(
          'direction', v.direction, 'reason', v.reason, 'note', v.note, 'updated_at', v.updated_at
        )
        from app.votes v
        where v.voter_id = (select app.reader_id()) and v.variation_id = p_variation_id and decision = 'allowed'
      ),
      'feedback', (
        select jsonb_agg(jsonb_build_object('reason', v.reason, 'note', v.note) order by v.updated_at desc)
        from app.votes v
        where v.variation_id = p_variation_id and v.direction = 'down'
          and author = (select app.reader_id()) and decision = 'allowed'
      )
    )
    from (values (p_with_text and decision = 'allowed')) as text_for_reader(is_open)
    left join app.guide_editions e on e.id = p_edition_id and is_open
    left join app.edition_contents c on c.edition_id = e.id
  );
end;
$$;

revoke all on function app.reader_status(uuid, uuid, boolean, boolean)
from public, anon, authenticated, service_role;

-- A confirmation lasts for this one answer. Nothing records it.
create function app_api.reader_status(p_variation_id uuid, p_edition_id uuid, p_confirmed boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select app.reader_status(p_variation_id, p_edition_id, p_confirmed, p_confirmed);
$$;

revoke all on function app_api.reader_status(uuid, uuid, boolean) from public, anon, authenticated, service_role;

grant execute on function app_api.reader_status(uuid, uuid, boolean) to authenticated;

-- No direction removes the vote. The shared locks stop a withdrawal until the vote is saved.
create function app_api.vote(
  p_variation_id uuid,
  p_edition_id uuid,
  p_direction text,
  p_reason text,
  p_note text,
  p_confirmed boolean,
  p_expected timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  remark text := nullif(regexp_replace(p_note, '^\s+|\s+$', '', 'g'), '');
  moment timestamptz := clock_timestamp();
  author uuid;
  access text;
  previous app.votes;
  saved app.votes;
begin
  if char_length(remark) > 1000
    or (p_direction is distinct from 'down' and num_nonnulls(p_reason, p_note) > 0)
    or (p_direction is null and p_expected is null) then
    raise check_violation using message = 'This vote is not valid.';
  end if;

  -- A deletion locks the author first and then the votes. Take the same order.
  perform 1 from app.guide_variations v
  join app.credits c on c.id = v.credit_id
  join app.accounts a on a.id = c.account_id
  where v.id = p_variation_id
  for key share of a;

  perform 1 from app.guide_families f join app.guide_variations v on v.family_id = f.id
  where v.id = p_variation_id
  for share of f, v;

  select a.account_id, app.reader_access('mature' = any(s.warnings), p_confirmed) into author, access
  from app.shown_editions() s
  left join app.credit_names() a on a.credit_id = s.credit_id
  where s.variation_id = p_variation_id and s.edition_id = p_edition_id;
  if not found then
    raise sqlstate 'PT409' using message = 'This explanation changed. Open it again.';
  end if;
  if access <> 'allowed' then
    raise insufficient_privilege using message = 'You cannot vote on this explanation.';
  end if;

  select v.* into previous from app.votes v where v.voter_id = actor and v.variation_id = p_variation_id;
  if previous.updated_at is distinct from p_expected then
    raise sqlstate 'PT409' using message = 'Your vote changed. Reload before voting.';
  end if;

  if p_direction is null then
    delete from app.votes v where v.voter_id = actor and v.variation_id = p_variation_id;
  else
    -- An upvote keeps its first time while it stays an upvote, or a repeat would move the
    -- guide up in Trending. An unknown time from the import stays unknown.
    insert into app.votes as v (
      voter_id, variation_id, direction, reason, note, cast_on_edition_id, created_at, updated_at, up_since
    )
    values (
      actor, p_variation_id, p_direction::app.vote_direction, p_reason::app.downvote_reason, remark,
      p_edition_id, moment, moment, case when p_direction = 'up' then moment end
    )
    on conflict (voter_id, variation_id) do update
      set direction = excluded.direction,
          reason = excluded.reason,
          note = excluded.note,
          cast_on_edition_id = excluded.cast_on_edition_id,
          updated_at = greatest(excluded.updated_at, v.updated_at + interval '1 microsecond'),
          up_since = case when v.direction = excluded.direction then v.up_since else excluded.up_since end
    returning v.* into saved;

    if saved.direction is distinct from previous.direction and author <> actor then
      perform app.notify_vote(author, saved);
    end if;
  end if;

  return app.reader_status(p_variation_id, p_edition_id, p_confirmed, false);
end;
$$;

revoke all on function app_api.vote(uuid, uuid, text, text, text, boolean, timestamptz)
from public, anon, authenticated, service_role;

grant execute on function app_api.vote(uuid, uuid, text, text, text, boolean, timestamptz) to authenticated;

-- One value, not rows, so the row limit of the Data API cannot cut the list short.
create function app_api.reader_guides()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'slug', s.slug,
    'variant', s.variant,
    'title', coalesce(s.title, 'Untitled guide'),
    'author', coalesce(a.name, ''),
    'has_profile', a.account_id is not null and a.name is not null,
    'mature', 'mature' = any(s.warnings),
    'is_canonical', s.is_canonical,
    'tags', coalesce((
      select jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name) order by t.name)
      from app.edition_subjects es
      join app.subjects t on t.id = es.subject_id
      where es.edition_id = s.edition_id and t.status = 'published' and t.slug is not null
    ), '[]')
  ) order by s.published_at desc, s.variation_id), '[]')
  from app.shown_editions() s
  left join app.credit_names() a on a.credit_id = s.credit_id
  where s.opens_variation and s.slug is not null and s.variant is not null;
$$;

revoke all on function app_api.reader_guides() from public, anon, authenticated, service_role;

grant execute on function app_api.reader_guides() to anon, authenticated;

-- A page names the edition that it already shows, so the answer is about that
-- text even when the link of the teacher opens a newer one.
-- A topic without a default never picks a teacher. It answers with the choices and no guide.
-- Mature text and its summary only come from reader_status.
create function app_api.reader_guide(
  p_slug text,
  p_variant text default null,
  p_variation_id uuid default null,
  p_edition_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  variation uuid := app.find_variation(p_slug, p_variant);
  family uuid := coalesce(
    (select v.family_id from app.guide_variations v where v.id = variation),
    app.find_family(p_slug)
  );
  has_default boolean;
  has_approval boolean;
  guide jsonb;
begin
  select bool_or(s.opens_topic), bool_or(s.is_approved) into has_default, has_approval
  from app.shown_editions() s
  where s.family_id = family and s.variant is not null;

  select jsonb_build_object(
    'slug', s.slug,
    'variant', s.variant,
    'title', coalesce(s.title, 'Untitled guide'),
    'author', coalesce(a.name, ''),
    'has_profile', a.account_id is not null and a.name is not null,
    'mature', 'mature' = any(s.warnings),
    'is_canonical', s.is_canonical,
    'guide_id', s.variation_id,
    'revision_id', s.edition_id,
    'format', c.format,
    'summary', e.summary,
    'body', c.body,
    'images', case when c.body is not null then array(
      select x.placeholder from app.edition_assets x
      where x.edition_id = c.edition_id and x.placeholder is not null
      order by x.placeholder
    ) end,
    'created_at', s.published_at,
    'duration_minutes', case when s.word_count > 0 then greatest(1, (s.word_count + 100) / 200) else 0 end,
    'is_official', s.is_official,
    'disclaimers', s.warnings,
    'tags', coalesce((
      select jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name) order by t.name)
      from app.edition_subjects es
      join app.subjects t on t.id = es.subject_id
      where es.edition_id = s.edition_id and t.status = 'published' and t.slug is not null
    ), '[]')
  ) into guide
  from app.shown_editions() s
  left join app.credit_names() a on a.credit_id = s.credit_id
  left join app.guide_editions e on e.id = s.edition_id and 'mature' <> all (s.warnings)
  left join app.edition_contents c on c.edition_id = e.id
  where s.family_id = family
    and case
      when p_edition_id is not null then s.edition_id = p_edition_id
      when p_variant is null then s.opens_topic
      else s.opens_variation and s.variation_id = variation
    end
    and (p_variation_id is null or s.variation_id = p_variation_id);

  if guide is null and p_variation_id is not null then
    return null;
  end if;
  if has_default is null or (guide is null and (p_variant is not null or has_default)) then
    raise sqlstate 'PT404' using message = 'This guide is not available.';
  end if;

  return jsonb_build_object(
    'guide', guide,
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slug', s.variant,
        'title', coalesce(s.title, 'Untitled guide'),
        'author', coalesce(a.name, ''),
        'is_canonical', s.is_canonical,
        'mature', 'mature' = any(s.warnings),
        'up', tally.up,
        'down', tally.down
      ) order by s.is_canonical desc, tally.up desc, s.published_at desc, s.variation_id)
      from app.shown_editions() s
      left join app.credit_names() a on a.credit_id = s.credit_id
      cross join lateral (
        select count(*) filter (where v.direction = 'up') as up,
          count(*) filter (where v.direction = 'down') as down
        from app.votes v where v.variation_id = s.variation_id
      ) tally
      where s.family_id = family and s.opens_variation and s.variant is not null
        and (guide is not null or s.is_approved or not has_approval)
    ), '[]'),
    'connections', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slug', s.slug,
        'title', coalesce(s.title, 'Untitled guide'),
        'prerequisite', edge.to_family_id = family
      ) order by s.title, s.slug)
      from app.prerequisite_edges edge
      join app.shown_editions() s on s.opens_topic and s.slug is not null
        and s.family_id = case when edge.to_family_id = family then edge.from_family_id else edge.to_family_id end
      where family in (edge.from_family_id, edge.to_family_id)
        and edge.edge_type = 'prerequisite' and not edge.is_suspended
    ), '[]')
  );
end;
$$;

revoke all on function app_api.reader_guide(text, text, uuid, uuid) from public, anon, authenticated, service_role;

grant execute on function app_api.reader_guide(text, text, uuid, uuid) to anon, authenticated;

create table app.boards (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references app.accounts (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  board jsonb not null check (coalesce(jsonb_typeof(board -> 'nodes'), '') = 'array'),
  version integer not null default 1 check (version > 0),
  updated_at timestamptz not null default now()
);

create index boards_owner on app.boards (owner_id, updated_at desc, id);

-- A path has one resume point. The world map can hold several places, so its key
-- comes from the locator. A target that was not found keeps its old locator as its key.
create function app.place_key(
  p_kind app.place_kind,
  p_family_id uuid,
  p_variation_id uuid,
  p_edition_id uuid,
  p_path_id uuid,
  p_locator jsonb
)
returns text[]
language sql
immutable
security invoker
set search_path = ''
as $$
  select case
    when p_kind = 'family' and p_family_id is not null then array['family', p_family_id::text]
    when p_kind = 'variation' and p_variation_id is not null then array['variation', p_variation_id::text]
    when p_kind = 'edition' and p_edition_id is not null then array['edition', p_edition_id::text]
    when p_kind = 'path' and p_path_id is not null then array['path', p_path_id::text]
    when p_kind = 'world' then array[
      'world', p_locator ->> 'route', p_locator ->> 'node', p_locator ->> 'variant',
      case when p_locator ->> 'node' is null then p_locator ->> 'planet' end,
      case when p_locator ->> 'node' is null then p_locator ->> 'island' end
    ]
    else array[
      'unresolved', p_locator ->> 'kind', p_locator ->> 'slug', p_locator ->> 'variant',
      p_locator ->> 'local', p_locator ->> 'edition'
    ]
  end;
$$;

revoke all on function app.place_key(app.place_kind, uuid, uuid, uuid, uuid, jsonb)
from public, anon, authenticated, service_role;

-- A null target is unavailable. It never falls back to another teacher.
create table app.saved_places (
  id bigint generated always as identity primary key,
  account_id uuid not null references app.accounts (id) on delete cascade,
  target_kind app.place_kind not null,
  family_id uuid references app.guide_families (id) on delete set null,
  variation_id uuid,
  edition_id uuid,
  path_id uuid references app.paths (id) on delete set null,
  place jsonb not null default '{}',
  label text not null,
  byline_label text,
  locator jsonb not null,
  place_key text[] not null generated always as (
    app.place_key(target_kind, family_id, variation_id, edition_id, path_id, locator)
  ) stored,
  saved_at timestamptz not null default clock_timestamp(),
  unique (account_id, place_key),
  check (variation_id is null or family_id is not null),
  check (edition_id is null or variation_id is not null),
  foreign key (variation_id, family_id)
    references app.guide_variations (id, family_id) on delete set null (variation_id),
  foreign key (edition_id, variation_id)
    references app.guide_editions (id, variation_id) on delete set null (edition_id),
  check (case target_kind
    when 'family' then num_nonnulls(variation_id, edition_id, path_id) = 0
    when 'variation' then num_nonnulls(edition_id, path_id) = 0
    when 'edition' then path_id is null
    when 'path' then num_nonnulls(family_id, variation_id, edition_id) = 0
    else num_nonnulls(family_id, variation_id, edition_id, path_id) = 0
  end)
);

create index saved_places_library on app.saved_places (account_id, saved_at desc, id desc);

-- A missing row means no consent. The epoch refuses late visits after a pause or a clear.
-- The version refuses a clear from a page that shows older history.
create table app.reading_preferences (
  account_id uuid primary key references app.accounts (id) on delete cascade,
  enabled boolean not null,
  epoch bigint not null default 1 check (epoch > 0),
  version bigint not null default 0 check (version >= 0)
);

-- History refers to the consent row, so it cannot exist without one.
create table app.reading_history (
  id bigint generated always as identity primary key,
  account_id uuid not null references app.reading_preferences (account_id) on delete cascade,
  target_kind app.place_kind not null,
  family_id uuid references app.guide_families (id) on delete set null,
  variation_id uuid,
  edition_id uuid,
  path_id uuid references app.paths (id) on delete set null,
  place jsonb not null default '{}',
  label text not null,
  byline_label text,
  locator jsonb not null,
  place_key text[] not null generated always as (
    app.place_key(target_kind, family_id, variation_id, edition_id, path_id, locator)
  ) stored,
  visited_at timestamptz not null default clock_timestamp(),
  unique (account_id, place_key),
  check (variation_id is null or family_id is not null),
  check (edition_id is null or variation_id is not null),
  foreign key (variation_id, family_id)
    references app.guide_variations (id, family_id) on delete set null (variation_id),
  foreign key (edition_id, variation_id)
    references app.guide_editions (id, variation_id) on delete set null (edition_id),
  check (case target_kind
    when 'family' then num_nonnulls(variation_id, edition_id, path_id) = 0
    when 'variation' then num_nonnulls(edition_id, path_id) = 0
    when 'edition' then path_id is null
    when 'path' then num_nonnulls(family_id, variation_id, edition_id) = 0
    else num_nonnulls(family_id, variation_id, edition_id, path_id) = 0
  end)
);

create index reading_history_recent on app.reading_history (account_id, visited_at desc, id desc);

create function app.is_text(p_value jsonb, p_max integer)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p_value) = 'string' and char_length(p_value #>> '{}') <= p_max, false);
$$;

revoke all on function app.is_text(jsonb, integer) from public, anon, authenticated, service_role;

create function app.is_identifier(p_value jsonb)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select app.is_text(p_value, 256) and (p_value #>> '{}') ~ '^[A-Za-z0-9_-]+$';
$$;

revoke all on function app.is_identifier(jsonb) from public, anon, authenticated, service_role;

-- Each kind of card has a closed set of fields. A draft card holds only the draft ID,
-- so a map never stores a title or text from a private draft.
create function app.valid_board(p_board jsonb)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  islands jsonb := coalesce(p_board -> 'islands', '[]');
  island_ids jsonb;
  node_ids jsonb;
begin
  if jsonb_typeof(p_board) is distinct from 'object' then
    return false;
  end if;
  if p_board - array['nodes', 'links', 'islands', 'active'] <> '{}'
    or jsonb_typeof(p_board -> 'nodes') is distinct from 'array'
    or jsonb_typeof(p_board -> 'links') is distinct from 'array'
    or jsonb_typeof(islands) <> 'array' then
    return false;
  end if;
  if jsonb_array_length(p_board -> 'nodes') > 2000
    or jsonb_array_length(p_board -> 'links') > 5000
    or jsonb_array_length(islands) > 1000 then
    return false;
  end if;

  if exists (
    select from jsonb_array_elements(islands) as item(island)
    where case when jsonb_typeof(item.island) = 'object' then not coalesce(
      item.island - array['id', 'title', 'hue', 'x', 'y', 'folded'] = '{}'
      and app.is_identifier(item.island -> 'id')
      and app.is_text(item.island -> 'title', 100)
      and (item.island ->> 'title') ~ '\S'
      and jsonb_typeof(item.island -> 'hue') = 'number'
      and jsonb_typeof(item.island -> 'folded') = 'boolean'
      and item.island @@ 'strict $.x >= -10000000 && $.x <= 10000000 && $.y >= -10000000 && $.y <= 10000000',
      false
    ) else true end
  ) then
    return false;
  end if;

  select coalesce(jsonb_object_agg(item.island ->> 'id', true), '{}') into island_ids
  from jsonb_array_elements(islands) as item(island);
  if (select count(*) from jsonb_object_keys(island_ids)) <> jsonb_array_length(islands) then
    return false;
  end if;

  if exists (
    select from jsonb_array_elements(p_board -> 'nodes') as item(node)
    cross join lateral (
      select case when jsonb_typeof(item.node) = 'object'
        then item.node - array['id', 'kind', 'x', 'y', 'islandId', 'hue']
      end as fields
    ) as card
    where not coalesce(
      jsonb_typeof(item.node -> 'id') = 'number'
      and (item.node ->> 'id') ~ '^[0-9]{1,16}$'
      and item.node @@ 'strict $.id < 9007199254740991'
      and not (island_ids ? (item.node ->> 'id'))
      and item.node @@ 'strict $.x >= -10000000 && $.x <= 10000000 && $.y >= -10000000 && $.y <= 10000000'
      and coalesce(jsonb_typeof(item.node -> 'hue'), 'null') in ('number', 'null')
      and (
        coalesce(jsonb_typeof(item.node -> 'islandId'), 'null') = 'null'
        or (jsonb_typeof(item.node -> 'islandId') = 'string' and island_ids ? (item.node ->> 'islandId'))
      )
      and case
        when item.node ->> 'kind' in ('note', 'question') then
          card.fields - array['text', 'requestId'] = '{}'
          and app.is_text(card.fields -> 'text', 100000)
          and (card.fields ->> 'text') ~ '\S'
          and (not card.fields ? 'requestId' or app.is_identifier(card.fields -> 'requestId'))
        when item.node ->> 'kind' = 'draft' then
          card.fields - array['accountDraftId'] = '{}'
          and jsonb_typeof(card.fields -> 'accountDraftId') = 'string'
        when item.node ->> 'kind' in ('guide', 'map') then
          card.fields - array[
            'slug', 'variant', 'path', 'node', 'focus', 'view', 'route', 'planet', 'island',
            'local', 'edition', 'title', 'author', 'summary'
          ] = '{}'
          and app.is_identifier(card.fields -> 'slug')
          and card.fields ? 'title'
          and not exists (
            select from jsonb_each(card.fields) as field(key, value)
            where not app.is_text(field.value, case field.key
              when 'title' then 1000
              when 'summary' then 10000
              else 256
            end)
          )
        when item.node ->> 'kind' in ('link', 'document', 'video') then
          card.fields - array['url', 'text'] = '{}'
          and app.is_text(card.fields -> 'text', 100000)
          and app.is_text(card.fields -> 'url', 8192)
          and octet_length(card.fields ->> 'url') <= 8192
          and (card.fields ->> 'url') ~* '^https?://[^/?#@\\\s]+([/?#][^\\\s]*)?$'
        else false
      end,
      false
    )
  ) then
    return false;
  end if;

  select coalesce(jsonb_object_agg(item.node ->> 'id', true), '{}') into node_ids
  from jsonb_array_elements(p_board -> 'nodes') as item(node);
  if (select count(*) from jsonb_object_keys(node_ids)) <> jsonb_array_length(p_board -> 'nodes') then
    return false;
  end if;

  if exists (
    select from jsonb_array_elements(p_board -> 'links') as item(link)
    where case when jsonb_typeof(item.link) = 'object' then not coalesce(
      item.link - array['from', 'to', 'kind', 'label'] = '{}'
      and jsonb_typeof(item.link -> 'from') = 'number'
      and jsonb_typeof(item.link -> 'to') = 'number'
      and item.link -> 'from' <> item.link -> 'to'
      and node_ids ? (item.link ->> 'from')
      and node_ids ? (item.link ->> 'to')
      and item.link ->> 'kind' in ('order', 'related')
      and (
        coalesce(jsonb_typeof(item.link -> 'label'), 'null') = 'null'
        or app.is_text(item.link -> 'label', 60)
      ),
      false
    ) else true end
  ) then
    return false;
  end if;

  return coalesce(jsonb_typeof(p_board -> 'active'), 'null') = 'null'
    or (jsonb_typeof(p_board -> 'active') = 'number' and node_ids ? (p_board ->> 'active'));
end;
$$;

revoke all on function app.valid_board(jsonb) from public, anon, authenticated, service_role;

create function app_api.my_boards()
returns table (id uuid, name text, node_count integer, version integer, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select b.id, b.name, jsonb_array_length(b.board -> 'nodes'), b.version, b.updated_at
  from app.boards b
  where b.owner_id = (select app.reader_id())
  order by b.updated_at desc, b.id;
$$;

revoke all on function app_api.my_boards() from public, anon, authenticated, service_role;

grant execute on function app_api.my_boards() to authenticated;

create function app_api.my_board(p_id uuid)
returns table (id uuid, name text, board jsonb, version integer, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select b.id, b.name, b.board, b.version, b.updated_at
  from app.boards b
  where b.id = p_id and b.owner_id = (select app.reader_id());
$$;

revoke all on function app_api.my_board(uuid) from public, anon, authenticated, service_role;

grant execute on function app_api.my_board(uuid) to authenticated;

-- Version 0 creates the map under the caller's ID, so a repeated request cannot make a
-- second copy. For an existing map, a null name or board keeps the saved value.
create function app_api.save_board(
  p_id uuid,
  p_version integer,
  p_name text default null,
  p_board jsonb default null
)
returns table (id uuid, name text, node_count integer, version integer, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  new_name text := btrim(p_name, E' \t\r\n');
  current_version integer;
begin
  if p_version is distinct from 0 then
    select b.version into current_version
    from app.boards b
    where b.id = p_id and b.owner_id = actor
    for update;
    if not found then
      raise sqlstate 'PT404' using message = 'This map is not in your account.';
    end if;
    if current_version is distinct from p_version then
      raise sqlstate 'PT409' using message = 'This map changed. Reload it before saving.';
    end if;
  end if;

  if (p_name is null and p_board is null)
    or (p_version = 0 and (p_name is null or p_board is null)) then
    raise invalid_parameter_value using message = 'A map needs a name and a board.';
  end if;
  if char_length(new_name) not between 1 and 100 then
    raise invalid_parameter_value using message = 'Use 1 to 100 characters for the map name.';
  end if;

  if p_board is not null then
    -- Clients send at most 2 MiB. The text form of jsonb adds spaces.
    if octet_length(p_board::text) > 3145728 then
      raise invalid_parameter_value using message = 'This map is too large.';
    end if;
    if not app.valid_board(p_board) then
      raise invalid_parameter_value using message = 'This map contains an invalid card or link.';
    end if;
    -- Use one answer for a missing draft and for another person's draft.
    if exists (
      select from jsonb_array_elements(p_board -> 'nodes') as item(node)
      where item.node ? 'accountDraftId' and not exists (
        select from app.guide_drafts d
        where d.owner_id = actor and d.id::text = lower(item.node ->> 'accountDraftId')
      )
    ) then
      raise invalid_parameter_value using message = 'A draft on this map is not in your account.';
    end if;
  end if;

  if p_version = 0 then
    return query
      insert into app.boards as b (id, owner_id, name, board)
      values (p_id, actor, new_name, p_board)
      on conflict do nothing
      returning b.id, b.name, jsonb_array_length(b.board -> 'nodes'), b.version, b.updated_at;
    if not found then
      raise sqlstate 'PT409' using message = 'This map was already saved. Reload your maps.';
    end if;
  else
    return query
      update app.boards as b
      set name = coalesce(new_name, b.name),
          board = coalesce(p_board, b.board),
          version = b.version + 1,
          updated_at = clock_timestamp()
      where b.id = p_id and b.owner_id = actor
      returning b.id, b.name, jsonb_array_length(b.board -> 'nodes'), b.version, b.updated_at;
  end if;
end;
$$;

revoke all on function app_api.save_board(uuid, integer, text, jsonb)
from public, anon, authenticated, service_role;

grant execute on function app_api.save_board(uuid, integer, text, jsonb) to authenticated;

-- A restricted account can still delete its own maps.
create function app_api.delete_board(p_id uuid, p_version integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from app.boards b
  where b.id = p_id and b.owner_id = (select app.reader_id()) and b.version = p_version;
  if found then
    return;
  end if;

  if exists (select from app.boards b where b.id = p_id and b.owner_id = (select app.reader_id())) then
    raise sqlstate 'PT409' using message = 'This map changed. Reload it before deleting.';
  end if;
  raise sqlstate 'PT404' using message = 'This map is not in your account.';
end;
$$;

revoke all on function app_api.delete_board(uuid, integer) from public, anon, authenticated, service_role;

grant execute on function app_api.delete_board(uuid, integer) to authenticated;

-- A family follows the default, a variation follows its teacher, and an edition stays pinned.
-- Without a readable edition, warnings cover every edition that the stored label may name.
create function app.guide_place(
  p_kind app.place_kind,
  p_family_id uuid,
  p_variation_id uuid,
  p_edition_id uuid
)
returns table (
  available boolean,
  slug text,
  variant text,
  title text,
  byline text,
  warnings text[]
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    f.state = 'published' and case when p_kind = 'family' then exists (
      select from app.guide_variations choice
      join app.guide_editions shown on shown.variation_id = choice.id
        and shown.id in (choice.approved_edition_id, choice.community_edition_id)
      where choice.family_id = f.id and choice.state = 'published' and shown.access = 'available'
    ) else e.id is not null end,
    f.slug,
    case when p_kind <> 'family' then v.slug end,
    e.title,
    case when e.id is not null then app.credit_label(e.credit_id) end,
    array(
      select d.slug from app.disclaimers d
      where exists (
        select from app.variation_disclaimers vd
        join app.guide_variations warned on warned.id = vd.variation_id
        where vd.disclaimer_id = d.id and warned.family_id = f.id
          and (warned.id = v.id or (e.id is null and (p_kind = 'family' or v.id is null)))
      ) or exists (
        select from app.edition_disclaimers ed
        join app.guide_editions warned on warned.id = ed.edition_id
        join app.guide_variations owned on owned.id = warned.variation_id
        where ed.disclaimer_id = d.id and owned.family_id = f.id
          and (warned.id = e.id
            or (e.id is null and (p_kind = 'family' or v.id is null or owned.id = v.id)))
      )
      order by d.slug
    )
  from app.guide_families f
  left join app.guide_variations v on v.family_id = f.id
    and v.id = case when p_kind = 'family' then f.canonical_variation_id else p_variation_id end
  left join app.guide_editions e on e.variation_id = v.id
    and e.id = case p_kind
      when 'family' then v.approved_edition_id
      when 'variation' then v.community_edition_id
      when 'edition' then p_edition_id
    end
    and f.state = 'published' and v.state = 'published' and e.access = 'available' and e.published_at is not null
  where f.id = p_family_id;
$$;

revoke all on function app.guide_place(app.place_kind, uuid, uuid, uuid)
from public, anon, authenticated, service_role;

-- A page sends a public reference with its place on a map, never a record from
-- the device. A new field must be added here before a page can save it.
create function app.valid_reference(p_item jsonb)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if jsonb_typeof(p_item) is distinct from 'object'
    or not p_item ?& array['kind', 'slug', 'title'] then
    return false;
  end if;

  if exists (
    select from jsonb_each(p_item) as field(name, value)
    where not coalesce(case
      when field.name = 'kind' then field.value in ('"guide"', '"map"')
      when field.name in ('slug', 'variant', 'path', 'route') then app.is_identifier(field.value)
      when field.name in ('title', 'author', 'node', 'planet', 'island') then
        app.is_text(field.value, 500)
        and (field.value #>> '{}') ~ '\S' and (field.value #>> '{}') !~ '[[:cntrl:]]'
      when field.name in ('local', 'focus') then field.value = '"1"'
      when field.name = 'view' then field.value in ('"list"', '"overview"')
      when field.name = 'edition' then jsonb_typeof(field.value) = 'string'
        and pg_input_is_valid(field.value #>> '{}', 'uuid')
    end, false)
  ) then
    return false;
  end if;

  return not (
    (p_item ? 'island' and not p_item ? 'planet')
    or (p_item ? 'planet' and (p_item ->> 'kind' <> 'map' or p_item ->> 'slug' <> 'world'))
    or (p_item ? 'local' and p_item ->> 'kind' = 'map')
    or (p_item ? 'local' and not p_item ?| array['variant', 'edition'])
    or (p_item ? 'edition' and (
      not p_item ? 'local' or p_item ? 'variant' or p_item ->> 'slug' <> p_item ->> 'edition'
    ))
  );
end;
$$;

revoke all on function app.valid_reference(jsonb) from public, anon, authenticated, service_role;

-- Finds what a reference names. The public catalogue can hold work that this
-- database does not, so such a reference keeps its own words. With local = 1 it
-- names this database, and then the work must exist. Private work is not found,
-- so the answer does not reveal it.
create function app.find_place(p_item jsonb)
returns table (
  target_kind app.place_kind, family_id uuid, variation_id uuid, edition_id uuid, path_id uuid,
  place jsonb, label text, byline_label text, locator jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  target record;
begin
  locator := jsonb_strip_nulls(p_item);
  if not app.valid_reference(locator) then
    raise check_violation using message = 'This reference is not valid.';
  end if;

  label := locator ->> 'title';
  byline_label := locator ->> 'author';
  place := locator - array['kind', 'slug', 'title', 'author', 'variant', 'local', 'edition'];

  if locator ->> 'kind' = 'map' then
    if locator ->> 'slug' = 'world' then
      target_kind := 'world';
      return next;
      return;
    end if;

    target_kind := 'path';
    select p.id, p.state = 'published' as available, r.title, null::text as slug,
      app.credit_label(p.creator_credit_id) as byline
    into target
    from app.paths p left join app.path_revisions r on r.id = p.current_revision_id
    where p.slug = locator ->> 'slug' and p.state <> 'draft';
    path_id := target.id;
  else
    if locator ? 'edition' then
      target_kind := 'edition';
      select e.id, v.id, v.family_id into edition_id, variation_id, family_id
      from app.guide_editions e join app.guide_variations v on v.id = e.variation_id
      where e.id = (locator ->> 'edition')::uuid and e.published_at is not null;
    else
      target_kind := case when locator ? 'variant' then 'variation' else 'family' end;
      select f.id into family_id from app.guide_families f
      where f.slug = locator ->> 'slug' and f.state <> 'draft';
      select v.id into variation_id from app.guide_variations v
      where v.family_id = find_place.family_id and v.slug = locator ->> 'variant' and v.state <> 'draft';
    end if;

    select g.* into target
    from app.guide_place(target_kind, family_id, variation_id, edition_id) g;
  end if;

  if (app.place_key(target_kind, family_id, variation_id, edition_id, path_id, locator))[1] = 'unresolved' then
    if locator ? 'local' then
      raise sqlstate 'PT404' using message = 'This guide is not available.';
    end if;
  elsif target.available then
    label := coalesce(target.title, target.slug, label);
    byline_label := target.byline;
  else
    raise sqlstate 'PT404' using message = 'This guide is not available.';
  end if;

  return next;
end;
$$;

revoke all on function app.find_place(jsonb) from public, anon, authenticated, service_role;

-- Consent and entries come from one snapshot, so the version matches the history shown.
-- An unavailable target cannot establish which warnings or credit apply to a cached label,
-- so the title is absent. "available" is null when the reference names public work that this
-- database does not hold: only the public catalogue can tell.
create function app_api.my_shelf(p_confirmed boolean default false)
returns table (enabled boolean, epoch bigint, version bigint, saved jsonb, history jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with reader as (
    select (select app.reader_id()) as id, coalesce(app.can_read_mature(p_confirmed), false) as mature
  ),
  places as (
    select false as recent, s.id, s.target_kind, s.family_id, s.variation_id, s.edition_id, s.path_id,
      s.place, s.label, s.byline_label, s.locator, s.place_key, s.saved_at as at
    from app.saved_places s
    where s.account_id = (select app.reader_id())
    union all
    select true, h.id, h.target_kind, h.family_id, h.variation_id, h.edition_id, h.path_id,
      h.place, h.label, h.byline_label, h.locator, h.place_key, h.visited_at
    from app.reading_history h
    where h.account_id = (select app.reader_id())
  ),
  shown as (
    select p.*, reader.mature, g.warnings, coalesce(m.slug, g.slug) as slug, g.variant,
      coalesce(r.title, g.title, g.slug) as title,
      case when p.path_id is null then g.byline else app.credit_label(m.creator_credit_id) end as byline,
      case
        when p.target_kind = 'world' then true
        when p.place_key[1] <> 'unresolved' then coalesce(m.state = 'published', g.available)
        when p.locator ->> 'local' = '1' then false
      end as available
    from places p
    cross join reader
    left join lateral app.guide_place(p.target_kind, p.family_id, p.variation_id, p.edition_id) g on true
    left join app.paths m on m.id = p.path_id
    left join app.path_revisions r on r.id = m.current_revision_id
  ),
  lists as (
    select s.recent, jsonb_agg(jsonb_build_object(
      'id', s.id,
      'at', floor(extract(epoch from s.at) * 1000)::bigint,
      'available', s.available,
      'item', jsonb_strip_nulls(s.locator || s.place || jsonb_build_object(
        'slug', coalesce(
          case when s.available and s.target_kind in ('family', 'variation', 'path') then s.slug end,
          s.locator ->> 'slug'
        ),
        'variant', coalesce(
          case when s.available and s.target_kind = 'variation' then s.variant end,
          s.locator ->> 'variant'
        ),
        'title', case
          when 'mature' = any(s.warnings) and not s.mature then null
          when s.available is null or s.target_kind = 'world' then s.label
          when s.available then coalesce(s.title, s.label)
        end,
        'author', case
          when s.available is null then s.byline_label
          when s.available then s.byline
        end
      ))
    ) order by s.at desc, s.id desc) as entries
    from shown s
    group by s.recent
  )
  select coalesce(p.enabled, false), coalesce(p.epoch, 0), coalesce(p.version, 0),
    coalesce((select l.entries from lists l where not l.recent), '[]'),
    coalesce((select l.entries from lists l where l.recent), '[]')
  from reader left join app.reading_preferences p on p.account_id = reader.id;
$$;

revoke all on function app_api.my_shelf(boolean) from public, anon, authenticated, service_role;

grant execute on function app_api.my_shelf(boolean) to authenticated;

create function app_api.save_place(p_item jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  saved bigint;
begin
  insert into app.saved_places (
    account_id, target_kind, family_id, variation_id, edition_id, path_id,
    place, label, byline_label, locator
  )
  select actor, f.* from app.find_place(p_item) f
  on conflict do nothing
  returning id into saved;
  if not found then
    raise sqlstate 'PT409' using message = 'This is already in your library.';
  end if;
  return saved;
end;
$$;

revoke all on function app_api.save_place(jsonb) from public, anon, authenticated, service_role;

grant execute on function app_api.save_place(jsonb) to authenticated;

-- A restricted account can still remove its own places.
create function app_api.remove_place(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from app.saved_places s where s.id = p_id and s.account_id = (select app.reader_id());
  if not found then
    raise sqlstate 'PT409' using message = 'Your library changed. Reload before trying again.';
  end if;
end;
$$;

revoke all on function app_api.remove_place(bigint) from public, anon, authenticated, service_role;

grant execute on function app_api.remove_place(bigint) to authenticated;

-- Epoch 0 means that the reader has not made a choice yet.
create function app_api.set_history_consent(p_enabled boolean, p_epoch bigint)
returns table (enabled boolean, epoch bigint, version bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
begin
  if p_epoch = 0 then
    return query
      insert into app.reading_preferences as p (account_id, enabled)
      values (actor, p_enabled)
      on conflict do nothing
      returning p.enabled, p.epoch, p.version;
  else
    return query
      update app.reading_preferences as p
      set enabled = p_enabled, epoch = p.epoch + 1
      where p.account_id = actor and p.epoch = p_epoch
      returning p.enabled, p.epoch, p.version;
  end if;
  if not found then
    raise sqlstate 'PT409' using message = 'Your history settings changed. Reload before trying again.';
  end if;
end;
$$;

revoke all on function app_api.set_history_consent(boolean, bigint)
from public, anon, authenticated, service_role;

grant execute on function app_api.set_history_consent(boolean, bigint) to authenticated;

-- The preference row is locked first. A visit and a clear therefore cannot cross.
create function app_api.record_visit(p_epoch bigint, p_item jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  saved_version bigint;
begin
  update app.reading_preferences p
  set version = p.version + 1
  where p.account_id = actor and p.enabled and p.epoch = p_epoch
  returning p.version into saved_version;
  if not found then
    raise sqlstate 'PT409' using message = 'Your history settings changed. This visit was not saved.';
  end if;

  if p_item ->> 'kind' is distinct from 'guide' then
    raise check_violation using message = 'History only keeps guides.';
  end if;

  insert into app.reading_history (
    account_id, target_kind, family_id, variation_id, edition_id, path_id,
    place, label, byline_label, locator
  )
  select actor, f.* from app.find_place(p_item) f
  on conflict (account_id, place_key) do update
    set place = excluded.place,
        label = excluded.label,
        byline_label = excluded.byline_label,
        locator = excluded.locator,
        visited_at = excluded.visited_at;

  delete from app.reading_history h
  where h.id in (
    select visit.id from app.reading_history visit
    where visit.account_id = actor
    order by visit.visited_at desc, visit.id desc
    offset 100
  );
  return saved_version;
end;
$$;

revoke all on function app_api.record_visit(bigint, jsonb) from public, anon, authenticated, service_role;

grant execute on function app_api.record_visit(bigint, jsonb) to authenticated;

-- A restricted account can still delete its own history, so this does not require an active one.
-- Without an ID it removes every entry. Both advance the epoch, so a late visit
-- from an open tab cannot put an entry back.
create function app_api.clear_history(p_version bigint, p_id bigint default null)
returns table (enabled boolean, epoch bigint, version bigint)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
    update app.reading_preferences as p
    set epoch = p.epoch + 1, version = p.version + 1
    where p.account_id = (select app.reader_id()) and p.version = p_version
    returning p.enabled, p.epoch, p.version;
  if not found then
    raise sqlstate 'PT409' using message = 'Your history changed. Reload before clearing it.';
  end if;

  delete from app.reading_history h
  where h.account_id = (select app.reader_id()) and (p_id is null or h.id = p_id);
  if p_id is not null and not found then
    raise sqlstate 'PT409' using message = 'Your history changed. Reload before clearing it.';
  end if;
end;
$$;

revoke all on function app_api.clear_history(bigint, bigint) from public, anon, authenticated, service_role;

grant execute on function app_api.clear_history(bigint, bigint) to authenticated;

-- Counts leave out purged work, because the public can no longer know of it.
create function app_api.my_profile()
returns table (
  username text, display_name text, bio text, created_at timestamptz, updated_at timestamptz,
  roles text[], community_guides bigint, contributions bigint, verifications bigint,
  upvotes bigint, downvotes bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.username, a.display_name, a.bio, a.created_at, a.updated_at,
    array(select r.role::text from app.account_roles r where r.account_id = a.id order by r.role::text),
    work.guides,
    work.editions + (
      select count(*) from app.path_revisions r where r.credit_id = c.id and r.status = 'published'
    ),
    (select count(*) from app.edition_verifications v where v.verifier_credit_id = c.id),
    votes.up, votes.down
  from app.accounts a
  join app.credits c on c.account_id = a.id
  cross join lateral (
    select count(distinct e.variation_id) filter (where e.origin = 'community') as guides,
      count(*) as editions
    from app.guide_editions e
    where e.credit_id = c.id and e.published_at is not null and e.access <> 'purged'
  ) work
  cross join lateral (
    select count(*) filter (where v.direction = 'up') as up,
      count(*) filter (where v.direction = 'down') as down
    from app.votes v join app.guide_variations g on g.id = v.variation_id
    where g.credit_id = c.id
  ) votes
  where a.id = (select app.reader_id());
$$;

revoke all on function app_api.my_profile() from public, anon, authenticated, service_role;

grant execute on function app_api.my_profile() to authenticated;

-- One row more than a page, so the caller knows whether another page exists.
-- Only the current edition has a guide link; an older one opens nothing by its slug.
create function app_api.my_activity(
  p_before timestamptz default null,
  p_id uuid default null,
  p_kind text default null
)
returns table (
  at timestamptz, id uuid, kind text, title text, status text, base_slug text, variant text
)
language sql
stable
security definer
set search_path = ''
as $$
  with credit as (
    select c.id from app.credits c where c.account_id = (select app.reader_id())
  ),
  activity as (
    select d.updated_at as at, d.id, 'guide' as kind, d.title, 'draft' as status,
      null::text as base_slug, null::text as variant
    from app.guide_drafts d where d.owner_id = (select app.reader_id())
    union all
    select coalesce(case when e.origin <> 'community' then e.approved_at end, e.published_at, e.created_at),
      e.id, case when e.origin = 'community' then 'edition' else 'guide' end, e.title,
      case
        when e.access = 'withdrawn' then 'withdrawn'
        when e.published_at is null then coalesce((
          select r.status::text from app.review_cases r
          where r.edition_id = e.id order by r.created_at desc, r.id limit 1
        ), 'submitted')
        when e.origin = 'community' and exists (
          select from app.edition_verifications n where n.edition_id = e.id
        ) then 'verified'
        else 'published'
      end,
      case when current.shown then f.slug end, case when current.shown then v.slug end
    from app.guide_editions e
    join credit on credit.id = e.credit_id
    join app.guide_variations v on v.id = e.variation_id
    join app.guide_families f on f.id = v.family_id
    cross join lateral (
      select e.id in (v.approved_edition_id, v.community_edition_id)
        and v.state = 'published' and f.state = 'published' as shown
    ) current
    where e.access <> 'purged'
    union all
    select coalesce(r.published_at, r.updated_at), r.id, 'objective', r.title, r.status::text, null, null
    from app.path_revisions r join credit on credit.id = r.credit_id
    union all
    select b.updated_at, b.id, 'map', b.name, 'private', null, null
    from app.boards b where b.owner_id = (select app.reader_id())
    union all
    select n.verified_at, e.id, 'verification', e.title, 'verified', null, null
    from app.edition_verifications n
    join credit on credit.id = n.verifier_credit_id
    join app.guide_editions e on e.id = n.edition_id
    where e.access <> 'purged'
  )
  select a.at, a.id, a.kind, a.title, a.status, a.base_slug, a.variant
  from activity a
  where p_before is null or (a.at, a.id, a.kind) < (p_before, p_id, p_kind)
  order by a.at desc, a.id desc, a.kind desc
  limit 21;
$$;

revoke all on function app_api.my_activity(timestamptz, uuid, text) from public, anon, authenticated, service_role;

grant execute on function app_api.my_activity(timestamptz, uuid, text) to authenticated;

-- A private draft must not stop a requester from deleting an unanswered request.
alter table app.guide_drafts
  add constraint guide_drafts_answers_request_fkey
  foreign key (answers_request_id)
  references app.requests (id) on delete set null;

alter table app.pointer_events
  add constraint pointer_events_case_fkey
  foreign key (case_id)
  references app.review_cases (id);

create type app.link_namespace as enum ('family', 'variation', 'edition', 'path', 'path_revision', 'subject', 'community');

create type app.link_target as enum ('family', 'variation', 'edition', 'path', 'path_revision', 'subject');

create table app.link_aliases (
  namespace app.link_namespace not null,
  locator text not null check (locator <> ''),
  target_kind app.link_target not null,
  target_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (namespace, locator)
);

create index link_aliases_target on app.link_aliases (target_kind, target_id);

-- A mature edition shows its title and credit, never its summary. An author is
-- the username of an account and opens its profile. Work without an account has
-- a byline instead, so a new person with that name never receives it.
create view app.public_editions as
select
  e.id, e.variation_id, e.family_id, e.family_slug, e.variation_slug,
  e.credit_id, e.title, e.word_count, e.created_at, e.published_at, e.approved_at, gate.mature,
  case when not gate.mature then e.summary end as summary,
  case when not gate.mature then e.change_summary end as change_summary,
  case when c.withheld_at is null then a.username end as author,
  case when c.withheld_at is null and a.id is null then coalesce(c.byline, 'Former author') end as byline,
  e.has_approval, e.is_default, e.is_shown, e.is_latest
from app.open_editions e
left join app.credits c on c.id = e.credit_id
left join app.accounts a on a.id = c.account_id
cross join lateral (
  select exists (
    select from app.variation_disclaimers w join app.disclaimers d on d.id = w.disclaimer_id
    where w.variation_id = e.variation_id and d.slug = 'mature'
  ) or exists (
    select from app.edition_disclaimers w join app.disclaimers d on d.id = w.disclaimer_id
    where w.edition_id = e.id and d.slug = 'mature'
  ) as mature
  offset 0
) gate;

-- A Community edition can carry a subject by name only. The prefix keeps that
-- name apart from the slug of a real subject.
create view app.public_tags as
select
  t.edition_id, t.position, s.id as subject_id,
  coalesce(s.slug, 'name:' || lower(btrim(t.label))) as slug,
  coalesce(s.name, btrim(t.label)) as name
from app.edition_subjects t
left join app.subjects s on s.id = t.subject_id
where s.status = 'published' or btrim(t.label) <> '';

-- Names the images that the text refers to. The bytes have a route of their
-- own, so a text never carries them.
create function app.edition_image_names(p_edition_id uuid)
returns text[]
language sql
stable
security invoker
set search_path = ''
as $$
  select array(
    select i.placeholder from app.edition_assets i
    where i.edition_id = p_edition_id and i.placeholder is not null
    order by i.placeholder
  );
$$;

revoke all on function app.edition_image_names(uuid) from public, anon, authenticated, service_role;

create function app.edition_warnings(p_edition_id uuid)
returns text[]
language sql
stable
security invoker
set search_path = ''
as $$
  select w.warnings from app.guide_editions e
  cross join lateral app.edition_warnings(e.variation_id, e.id) w
  where e.id = p_edition_id;
$$;

revoke all on function app.edition_warnings(uuid) from public, anon, authenticated, service_role;

-- An edition for a version stays the answer after the draft is edited or deleted.
create function app.published_edition(p_actor uuid, p_id uuid, p_version bigint)
returns uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select e.id from app.guide_editions e
  join app.credits c on c.id = e.credit_id
  where e.source_draft_id = p_id and e.source_draft_version = p_version and c.account_id = p_actor;
$$;

revoke all on function app.published_edition(uuid, uuid, bigint) from public, anon, authenticated, service_role;

-- Locks everything that a publication reads, and returns its exact public
-- result. A preview and the publication after it must find the same digest.
create function app.prepare_publication(
  p_actor uuid,
  p_id uuid,
  p_version bigint,
  out article jsonb,
  out is_fork boolean,
  out base_id uuid,
  out number integer,
  out request jsonb,
  out digest bytea
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  draft app.guide_drafts;
  family app.guide_families;
  variation app.guide_variations;
begin
  select * into draft from app.guide_drafts d where d.id = p_id and d.owner_id = p_actor;
  if not found then
    raise sqlstate 'PT404' using message = 'This draft is not available.';
  end if;
  if draft.version is distinct from p_version then
    raise sqlstate 'PT409' using message = 'This draft changed. Reload before publishing.';
  end if;

  select f.* into strict family from app.guide_families f
    join app.guide_variations v on v.family_id = f.id
    where v.id = draft.variation_id
    for update of f;
  select v.* into strict variation from app.guide_variations v where v.id = draft.variation_id for update;
  perform 1 from app.guide_drafts d where d.id = p_id for update;

  -- Work by another teacher never changes. The writer gets a new explanation.
  is_fork := not exists (
    select from app.credits c where c.id = variation.credit_id and c.account_id = p_actor
  );
  base_id := case when not is_fork then variation.community_edition_id end;
  number := case when is_fork then 1 else variation.last_number + 1 end;

  if family.state = 'withdrawn' or (variation.state = 'withdrawn' and not is_fork) then
    raise check_violation using message = 'This guide was withdrawn.';
  end if;

  if coalesce(draft.title, '') !~ '[^[:space:]]' or coalesce(draft.body, '') !~ '[^[:space:]]' then
    raise check_violation using message = 'Add a title and guide text before publishing.';
  end if;

  -- Not every way to read a guide shows its warnings yet. A new edition cannot
  -- drop the warnings of the explanation that it continues.
  if exists (select from app.draft_disclaimers w where w.draft_id = p_id)
    or exists (select from app.variation_disclaimers w where w.variation_id = variation.id)
    or exists (
      select from app.edition_disclaimers w
      where w.edition_id in (draft.base_edition_id, variation.community_edition_id, variation.approved_edition_id)
    ) then
    raise check_violation using message = 'A guide with warnings cannot be published here yet.';
  end if;

  if exists (
    select from regexp_matches(draft.body, '\[(image-[0-9]{1,10}-[0-9]{1,10})\]', 'gi') used(name)
    where not exists (
      select from app.draft_assets a where a.draft_id = p_id and a.placeholder = lower(used.name[1])
    )
  ) then
    raise check_violation using message = 'An image of this guide is missing.';
  end if;

  if exists (
    select from regexp_matches(draft.body, '/community/\?edition=([0-9a-z-]*)', 'gi') cited(id)
    where not exists (
      select from app.public_editions e
      where e.id = case when pg_input_is_valid(cited.id[1], 'uuid') then cited.id[1]::uuid end
    )
  ) then
    raise check_violation using message = 'A cited edition is not public.';
  end if;

  -- Choosing an answer locks the same row.
  select jsonb_build_array(q.id, q.title) into request from app.requests q
    where q.id = draft.answers_request_id and q.chosen_edition_id is null and q.official_family_id is null
    for update;

  article := jsonb_build_object(
    'title', draft.title,
    'author', (select a.username from app.accounts a where a.id = p_actor),
    'byline', null,
    'summary', coalesce(draft.summary, ''),
    'subjects', (
      select coalesce(jsonb_agg(coalesce(s.name, btrim(t.label)) order by t.position), '[]')
      from app.draft_subjects t
      left join app.subjects s on s.id = t.subject_id and s.status = 'published'
      where t.draft_id = p_id and (s.id is not null or btrim(t.label) <> '')
    ),
    'warnings', '[]'::jsonb,
    'format', 'markdown',
    'body', draft.body,
    'images', (
      select coalesce(jsonb_agg(a.placeholder order by a.placeholder), '[]')
      from app.draft_assets a
      where a.draft_id = p_id and position('[' || a.placeholder || ']' in lower(draft.body)) > 0
    )
  );
  digest := sha256(convert_to(jsonb_build_array(article, request)::text, 'UTF8'));
end;
$$;

revoke all on function app.prepare_publication(uuid, uuid, bigint) from public, anon, authenticated, service_role;

-- One preview at a time can be confirmed, for 30 minutes. A version that is
-- already public answers with its edition.
create function app_api.preview_draft(p_id uuid, p_version bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  published uuid := app.published_edition(actor, p_id, p_version);
  result record;
  confirmation uuid;
begin
  if published is not null then
    return jsonb_build_object('published', published);
  end if;

  select * into result from app.prepare_publication(actor, p_id, p_version);

  delete from app.publication_confirmations c where c.draft_id = p_id;
  insert into app.publication_confirmations (draft_id, draft_version, base_edition_id, result_digest)
    values (p_id, p_version, result.base_id, result.digest)
    returning id into confirmation;

  return jsonb_build_object(
    'article', result.article, 'number', result.number, 'previous_edition', result.base_id,
    'previous_number', (select e.number from app.guide_editions e where e.id = result.base_id),
    'request', result.request, 'confirmation', confirmation
  );
end;
$$;

revoke all on function app_api.preview_draft(uuid, bigint) from public, anon, authenticated, service_role;

grant execute on function app_api.preview_draft(uuid, bigint) to authenticated;

-- An address comes from the title, as in the import. Without a topic this names
-- a topic, and an old public address is never given away again.
create function app.free_slug(p_title text, p_family_id uuid default null)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  stem text := btrim(lower(regexp_replace(p_title, '[^a-zA-Z0-9]+', '-', 'g')), '-');
  address text;
  suffix integer := 1;
begin
  -- A saved place or a private map accepts at most 256 characters.
  stem := coalesce(nullif(rtrim(left(stem, 200), '-'), ''), 'guide');
  address := stem;

  if p_family_id is null then
    perform pg_advisory_xact_lock(hashtextextended('app.guide_families.slug', 0));
  end if;

  while case
    when p_family_id is null then
      exists (select from app.guide_families f where f.slug = address)
      or exists (select from app.link_aliases l where l.namespace = 'family' and l.locator = address)
    else exists (
      select from app.guide_variations v where v.family_id = p_family_id and v.slug = address
    )
  end loop
    suffix := suffix + 1;
    address := stem || '-' || suffix;
  end loop;

  return address;
end;
$$;

revoke all on function app.free_slug(text, uuid) from public, anon, authenticated, service_role;

-- A publication goes live at once. It never moves the approved edition or the
-- default explanation.
create function app_api.publish_draft(
  p_id uuid,
  p_version bigint,
  p_confirmation uuid,
  p_public_for_all boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  edition uuid := app.published_edition(actor, p_id, p_version);
  result record;
  draft app.guide_drafts;
  family uuid;
  variation uuid;
  author uuid;
  teacher uuid;
  own_topic uuid;
begin
  if p_public_for_all is not true then
    raise check_violation using message = 'Confirm that everyone can read this edition.';
  end if;

  if edition is not null then
    return edition;
  end if;

  -- The teachers of this topic can get a notice. A deletion locks its account
  -- first, so take them before the topic.
  perform 1 from app.guide_drafts d
  join app.guide_variations v on v.id = d.variation_id
  join app.guide_families f on f.id = v.family_id
  join app.guide_variations t on t.id in (v.id, f.canonical_variation_id)
  join app.credits c on c.id = t.credit_id
  join app.accounts a on a.id = c.account_id
  where d.id = p_id and d.owner_id = actor
  order by a.id
  for key share of a;

  select * into result from app.prepare_publication(actor, p_id, p_version);

  delete from app.publication_confirmations c
    where c.id = p_confirmation and c.draft_id = p_id and c.draft_version = p_version
      and c.base_edition_id is not distinct from result.base_id
      and c.result_digest = result.digest and c.expires_at > clock_timestamp();
  if not found then
    -- The writer saw another public text beside this one, so the page must show
    -- the new one before it asks again.
    if exists (
      select from app.publication_confirmations c
      where c.id = p_confirmation and c.draft_id = p_id and c.draft_version = p_version
        and c.base_edition_id is distinct from result.base_id and c.expires_at > clock_timestamp()
    ) then
      raise sqlstate 'PT412' using message = 'The public guide changed. Compare both texts before publishing.';
    end if;

    raise sqlstate 'PT409' using message = 'Preview this draft again before publishing.';
  end if;

  select * into strict draft from app.guide_drafts d where d.id = p_id;
  select v.id, v.family_id into strict variation, family
    from app.guide_variations v where v.id = draft.variation_id;
  select c.id into strict author from app.credits c where c.account_id = actor;

  if result.is_fork then
    -- An official topic has one explanation, so this guide starts its own topic.
    insert into app.guide_families (knowledge_type, is_official)
      select f.knowledge_type, exists (
        select from app.account_roles r where r.account_id = actor and r.role = 'official'
      )
      from app.guide_families f where f.id = family and f.is_official
      returning id into own_topic;
    family := coalesce(own_topic, family);

    insert into app.guide_variations (family_id, credit_id, derived_from_variation_id)
      values (family, author, variation)
      returning id into variation;
  end if;

  insert into app.guide_editions (
    variation_id, number, credit_id, title, summary, change_summary, word_count, origin,
    parent_edition_id, restored_from_edition_id, source_draft_id, source_draft_version, published_at
  )
  values (
    variation, result.number, author, draft.title, draft.summary, draft.change_summary,
    regexp_count(draft.body, '\S+'), 'community',
    coalesce(result.base_id, draft.base_edition_id), draft.restored_from_edition_id, p_id, p_version, now()
  )
  returning id into edition;
  insert into app.edition_contents (edition_id, format, body) values (edition, 'markdown', draft.body);
  insert into app.edition_subjects (edition_id, position, subject_id, label)
    select edition, t.position, s.id, case when s.id is null then t.label end
    from app.draft_subjects t
    left join app.subjects s on s.id = t.subject_id and s.status = 'published'
    where t.draft_id = p_id and (s.id is not null or btrim(t.label) <> '');
  -- An older draft can hold images without a name. Its text has their address.
  insert into app.edition_assets (edition_id, asset_id, placeholder)
    select edition, a.asset_id, a.placeholder
    from app.draft_assets a
    where a.draft_id = p_id and (a.placeholder is null or result.article -> 'images' ? a.placeholder);

  update app.guide_families f
    set state = 'published', slug = coalesce(f.slug, app.free_slug(draft.title)), updated_at = now()
    where f.id = family and f.state = 'draft';
  update app.guide_variations v
    set state = 'published', slug = coalesce(v.slug, app.free_slug(draft.title, family)),
      community_edition_id = edition, last_number = result.number, updated_at = now()
    where v.id = variation;
  insert into app.pointer_events (pointer, family_id, variation_id, from_id, to_id, cause, actor_credit_id, occurred_at)
    values (
      'community', family, variation, result.base_id, edition,
      case when draft.restored_from_edition_id is null then 'publish' else 'restore' end::app.pointer_cause,
      author, now()
    );

  -- The version stays, so a repeated request finds this edition.
  update app.guide_drafts d
    set variation_id = variation, base_edition_id = edition, restored_from_edition_id = null
    where d.id = p_id;

  if result.request is not null then
    insert into app.request_answers (request_id, edition_id, answered_at)
      values ((result.request ->> 0)::uuid, edition, now());
  end if;

  if result.is_fork and own_topic is null then
    select c.account_id into teacher from app.guide_families f
      join app.guide_variations v on v.id = f.canonical_variation_id
      join app.credits c on c.id = v.credit_id
      where f.id = family;

    if teacher is not null then
      perform app.notify(
        teacher, 'variant_created', author, jsonb_build_object('guide_id', variation), null
      );
    end if;
  end if;

  return edition;
end;
$$;

revoke all on function app_api.publish_draft(uuid, bigint, uuid, boolean) from public, anon, authenticated, service_role;

grant execute on function app_api.publish_draft(uuid, bigint, uuid, boolean) to authenticated;

-- Newest first, 24 guides on a page. A teacher's page follows the live username.
create function app_api.community(p_author text default null, p_page integer default 1)
returns json
language sql
stable
security definer
set search_path = ''
as $$
  with page as (
    select e.*, row_number() over (order by e.published_at desc, e.variation_id) as place
    from app.public_editions e
    where e.is_latest and (p_author is null or lower(e.author) = lower(p_author))
    order by e.published_at desc, e.variation_id
    limit 25 offset (greatest(p_page, 1) - 1)::bigint * 24
  )
  select json_build_object(
    'guides', coalesce(json_agg(json_build_object(
      'id', p.id,
      'number', e.number,
      'title', coalesce(p.title, 'Untitled guide'),
      'author', p.author,
      'byline', p.byline,
      'summary', coalesce(p.summary, ''),
      'subjects', array(select t.name from app.public_tags t where t.edition_id = p.id order by t.position),
      'mature', p.mature,
      'published_at', p.published_at,
      'verified_at', c.verified_at
    ) order by p.place) filter (where p.place <= greatest(p_page, 1)::bigint * 24), '[]'),
    'more', count(*) > 24
  )
  from page p
  join app.guide_editions e on e.id = p.id
  left join app.edition_verifications c on c.edition_id = p.id;
$$;

revoke all on function app_api.community(text, integer) from public, anon, authenticated, service_role;

grant execute on function app_api.community(text, integer) to anon, authenticated;

-- Every Community guide in the shape of the catalogue file, so the same screens
-- can show it. One document, because a list of rows would stop at the row limit
-- of the Data API. Everyone gets the same file, so it never asks who the reader is.
create function app_api.community_file()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  with guides as materialized (
    select p.id, p.variation_id, p.title, p.summary, p.author, p.byline, p.mature, p.published_at
    from app.public_editions p
    where p.is_latest
  )
  select json_build_object(
    'guides', (
      select coalesce(json_agg(json_build_object(
        'slug', p.id,
        'title', coalesce(p.title, 'Untitled guide'),
        'summary', coalesce(p.summary, ''),
        'author', p.author,
        'byline', p.byline,
        'mature', p.mature,
        'created_at', p.published_at,
        -- Two names that differ only in case are one subject.
        'tags', (
          select coalesce(json_agg(json_build_object('slug', s.slug, 'name', s.name) order by s.position), '[]')
          from (
            select t.slug, min(t.name) as name, min(t.position) as position
            from app.public_tags t where t.edition_id = p.id group by t.slug
          ) s
        ),
        'edition', p.id,
        'number', e.number,
        'verified_at', c.verified_at
      ) order by p.published_at desc, p.variation_id), '[]')
      from guides p
      join app.guide_editions e on e.id = p.id
      left join app.edition_verifications c on c.edition_id = p.id
    ),
    'objectives', '[]'::json,
    'subjects', (
      select coalesce(json_agg(json_build_object(
        'slug', s.slug, 'name', s.name, 'guides_total', s.guides, 'objectives_total', 0
      ) order by s.name collate "und-x-icu", s.slug), '[]')
      from (
        select t.slug, min(t.name) as name, count(distinct t.edition_id) as guides
        from guides g join app.public_tags t on t.edition_id = g.id
        group by t.slug
      ) s
    ),
    'paths', '{}'::json,
    'requests', null
  );
$$;

revoke all on function app_api.community_file() from public, anon, authenticated, service_role;

grant execute on function app_api.community_file() to anon, authenticated;

-- Says why a reader cannot open mature text, so the page can offer the next step.
create function app.mature_access(p_confirmed boolean)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when app.can_read_mature(p_confirmed) then 'allowed'
    when a.id is null then 'sign_in_required'
    when a.status <> 'active' then 'inactive'
    when p.date_of_birth is null then 'date_of_birth_required'
    when app.can_read_mature(true) then 'confirmation_required'
    else 'underage'
  end
  from (select (select app.reader_id()) as id) reader
  left join app.accounts a on a.id = reader.id
  left join app.account_private p on p.account_id = a.id;
$$;

revoke all on function app.mature_access(boolean) from public, anon, authenticated, service_role;

-- A link to an edition stays on that edition. Without access, the answer keeps
-- the title, the credit and the warnings only.
create function app_api.community_edition(p_id uuid, p_confirmed boolean default false)
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select json_build_object(
    'access', gate.access,
    'article', json_build_object(
      'title', coalesce(p.title, 'Untitled guide'),
      'author', p.author,
      'byline', p.byline,
      'subjects', array(select t.name from app.public_tags t where t.edition_id = p.id order by t.position),
      'warnings', app.edition_warnings(p.id),
      'summary', case when gate.access = 'allowed' then coalesce(e.summary, '') end,
      'format', c.format,
      'body', c.body,
      'images', app.edition_image_names(c.edition_id)
    ),
    'history', (
      select json_agg(json_build_object(
        'id', h.id, 'number', h.number, 'published_at', h.published_at, 'verified_at', v.verified_at
      ) order by h.number desc)
      from app.guide_editions h
      left join app.edition_verifications v on v.edition_id = h.id
      where h.variation_id = p.variation_id and h.published_at is not null and h.access = 'available'
    )
  )
  from app.public_editions p
  join app.guide_editions e on e.id = p.id
  cross join lateral (
    select case when p.mature then app.mature_access(p_confirmed) else 'allowed' end as access
  ) gate
  left join app.edition_contents c on c.edition_id = p.id and gate.access = 'allowed'
  where p.id = p_id;
$$;

revoke all on function app_api.community_edition(uuid, boolean) from public, anon, authenticated, service_role;

grant execute on function app_api.community_edition(uuid, boolean) to anon, authenticated;

-- Names the stored object of one image: in the reader's own draft, or in an
-- edition that the reader can open.
-- Storage refuses the token of an ended session, even for a public image. Asking
-- for the reader first lets the Worker read it as a signed-out visitor.
create function app_api.guide_image(p_parent_id uuid, p_name text, p_confirmed boolean default false)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  reader uuid := app.reader_id();
begin
  return (
    select m.bucket || '/' || m.object_key
    from app.media_assets m
    where m.id = coalesce(
      (
        select a.asset_id from app.draft_assets a
        join app.guide_drafts d on d.id = a.draft_id and d.owner_id = reader
        where a.draft_id = p_parent_id and a.placeholder = p_name
      ),
      (
        select a.asset_id from app.edition_assets a
        join app.public_editions e on e.id = a.edition_id
        where a.edition_id = p_parent_id and a.placeholder = p_name
          and (not e.mature or app.can_read_mature(p_confirmed))
      )
    )
  );
end;
$$;

revoke all on function app_api.guide_image(uuid, text, boolean) from public, anon, authenticated, service_role;

grant execute on function app_api.guide_image(uuid, text, boolean) to anon, authenticated;

-- The first site stored every image as a public file, and its texts name the
-- address. The Worker asks here before it passes such a file on. An image that
-- only mature, withdrawn or purged work uses stays closed. Reading the texts
-- finds a use that the first site did not record, so it comes last.
create function app_api.public_image(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with image as materialized (
    select m.id, m.object_key from app.media_assets m
    join storage.objects o on o.bucket_id = m.bucket and o.name = m.object_key
    where m.bucket = 'media' and m.object_key = p_key
  ),
  draft as (
    select d.id, d.body from app.guide_drafts d
    where not exists (
      select from app.disclaimers w
      where w.slug = 'mature' and (
        exists (select from app.draft_disclaimers u where u.draft_id = d.id and u.disclaimer_id = w.id)
        or exists (
          select from app.variation_disclaimers u
          where u.variation_id = d.variation_id and u.disclaimer_id = w.id
        )
      )
    )
  )
  select case
    when not exists (select from image) then false
    when exists (
      select from image i
      join app.edition_assets a on a.asset_id = i.id
      join app.public_editions e on e.id = a.edition_id
      where not e.mature
    ) then true
    when exists (
      select from image i
      join app.draft_assets a on a.asset_id = i.id
      join draft d on d.id = a.draft_id
    ) then true
    else exists (
      select from image i
      join app.edition_contents t on strpos(t.body, i.object_key) > 0
      join app.public_editions e on e.id = t.edition_id
      where not e.mature
    ) or exists (
      select from image i join draft d on strpos(d.body, i.object_key) > 0
    )
  end;
$$;

revoke all on function app_api.public_image(text) from public, anon, authenticated, service_role;

grant execute on function app_api.public_image(text) to anon, authenticated;

create function app_api.verify_edition(p_id uuid, p_standards_checked boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  verifier uuid;
  author uuid;
begin
  if not exists (
    select from app.account_roles r where r.account_id = actor and r.role = 'verifier'
  ) then
    raise insufficient_privilege using message = 'Only verifiers can verify an edition.';
  end if;

  if p_standards_checked is not true then
    raise check_violation using message = 'Check the edition against the standards first.';
  end if;

  -- Nobody can vouch for a text that they may not open.
  if not exists (
    select from app.public_editions e
    where e.id = p_id and (not e.mature or app.can_read_mature(true))
  ) then
    raise sqlstate 'PT404' using message = 'This edition is not public.';
  end if;

  select e.credit_id into strict author from app.guide_editions e where e.id = p_id for update;
  select c.id into strict verifier from app.credits c where c.account_id = actor;

  if author = verifier then
    raise insufficient_privilege using message = 'An author cannot verify their own edition.';
  end if;

  insert into app.edition_verifications (edition_id, verifier_credit_id)
    values (p_id, verifier)
    on conflict do nothing;
  if not found then
    raise sqlstate 'PT409' using message = 'This edition is already verified.';
  end if;
end;
$$;

revoke all on function app_api.verify_edition(uuid, boolean) from public, anon, authenticated, service_role;

grant execute on function app_api.verify_edition(uuid, boolean) to authenticated;

-- The rest of this file up to the grants is the public catalogue. Its callers
-- have no account, so nothing here asks who the reader is.

-- A topic is public while at least one of its explanations can be opened.
create view app.public_families as
select f.*
from app.guide_families f
where f.state = 'published' and exists (
  select from app.guide_variations v
  where v.family_id = f.id and v.state = 'published'
    and (v.approved_edition_id is not null or v.community_edition_id is not null)
);

create view app.public_prerequisites as
select p.from_family_id, p.to_family_id
from app.prerequisite_edges p
join app.public_families before on before.id = p.from_family_id
join app.public_families after on after.id = p.to_family_id
where p.edge_type = 'prerequisite' and not p.is_suspended;

-- A path keeps the teacher that its author chose. A guide that cannot be
-- opened keeps its place on the path without a link or a title.
create view app.public_path_nodes as
select
  n.id, n.revision_id, n.family_id, n.variation_id, n.request_id, n.note,
  n.is_target, n.is_included, n.is_featured, n.target_position,
  e.family_slug as slug,
  case when not e.is_default then e.variation_slug end as variant_slug,
  case when n.family_id is null then n.title else e.title end as title,
  n.summary, e.word_count, e.id as edition_id, e.author, e.summary as guide_summary
from app.path_nodes n
left join app.public_editions e on e.variation_id = n.variation_id and e.is_shown;

-- PostgreSQL can only inline a function without its own settings. This one
-- runs for every guide of the catalogue and names no object.
create function app.reading_minutes(p_words bigint)
returns integer
language sql
immutable
security invoker
as $$
  select case when p_words > 0 then greatest(1, round(p_words / 200.0))::integer else 0 end;
$$;

revoke all on function app.reading_minutes(bigint) from public, anon, authenticated, service_role;

create view app.public_paths as
select
  p.id, p.slug, p.created_at, r.id as revision_id, r.title, r.summary,
  case when c.withheld_at is null then a.username end as curator,
  case when c.withheld_at is null and a.id is null then coalesce(c.byline, 'Former author') end as byline,
  (
    select count(*) from app.path_nodes n where n.revision_id = r.id and n.is_included
  ) as guides_total,
  (
    select app.reading_minutes(sum(n.word_count)) from app.public_path_nodes n
    where n.revision_id = r.id and n.is_included
  ) as duration_minutes
from app.paths p
join app.path_revisions r on r.id = p.current_revision_id
left join app.credits c on c.id = p.creator_credit_id
left join app.accounts a on a.id = c.account_id
where p.state = 'published';

create function app.edition_tags(p_edition_id uuid)
returns json
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(json_agg(json_build_object('slug', t.slug, 'name', t.name) order by t.position), '[]')
  from app.public_tags t
  where t.edition_id = p_edition_id;
$$;

revoke all on function app.edition_tags(uuid) from public, anon, authenticated, service_role;

-- A public slug keeps its topic after a withdrawal, so an alias cannot take
-- the link over. Only a private draft gives way to an alias.
create function app.find_family(p_slug text)
returns uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    (select f.id from app.guide_families f where f.slug = lower(p_slug) and f.state <> 'draft'),
    (
      select l.target_id from app.link_aliases l
      where l.namespace = 'family' and l.locator = lower(p_slug) and l.target_kind = 'family'
    )
  );
$$;

revoke all on function app.find_family(text) from public, anon, authenticated, service_role;

-- A request says what a guide is about, so a mature guide keeps its requests out
-- of the public lists, as request_board does.
create function app.is_mature_family(p_family_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select from app.public_editions e where e.family_id = p_family_id and e.is_shown and e.mature
  );
$$;

revoke all on function app.is_mature_family(uuid) from public, anon, authenticated, service_role;

create function app.find_variation(p_slug text, p_variant text)
returns uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    (
      select v.id from app.guide_variations v
      where v.family_id = app.find_family(p_slug) and v.slug = lower(p_variant) and v.state <> 'draft'
    ),
    (
      select l.target_id from app.link_aliases l
      where l.namespace = 'variation' and l.target_kind = 'variation'
        and l.locator = lower(p_slug) || '/' || lower(p_variant)
    )
  );
$$;

revoke all on function app.find_variation(text, text) from public, anon, authenticated, service_role;

create function app.public_family(p_slug text)
returns uuid
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  family uuid := app.find_family(p_slug);
begin
  if not exists (select from app.public_families f where f.id = family) then
    raise sqlstate 'PT404' using message = 'This guide is not available.';
  end if;
  return family;
end;
$$;

revoke all on function app.public_family(text) from public, anon, authenticated, service_role;

create function app.public_path(p_slug text)
returns uuid
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  path uuid := coalesce(
    (select p.id from app.paths p where p.slug = lower(p_slug) and p.state <> 'draft'),
    (
      select l.target_id from app.link_aliases l
      where l.namespace = 'path' and l.locator = lower(p_slug) and l.target_kind = 'path'
    )
  );
begin
  if not exists (select from app.public_paths p where p.id = path) then
    raise sqlstate 'PT404' using message = 'This path is not available.';
  end if;
  return path;
end;
$$;

revoke all on function app.public_path(text) from public, anon, authenticated, service_role;

-- Opens the default explanation of a topic. Without a default the topic has no
-- text of its own, and guide_variants lists the choices.
create function app_api.guide(p_slug text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  family uuid := app.public_family(p_slug);
  requests json;
begin
  select coalesce(json_agg(json_build_object(
    'id', q.id, 'title', q.title, 'summary', q.summary
  ) order by q.title collate "und-x-icu", q.id), '[]')
  into requests
  from app.requests q
  where q.dependent_family_id = family and q.official_family_id is null
    and not app.is_mature_family(family);

  return (
    select json_build_object(
      'slug', f.slug,
      'variant_id', e.variation_id,
      'variant_slug', e.variation_slug,
      'title', coalesce(e.title, ''),
      'author', coalesce(e.author, ''),
      'byline', e.byline,
      'knowledge_type', f.knowledge_type,
      'summary', e.summary,
      'format', c.format,
      'body', c.body,
      'edition_id', e.id,
      'images', app.edition_image_names(c.edition_id),
      'content_access', case when e.mature then 'sign_in_required' else 'allowed' end,
      'duration_minutes', app.reading_minutes(e.word_count),
      'created_at', f.created_at,
      'tags', app.edition_tags(e.id),
      'prerequisites', (
        select coalesce(json_agg(json_build_object(
          'slug', o.slug, 'title', coalesce(d.title, o.slug)
        ) order by coalesce(d.title, o.slug) collate "und-x-icu", o.slug), '[]')
        from app.public_prerequisites p
        join app.guide_families o on o.id = p.from_family_id
        left join app.public_editions d on d.family_id = o.id and d.is_default
        where p.to_family_id = f.id
      ),
      'requests', requests,
      'follow_ups', (
        select coalesce(json_agg(json_build_object(
          'slug', o.slug, 'title', coalesce(d.title, o.slug)
        ) order by coalesce(d.title, o.slug) collate "und-x-icu", o.slug), '[]')
        from app.public_prerequisites p
        join app.guide_families o on o.id = p.to_family_id
        left join app.public_editions d on d.family_id = o.id and d.is_default
        where p.from_family_id = f.id
      ),
      'todo_prerequisites', requests,
      'is_official', f.is_official,
      'disclaimers', app.edition_warnings(e.id)
    )
    from app.guide_families f
    left join app.public_editions e on e.family_id = f.id and e.is_default
    left join app.edition_contents c on c.edition_id = e.id and not e.mature
    where f.id = family
  );
end;
$$;

revoke all on function app_api.guide(text) from public, anon, authenticated, service_role;

grant execute on function app_api.guide(text) to anon, authenticated;

-- Opens the latest edition of one teacher. It never opens another teacher.
create function app_api.guide_variant(p_slug text, p_variant text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  variation uuid := app.find_variation(p_slug, p_variant);
  answer json;
begin
  select json_build_object('variant', json_build_object(
    'id', e.variation_id,
    'guide_base_id', e.family_id,
    'slug', e.variation_slug,
    'status', 'published',
    'content_access', case when e.mature then 'sign_in_required' else 'allowed' end,
    'current', json_build_object(
      'id', e.id, 'title', e.title, 'summary', e.summary, 'format', c.format, 'body', c.body,
      'images', app.edition_image_names(c.edition_id), 'created_at', e.created_at
    ),
    'author', coalesce(e.author, ''),
    'byline', e.byline,
    'tags', app.edition_tags(e.id),
    'duration_minutes', app.reading_minutes(e.word_count),
    'votes', (
      select json_build_object(
        'up', count(*) filter (where o.direction = 'up'),
        'down', count(*) filter (where o.direction = 'down')
      )
      from app.votes o where o.variation_id = e.variation_id
    ),
    'is_official', f.is_official,
    'knowledge_type', coalesce(f.knowledge_type, 'theoretical'),
    'disclaimers', app.edition_warnings(e.id)
  ))
  into answer
  from app.public_editions e
  join app.guide_families f on f.id = e.family_id
  left join app.edition_contents c on c.edition_id = e.id and not e.mature
  where e.variation_id = variation and e.is_latest;

  if not found then
    raise sqlstate 'PT404' using message = 'This explanation is not available.';
  end if;
  return answer;
end;
$$;

revoke all on function app_api.guide_variant(text, text) from public, anon, authenticated, service_role;

grant execute on function app_api.guide_variant(text, text) to anon, authenticated;

-- Names the edition that an old revision address pins. An edition of another
-- explanation, or one that is not public, has no answer, so the link never
-- opens other text.
create function app_api.find_edition(p_slug text, p_variant text, p_revision uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id from app.public_editions e
  where e.variation_id = app.find_variation(p_slug, p_variant)
    and e.id = coalesce(
      (select x.id from app.guide_editions x where x.id = p_revision),
      (
        select l.target_id from app.link_aliases l
        where l.namespace = 'edition' and l.target_kind = 'edition' and l.locator = p_revision::text
      )
    );
$$;

revoke all on function app_api.find_edition(text, text, uuid) from public, anon, authenticated, service_role;

grant execute on function app_api.find_edition(text, text, uuid) to anon, authenticated;

-- Lists the approved explanations, or the Community ones while none is
-- approved. The default is first. The others follow by the lower bound of the
-- Wilson score at 95 percent, so a few votes do not outrank many.
create function app_api.guide_variants(p_slug text, p_page integer, p_limit integer)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  family uuid := app.public_family(p_slug);
begin
  return (
    with choice as (
      select e.*, vote.up, vote.down, vote.up + vote.down as n,
        coalesce(vote.up::float8 / nullif(vote.up + vote.down, 0), 0) as share,
        bool_or(e.has_approval) over () as any_approval
      from app.public_editions e
      cross join lateral (
        select count(*) filter (where o.direction = 'up') as up,
          count(*) filter (where o.direction = 'down') as down
        from app.votes o where o.variation_id = e.variation_id
      ) vote
      where e.family_id = family and e.is_shown and e.variation_slug is not null
    ),
    ranked as (
      select c.*, count(*) over () as total,
        row_number() over (order by c.is_default desc, case when c.n = 0 then 0 else
          (c.share + 1.9208 / c.n
            - 1.96 * sqrt((c.share * (1 - c.share) + 0.9604 / c.n) / c.n)) / (1 + 3.8416 / c.n)
        end desc, c.n desc, c.variation_id) as place
      from choice c
      where c.has_approval or not c.any_approval
    ),
    page as (
      select * from ranked order by place
      limit least(p_limit, 100) offset (p_page - 1)::bigint * least(p_limit, 100)
    )
    select json_build_object(
      'variants', coalesce(json_agg(json_build_object(
        'id', page.variation_id,
        'slug', page.variation_slug,
        'title', page.title,
        'summary', page.summary,
        'is_canonical', page.is_default,
        'author', page.author,
        'byline', page.byline,
        'mature', page.mature,
        'updated_at', coalesce(page.approved_at, page.created_at),
        'votes', json_build_object('up', page.up, 'down', page.down)
      ) order by page.place), '[]'),
      'total', (select count(*) from ranked)
    )
    from page
  );
end;
$$;

revoke all on function app_api.guide_variants(text, integer, integer)
from public, anon, authenticated, service_role;

grant execute on function app_api.guide_variants(text, integer, integer) to anon, authenticated;

-- Returns everything to read before a guide and everything it leads to. The
-- level of a guide is its longest way from a start. The map has no circle, so
-- the walk ends.
create function app_api.guide_walkthrough(p_slug text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  family uuid := app.public_family(p_slug);
begin
  return (
    with recursive map as materialized (
      select * from app.public_prerequisites
    ),
    earlier (id) as (
      select family
      union
      select map.from_family_id from map join earlier on earlier.id = map.to_family_id
    ),
    later (id) as (
      select family
      union
      select map.to_family_id from map join later on later.id = map.from_family_id
    ),
    line as materialized (
      select id from earlier union select id from later
    ),
    edge as materialized (
      select map.from_family_id, map.to_family_id
      from map
      join line before on before.id = map.from_family_id
      join line after on after.id = map.to_family_id
    ),
    step (id, level) as (
      select line.id, 1 from line
      where not exists (select from edge where edge.to_family_id = line.id)
      union
      select edge.to_family_id, step.level + 1 from step join edge on edge.from_family_id = step.id
    )
    select json_build_object(
      'nodes', (
        select json_agg(json_build_object(
          'id', f.id,
          'slug', f.slug,
          'title', e.title,
          'summary', e.summary,
          'level', place.level,
          'tags', app.edition_tags(e.id),
          'duration_minutes', app.reading_minutes(e.word_count)
        ) order by place.level, f.slug)
        from (select step.id, max(step.level) as level from step group by step.id) place
        join app.guide_families f on f.id = place.id
        left join app.public_editions e on e.family_id = f.id and e.is_default
      ),
      'edges', (
        select coalesce(json_agg(json_build_object(
          'from_id', edge.from_family_id, 'to_id', edge.to_family_id
        ) order by edge.from_family_id, edge.to_family_id), '[]')
        from edge
      )
    )
  );
end;
$$;

revoke all on function app_api.guide_walkthrough(text) from public, anon, authenticated, service_role;

grant execute on function app_api.guide_walkthrough(text) to anon, authenticated;

create function app_api.path(p_slug text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  path uuid := app.public_path(p_slug);
begin
  return (
    select json_build_object(
      'objective', json_build_object(
        'id', p.id,
        'slug', p.slug,
        'status', 'published',
        'created_at', p.created_at,
        'current_revision_id', p.revision_id,
        'title', p.title,
        'summary', p.summary,
        'curator', p.curator,
        'byline', p.byline,
        'guides_total', p.guides_total,
        'duration_minutes', p.duration_minutes,
        'tags', (
          select coalesce(json_agg(json_build_object('slug', s.slug, 'name', s.name) order by s.name, s.id), '[]')
          from app.path_revision_subjects t
          join app.subjects s on s.id = t.subject_id and s.status = 'published'
          where t.revision_id = p.revision_id
        )
      ),
      'snapshot', json_build_object(
        'nodes', (
          select coalesce(json_agg(json_build_object(
            'id', n.id,
            'guide_base_id', n.family_id,
            'guide_id', n.variation_id,
            'slug', n.slug,
            'variant_slug', n.variant_slug,
            -- The catalogue only has the card of the default teacher.
            'choice', case when n.variant_slug is not null then json_build_object(
              'slug', n.slug,
              'variant', n.variant_slug,
              'title', n.title,
              'summary', n.guide_summary,
              'author', n.author,
              'duration_minutes', app.reading_minutes(n.word_count),
              'tags', app.edition_tags(n.edition_id)
            ) end,
            'title', n.title,
            'summary', n.summary,
            'request_id', n.request_id,
            'is_target', n.is_target,
            'is_included', n.is_included,
            'is_featured', n.is_featured,
            'target_position', n.target_position,
            'note', n.note
          ) order by n.target_position, n.id), '[]')
          from app.public_path_nodes n where n.revision_id = p.revision_id
        ),
        'orders', (
          select coalesce(json_agg(json_build_object(
            'target_node_id', o.target_node_id, 'node_id', o.node_id, 'position', o.position
          ) order by o.position, o.node_id), '[]')
          from app.path_node_orders o where o.revision_id = p.revision_id
        ),
        'projected_edges', (
          select coalesce(json_agg(json_build_object(
            'from_id', before.family_id, 'to_id', after.family_id
          ) order by before.id, after.id), '[]')
          from app.path_edges x
          join app.path_nodes before on before.id = x.from_node_id and before.family_id is not null
          join app.path_nodes after on after.id = x.to_node_id and after.family_id is not null
          where x.revision_id = p.revision_id
        ),
        'raw_edges', (
          select coalesce(json_agg(json_build_object(
            'from_id', x.from_family_id, 'to_id', x.to_family_id
          ) order by x.from_family_id, x.to_family_id), '[]')
          from app.path_nodes before
          join app.public_prerequisites x on x.from_family_id = before.family_id
          join app.path_nodes after on after.family_id = x.to_family_id and after.revision_id = before.revision_id
          where before.revision_id = p.revision_id
        ),
        'drawn_edges', (
          select coalesce(json_agg(json_build_object(
            'from_node_id', x.from_node_id, 'to_node_id', x.to_node_id
          ) order by x.from_node_id, x.to_node_id), '[]')
          from app.path_edges x where x.revision_id = p.revision_id
        )
      )
    )
    from app.public_paths p where p.id = path
  );
end;
$$;

revoke all on function app_api.path(text) from public, anon, authenticated, service_role;

grant execute on function app_api.path(text) to anon, authenticated;

create function app_api.path_contributors(p_slug text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  path uuid := app.public_path(p_slug);
begin
  return (
    select json_build_object('contributors', coalesce(json_agg(json_build_object(
      'id', a.id, 'username', a.username, 'name', a.display_name
    ) order by a.username), '[]'))
    from app.accounts a
    where a.status <> 'suspended' and exists (
      select from app.path_revisions r join app.credits c on c.id = r.credit_id
      where r.path_id = path and r.status = 'published' and c.account_id = a.id and c.withheld_at is null
    )
  );
end;
$$;

revoke all on function app_api.path_contributors(text) from public, anon, authenticated, service_role;

grant execute on function app_api.path_contributors(text) to anon, authenticated;

create function app_api.path_revisions(p_slug text, p_page integer, p_limit integer)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  path uuid := app.public_path(p_slug);
begin
  return (
    with page as (
      select r.*, a.username,
        case when c.withheld_at is null and a.id is null then coalesce(c.byline, 'Former author') end as byline,
        c.withheld_at
      from app.path_revisions r
      left join app.credits c on c.id = r.credit_id
      left join app.accounts a on a.id = c.account_id
      where r.path_id = path and r.status = 'published'
      order by r.published_at desc, r.id
      limit least(p_limit, 100) offset (p_page - 1)::bigint * least(p_limit, 100)
    )
    select json_build_object(
      'revisions', coalesce(json_agg(json_build_object(
        'id', page.id,
        'title', page.title,
        'change_summary', page.change_summary,
        'status', page.status,
        'created_at', page.created_at,
        'published_at', page.published_at,
        'author', case when page.withheld_at is null then page.username end,
        'byline', page.byline
      ) order by page.published_at desc, page.id), '[]'),
      'total', (
        select count(*) from app.path_revisions r where r.path_id = path and r.status = 'published'
      )
    )
    from page
  );
end;
$$;

revoke all on function app_api.path_revisions(text, integer, integer)
from public, anon, authenticated, service_role;

grant execute on function app_api.path_revisions(text, integer, integer) to anon, authenticated;

-- An open review is private, so its reviewers' work shows only after it closes.
create function app_api.profile_page(p_username text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  person app.accounts;
  credit uuid;
begin
  select * into person from app.accounts a
  where lower(a.username) = lower(p_username) and a.status <> 'suspended';
  if not found then
    raise sqlstate 'PT404' using message = 'This profile is not available.';
  end if;

  -- A withheld credit keeps the person's name away from the work.
  select c.id into credit from app.credits c where c.account_id = person.id and c.withheld_at is null;

  return (
    with guide as materialized (
      select e.* from app.public_editions e where e.credit_id = credit
    ),
    path as materialized (
      select r.*, p.slug from app.path_revisions r
      join app.paths p on p.id = r.path_id and p.state = 'published'
      where r.credit_id = credit and r.status = 'published'
    ),
    review as materialized (
      select d.created_at, k.id as case_id, k.status, k.edition_id
      from app.review_seats s
      join app.review_decisions d on d.seat_id = s.id
      join app.review_panels n on n.id = s.panel_id
      join app.review_cases k on k.id = n.case_id and k.status in ('approved', 'rejected')
      where s.member_credit_id = credit
    ),
    vote as (
      select o.direction from app.votes o
      where o.variation_id in (select guide.variation_id from guide)
    ),
    activity as (
      select g.created_at, json_build_object(
        'content_kind', 'guide',
        'is_variant', f.canonical_variation_id <> g.variation_id and f.canonical_variation_id is not null,
        'is_creation', not exists (
          select from app.guide_editions o
          where o.variation_id = g.variation_id and o.created_at < g.created_at
        ),
        'title', coalesce(g.title, 'Untitled'),
        'change_summary', g.change_summary,
        'created_at', g.created_at,
        'status', 'published',
        'target_slug', g.variation_slug,
        'base_slug', g.family_slug,
        'review_case_id', (
          select k.id from app.review_cases k
          where k.edition_id = g.id and k.status in ('approved', 'rejected')
          order by k.created_at desc limit 1
        ),
        'revision_id', g.id,
        'subjects', app.edition_tags(g.id)
      ) as item
      from guide g join app.guide_families f on f.id = g.family_id
      union all
      select p.created_at, json_build_object(
        'content_kind', 'objective',
        'is_variant', false,
        'is_creation', not exists (
          select from app.path_revisions o
          where o.path_id = p.path_id and o.status = 'published' and o.created_at < p.created_at
        ),
        'title', coalesce(p.title, 'Untitled'),
        'change_summary', p.change_summary,
        'created_at', p.created_at,
        'status', 'published',
        'target_slug', p.slug,
        'base_slug', null,
        'review_case_id', null,
        'revision_id', p.id,
        'subjects', '[]'::json
      )
      from path p
      union all
      select r.created_at, json_build_object(
        'content_kind', 'review',
        'is_variant', false,
        'is_creation', false,
        'title', coalesce(e.title, 'Untitled'),
        'change_summary', e.change_summary,
        'created_at', r.created_at,
        'status', r.status,
        'target_slug', e.variation_slug,
        'base_slug', e.family_slug,
        'review_case_id', r.case_id,
        'revision_id', e.id,
        'subjects', '[]'::json
      )
      from review r left join app.public_editions e on e.id = r.edition_id
    )
    select json_build_object(
      'profile', json_build_object(
        'id', person.id,
        'username', person.username,
        'display_name', person.display_name,
        'bio', person.bio,
        'created_at', person.created_at
      ),
      'roles', array(
        select r.role from app.account_roles r
        where r.account_id = person.id and r.role <> 'admin' and person.status = 'active'
        order by r.role
      ),
      'stats', json_build_object(
        'upvotes', (select count(*) from vote where direction = 'up'),
        'downvotes', (select count(*) from vote where direction = 'down'),
        'contributions', (select count(*) from guide) + (select count(*) from path),
        'reviews', (select count(*) from review)
      ),
      'activity', (
        select coalesce(json_agg(activity.item order by activity.created_at desc), '[]') from activity
      ),
      'is_owner', false
    )
  );
end;
$$;

revoke all on function app_api.profile_page(text) from public, anon, authenticated, service_role;

grant execute on function app_api.profile_page(text) to anon, authenticated;

-- Builds every public list as one file. The Worker names the copy that it
-- holds, and gets null while that copy is right. The file is large and the
-- Worker asks each minute, so an unchanged file must not leave the database.
create function app_api.catalogue_file(p_digest text default null)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  file json;
  digest text;
begin
  with choice as materialized (
    select e.*, f.knowledge_type, f.is_official, f.created_at as family_created_at
    from app.public_editions e
    join app.guide_families f on f.id = e.family_id
    where e.is_default
  ),
  tag as materialized (
    select t.edition_id as id,
      json_agg(json_build_object('slug', t.slug, 'name', t.name) order by t.position) as tags
    from choice join app.public_tags t on t.edition_id = choice.id
    group by t.edition_id
  ),
  -- PostgreSQL expects one row here and would compare every guide with every
  -- tag list. A full join cannot run that way, and each list has its guide.
  guide as materialized (
    select * from choice full join tag using (id)
  ),
  node as materialized (
    select * from app.public_path_nodes
  ),
  path as materialized (
    select p.id, p.slug, p.created_at, p.revision_id, p.title, p.summary, p.curator, p.byline,
      coalesce(total.guides, 0) as guides_total, app.reading_minutes(total.words) as duration_minutes
    from app.public_paths p
    left join (
      select n.revision_id, count(*) as guides, sum(n.word_count) as words
      from node n where n.is_included group by n.revision_id
    ) total on total.revision_id = p.revision_id
  ),
  -- The featured goal of a path comes last, after what it needs.
  step as materialized (
    select n.revision_id, n.slug, n.title, row_number() over (
      partition by n.revision_id order by n.id = goal.id, o.position, n.id
    ) as place
    from app.path_nodes goal
    join node n on n.revision_id = goal.revision_id
    left join app.path_node_orders o
      on o.revision_id = goal.revision_id and o.target_node_id = goal.id and o.node_id = n.id
    where goal.is_featured and (n.id = goal.id or o.node_id is not null)
  ),
  featured as materialized (
    select step.revision_id, json_agg(json_build_object(
      'position', step.place, 'slug', step.slug, 'title', step.title
    ) order by step.place) as steps
    from step group by step.revision_id
  ),
  path_tag as materialized (
    select t.subject_id, p.slug, p.title
    from path p join app.path_revision_subjects t on t.revision_id = p.revision_id
  ),
  subject as materialized (
    select s.id, s.slug, s.name, s.summary,
      coalesce(g.total, 0) as guides_total, coalesce(p.total, 0) as objectives_total, p.slugs
    from app.subjects s
    left join (
      select t.subject_id, count(*) as total
      from guide join app.edition_subjects t on t.edition_id = guide.id
      group by t.subject_id
    ) g on g.subject_id = s.id
    left join (
      select t.subject_id, count(*) as total,
        json_agg(t.slug order by t.title collate "und-x-icu", t.slug) as slugs
      from path_tag t group by t.subject_id
    ) p on p.subject_id = s.id
    where s.status = 'published'
  )
  select json_build_object(
    'guides', (
      select coalesce(json_agg(json_build_object(
        'id', g.family_id,
        'slug', g.family_slug,
        'title', g.title,
        'knowledge_type', g.knowledge_type,
        'summary', g.summary,
        'status', 'published',
        'created_at', g.family_created_at,
        'author', g.author,
        'byline', g.byline,
        'duration_minutes', app.reading_minutes(g.word_count),
        'tags', coalesce(g.tags, '[]'),
        'is_official', g.is_official
      ) order by g.family_created_at desc, g.family_id), '[]')
      from guide g
    ),
    'objectives', (
      select coalesce(json_agg(json_build_object(
        'id', p.id,
        'slug', p.slug,
        'title', p.title,
        'summary', p.summary,
        'curator', p.curator,
        'byline', p.byline,
        'created_at', p.created_at,
        'guides_total', p.guides_total,
        'duration_minutes', p.duration_minutes,
        'featured_sub_objective', coalesce(featured.steps, '[]')
      ) order by p.created_at desc, p.id), '[]')
      from path p left join featured on featured.revision_id = p.revision_id
    ),
    -- The slug of a merged subject stays in the list without work, because a
    -- saved address can still name it.
    'subjects', (
      select coalesce(json_agg(json_build_object(
        'id', listed.id,
        'slug', listed.slug,
        'name', listed.name,
        'summary', listed.summary,
        'guides_total', listed.guides_total,
        'objectives_total', listed.objectives_total
      ) order by listed.name, listed.id, listed.is_alias, listed.slug), '[]')
      from (
        select s.id, s.slug, s.name, s.summary, s.guides_total, s.objectives_total, false as is_alias
        from subject s
        union all
        select s.id, l.locator, s.name, s.summary, 0, 0, true
        from app.link_aliases l join subject s on s.id = l.target_id
        where l.namespace = 'subject' and l.target_kind = 'subject'
          and not exists (select from subject taken where taken.slug = l.locator)
      ) listed
    ),
    'paths', (
      select coalesce(json_object_agg(s.slug, s.slugs order by s.slug), '{}')
      from subject s where s.slugs is not null
    ),
    'requests', (
      select coalesce(json_agg(json_build_object(
        'id', q.id,
        'guide_base_id', q.dependent_family_id,
        'guide_slug', f.slug,
        'guide_title', g.title,
        'objective_slug', p.slug,
        'objective_title', p.title,
        'title', q.title,
        'summary', q.summary,
        'status', 'open',
        'claim_count', (select count(*) from app.request_claims k where k.request_id = q.id),
        'created_at', q.created_at,
        'subjects', coalesce(g.tags, '[]'),
        'objectives', case
          when q.dependent_family_id is not null then (
            select coalesce(json_agg(json_build_object('slug', o.slug, 'title', o.title)
              order by o.title collate "und-x-icu", o.slug), '[]')
            from app.path_nodes n join path o on o.revision_id = n.revision_id
            where n.family_id = q.dependent_family_id
          )
          when p.id is not null then json_build_array(json_build_object('slug', p.slug, 'title', p.title))
          else '[]'
        end
      ) order by q.created_at desc, q.id), '[]')
      from app.requests q
      left join app.public_families f on f.id = q.dependent_family_id
      left join guide g on g.family_id = f.id
      left join path p on p.id = q.path_id
      where q.official_family_id is null
        and (q.dependent_family_id is null or (f.id is not null and not app.is_mature_family(f.id)))
        and (q.path_id is null or exists (
          select from node n
          where n.revision_id = p.revision_id and n.request_id = q.id and n.is_included
        ))
    )
  )
  into file;

  digest := md5(file::text);
  perform set_config('response.headers', json_build_array(json_build_object('X-Digest', digest))::text, true);

  return case when digest is distinct from p_digest then file end;
end;
$$;

revoke all on function app_api.catalogue_file(text) from public, anon, authenticated, service_role;

grant execute on function app_api.catalogue_file(text) to anon, authenticated;

-- The world map needs the arrows of every walkthrough and every path. One read
-- replaces a read for each guide.
create function app_api.map_edges()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  with node as materialized (
    select n.id, n.revision_id, n.slug from app.public_path_nodes n where n.slug is not null
  )
  select coalesce(json_agg(json_build_array(edge.before, edge.after) order by edge.before, edge.after), '[]')
  from (
    select b.slug as before, a.slug as after
    from app.public_prerequisites p
    join app.guide_families b on b.id = p.from_family_id
    join app.guide_families a on a.id = p.to_family_id
    union
    select b.slug, a.slug
    from app.public_paths p
    join app.path_edges x on x.revision_id = p.revision_id
    join node b on b.id = x.from_node_id
    join node a on a.id = x.to_node_id
  ) edge;
$$;

revoke all on function app_api.map_edges() from public, anon, authenticated, service_role;

grant execute on function app_api.map_edges() to anon, authenticated;

-- The Data API exposes commands, not tables. New grants must opt in per function.
revoke all on all tables in schema app, app_import from public, anon, authenticated, service_role;

revoke all on all functions in schema app, app_import from public, anon, authenticated, service_role;

do $$
declare
  relation regclass;
begin
  for relation in
    select c.oid::regclass
    from pg_catalog.pg_class c
    where c.relnamespace in ('app'::regnamespace, 'app_import'::regnamespace) and c.relkind = 'r'
  loop
    execute format('alter table %s enable row level security', relation);
  end loop;
end;
$$;

-- The Storage policies below run as the caller.
grant execute on function app.has_open_session() to anon, authenticated;

-- The private upload policy resolves the account from the token, not the object
-- metadata. The free plan stores 1 GB for everyone, so one account cannot fill it.
create function app.can_upload()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_open_session()
    and exists (select from app.accounts where id = auth.uid() and status = 'active')
    and (
      select count(*) from storage.objects o
      where o.bucket_id = 'drafts' and o.owner_id = auth.uid()::text
    ) < 300;
$$;

revoke all on function app.can_upload() from public, anon, authenticated, service_role;

grant execute on function app.can_upload() to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
select bucket, bucket, bucket = 'media',
       case when bucket = 'drafts' then 537600 else 52428800 end,
       array['image/jpeg', 'image/png', 'image/webp']
from (values ('media'), ('drafts'), ('protected')) as buckets(bucket);

-- Public object URLs work without granting permission to list every published key.
-- A signed link would outlive the session, so the operation must be one of these.
create policy "Authors can read their own images"
on storage.objects for select to authenticated
using (
  bucket_id in ('drafts', 'media') and owner_id = (select auth.uid())::text
  and storage.allow_any_operation(array['object.get_authenticated', 'object.upload', 'object.delete_many'])
  and (select app.has_open_session())
);

-- An upload link would outlive the session and pass the limit.
create policy "Active authors can upload their draft images"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'drafts' and owner_id = (select auth.uid())::text
  and storage.allow_only_operation('object.upload')
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select app.can_upload())
);

-- Storage asks this for one object that a caller names. A caller without an
-- account can open an image of a published guide, but never a mature one.
create function app.can_open_image(p_bucket text, p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select from app.media_assets m
    join app.edition_assets a on a.asset_id = m.id
    join app.public_editions e on e.id = a.edition_id
    where m.bucket = p_bucket and m.object_key = p_key
      and (not e.mature or app.can_read_mature(true))
  ) and app.has_open_session();
$$;

revoke all on function app.can_open_image(text, text) from public, anon, authenticated, service_role;

grant execute on function app.can_open_image(text, text) to anon, authenticated;

-- The operation keeps the inventory closed: this allows a download, not a list.
create policy "Readers can open the images of published guides"
on storage.objects for select to anon, authenticated
using (storage.allow_only_operation('object.get_authenticated') and app.can_open_image(bucket_id, name));

create function app.is_image_used(p_bucket text, p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select from app.media_assets m where m.bucket = p_bucket and m.object_key = p_key);
$$;

revoke all on function app.is_image_used(text, text) from public, anon, authenticated, service_role;

grant execute on function app.is_image_used(text, text) to authenticated;

create policy "Authors can delete images that no guide uses"
on storage.objects for delete to authenticated
using (
  bucket_id in ('drafts', 'media') and owner_id = (select auth.uid())::text
  and not app.is_image_used(bucket_id, name)
  and (select app.has_open_session())
);
