-- Only the current, unrevoked token opens the map.
create table app.board_share_links (
  board_id uuid primary key references app.boards (id) on delete cascade,
  token text not null unique check (token ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

-- An invitation by address stays an address. The owner never learns whether it
-- belongs to an account.
create table app.board_invites (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references app.boards (id) on delete cascade,
  invited_by uuid not null references app.accounts (id) on delete cascade,
  invitee_account_id uuid references app.accounts (id) on delete cascade,
  invitee_email text check (
    invitee_email = lower(btrim(invitee_email)) and char_length(invitee_email) <= 254
    and invitee_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (num_nonnulls(invitee_account_id, invitee_email) = 1)
);

create unique index board_invites_account on app.board_invites (invitee_account_id, board_id)
where revoked_at is null and invitee_account_id is not null;

create unique index board_invites_email on app.board_invites (invitee_email, board_id)
where revoked_at is null and invitee_email is not null;

create index board_invites_board on app.board_invites (board_id);

alter table app.board_share_links enable row level security;

alter table app.board_invites enable row level security;

revoke all on app.board_share_links, app.board_invites from public, anon, authenticated, service_role;

-- The gate for every sharing command. It gives one answer for a missing map and
-- for another person's map.
create function app.require_own_board(p_id uuid, p_owner uuid)
returns void
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not exists (select from app.boards b where b.id = p_id and b.owner_id = p_owner) then
    raise sqlstate 'PT404' using message = 'This map is not in your account.';
  end if;
end;
$$;

revoke all on function app.require_own_board(uuid, uuid) from public, anon, authenticated, service_role;

-- An account without a confirmed address stays hidden, so a search does not show
-- that someone signed up.
create function app.invitable_people(p_reader uuid)
returns table (id uuid, username text, display_name text)
language sql
stable
security invoker
set search_path = ''
as $$
  select a.id, a.username, case when strpos(a.display_name, '@') = 0 then a.display_name end
  from app.accounts a
  join auth.users u on u.id = a.id
  where a.id <> p_reader and a.status <> 'suspended' and u.email_confirmed_at is not null;
$$;

revoke all on function app.invitable_people(uuid) from public, anon, authenticated, service_role;

-- An address counts only after its holder confirmed it. Otherwise anyone could
-- sign up with an invited address and read the map.
create function app.invited_boards(p_reader uuid)
returns setof app.boards
language sql
stable
security invoker
set search_path = ''
as $$
  select b.*
  from app.boards b
  join app.accounts owner on owner.id = b.owner_id
  where owner.status <> 'suspended' and b.owner_id <> p_reader
    and b.id in (
      select i.board_id
      from app.board_invites i
      where i.revoked_at is null and (i.invitee_account_id = p_reader or i.invitee_email = (
        select lower(u.email) from auth.users u
        where u.id = p_reader and u.email_confirmed_at is not null
      ))
    );
$$;

revoke all on function app.invited_boards(uuid) from public, anon, authenticated, service_role;

-- The cards that a reader of a shared map can see. Notes, questions, drafts and
-- guides that exist only on the owner's device stay out, and so does the text that
-- the owner wrote on a link. A new kind or field stays private until it is named here.
create function app.shared_cards(p_board jsonb)
returns table (place bigint, card jsonb)
language sql
immutable
security invoker
set search_path = ''
as $$
  select item.place, (
    select jsonb_object_agg(field.key, field.value)
    from jsonb_each(item.node) as field(key, value)
    where field.key in ('id', 'kind', 'x', 'y', 'hue', 'islandId')
      or case
        when item.node ->> 'kind' in ('guide', 'map') then field.key in (
          'slug', 'variant', 'path', 'node', 'focus', 'view', 'route', 'planet', 'island',
          'edition', 'title', 'author', 'summary'
        )
        else field.key = 'url'
      end
  )
  from jsonb_array_elements(p_board -> 'nodes') with ordinality as item(node, place)
  where item.node ->> 'kind' in ('guide', 'map', 'link', 'document', 'video')
    and coalesce(item.node ->> 'local', '') = '';
$$;

revoke all on function app.shared_cards(jsonb) from public, anon, authenticated, service_role;

-- A link or an island that touches only hidden cards would show that they exist.
create function app.shared_view(p_board jsonb)
returns jsonb
language sql
immutable
security invoker
set search_path = ''
as $$
  with cards as materialized (
    select c.place, c.card from app.shared_cards(p_board) c
  )
  select jsonb_build_object(
    'nodes', coalesce((select jsonb_agg(c.card order by c.place) from cards c), '[]'),
    'links', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'from', item.link -> 'from',
        'to', item.link -> 'to',
        'kind', item.link -> 'kind',
        'label', item.link -> 'label'
      )) order by item.place)
      from jsonb_array_elements(p_board -> 'links') with ordinality as item(link, place)
      where item.link -> 'from' in (select c.card -> 'id' from cards c)
        and item.link -> 'to' in (select c.card -> 'id' from cards c)
    ), '[]'),
    'islands', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', item.island -> 'id',
        'title', item.island -> 'title',
        'hue', item.island -> 'hue',
        'x', item.island -> 'x',
        'y', item.island -> 'y',
        'folded', item.island -> 'folded'
      ) order by item.place)
      from jsonb_array_elements(coalesce(p_board -> 'islands', '[]')) with ordinality as item(island, place)
      where item.island -> 'id' in (select c.card -> 'islandId' from cards c)
    ), '[]')
  );
$$;

revoke all on function app.shared_view(jsonb) from public, anon, authenticated, service_role;

create function app_api.board_sharing(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_own_board(p_id, (select app.reader_id()));

  return jsonb_build_object(
    'token', (select s.token from app.board_share_links s where s.board_id = p_id and s.revoked_at is null),
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'account_id', i.invitee_account_id,
        'username', a.username,
        'display_name', case when strpos(a.display_name, '@') = 0 then a.display_name end,
        'email', i.invitee_email
      ) order by i.created_at, i.id)
      from app.board_invites i
      left join app.accounts a on a.id = i.invitee_account_id
      where i.board_id = p_id and i.revoked_at is null
    ), '[]')
  );
end;
$$;

revoke all on function app_api.board_sharing(uuid) from public, anon, authenticated, service_role;

grant execute on function app_api.board_sharing(uuid) to authenticated;

-- Enabling twice keeps the link that people already have. Rotating never turns a
-- revoked link back on. A restricted account can still revoke its own link.
create function app_api.change_board_link(p_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Two random UUIDs hold 244 random bits.
  fresh text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if (p_action in ('enable', 'rotate', 'revoke')) is not true then
    raise invalid_parameter_value using message = 'Choose enable, rotate or revoke.';
  end if;

  perform app.require_own_board(
    p_id,
    case when p_action = 'revoke' then app.reader_id() else app.require_active() end
  );

  if p_action = 'enable' then
    insert into app.board_share_links (board_id, token) values (p_id, fresh)
    on conflict (board_id) do update
      set token = excluded.token, created_at = now(), revoked_at = null
      where app.board_share_links.revoked_at is not null;
  elsif p_action = 'rotate' then
    update app.board_share_links set token = fresh, created_at = now()
    where board_id = p_id and revoked_at is null;
  else
    update app.board_share_links set revoked_at = now()
    where board_id = p_id and revoked_at is null;
  end if;

  return jsonb_build_object(
    'token', (select s.token from app.board_share_links s where s.board_id = p_id and s.revoked_at is null)
  );
end;
$$;

revoke all on function app_api.change_board_link(uuid, text) from public, anon, authenticated, service_role;

grant execute on function app_api.change_board_link(uuid, text) to authenticated;

-- The answer for an address is the same with and without an account behind it.
create function app_api.invite_board(
  p_id uuid,
  p_account_id uuid default null,
  p_email text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  address text := lower(btrim(p_email, E' \t\r\n'));
begin
  perform app.require_own_board(p_id, actor);

  if num_nonnulls(p_account_id, address) <> 1 then
    raise invalid_parameter_value using message = 'Invite one person or one email address.';
  end if;
  if p_account_id is not null
    and not exists (select from app.invitable_people(actor) p where p.id = p_account_id) then
    raise sqlstate 'PT404' using message = 'This person is not available.';
  end if;
  insert into app.board_invites (board_id, invited_by, invitee_account_id, invitee_email)
  values (p_id, actor, p_account_id, address)
  on conflict do nothing;
end;
$$;

revoke all on function app_api.invite_board(uuid, uuid, text) from public, anon, authenticated, service_role;

grant execute on function app_api.invite_board(uuid, uuid, text) to authenticated;

-- A restricted account can still remove people from its own maps.
create function app_api.remove_board_invite(p_id uuid, p_invite uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_own_board(p_id, (select app.reader_id()));

  update app.board_invites i set revoked_at = now()
  where i.id = p_invite and i.board_id = p_id and i.revoked_at is null;
  if not found then
    raise sqlstate 'PT404' using message = 'This invitation is not on your map.';
  end if;
end;
$$;

revoke all on function app_api.remove_board_invite(uuid, uuid) from public, anon, authenticated, service_role;

grant execute on function app_api.remove_board_invite(uuid, uuid) to authenticated;

-- Search only public names. A match on an address would show who owns it.
create function app_api.search_people(p_q text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  reader uuid := app.active_reader();
  term text := lower(ltrim(btrim(p_q, E' \t\r\n'), '@'));
begin
  if coalesce(term, '') = '' or strpos(term, '@') > 0 then
    return '[]';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', found.id,
      'username', found.username,
      'display_name', found.display_name,
      'avatar', '/api/avatar/' || found.id
    ) order by found.rank, lower(found.username))
    from (
      select p.id, p.username, p.display_name,
        case
          when lower(p.username) = term then 0
          when starts_with(lower(p.username), term) then 1
          when starts_with(lower(p.display_name), term) then 2
          else 3
        end as rank
      from app.invitable_people(reader) p
      where strpos(lower(p.username), term) > 0 or strpos(lower(p.display_name), term) > 0
      order by rank, lower(p.username)
      limit 20
    ) found
  ), '[]');
end;
$$;

revoke all on function app_api.search_people(text) from public, anon, authenticated, service_role;

grant execute on function app_api.search_people(text) to authenticated;

-- The count covers only visible cards, so it does not show how many are hidden.
create function app_api.shared_boards()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id,
    'name', b.name,
    'count', (select count(*) from app.shared_cards(b.board)),
    'updated_at', b.updated_at
  ) order by b.updated_at desc, b.id), '[]')
  from app.invited_boards((select app.reader_id())) b;
$$;

revoke all on function app_api.shared_boards() from public, anon, authenticated, service_role;

grant execute on function app_api.shared_boards() to authenticated;

-- A wrong token, a revoked link and a map without an invitation all give null. The
-- token path never asks who reads, so an ended session does not block a public link.
create function app_api.shared_board(p_id uuid default null, p_token text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if num_nonnulls(p_id, p_token) <> 1 then
    return null;
  end if;

  if p_token is not null then
    return (
      select jsonb_build_object('name', b.name, 'board', app.shared_view(b.board))
      from app.board_share_links s
      join app.boards b on b.id = s.board_id
      join app.accounts owner on owner.id = b.owner_id
      where s.token = p_token and s.revoked_at is null and owner.status <> 'suspended'
    );
  end if;

  return (
    select jsonb_build_object('name', b.name, 'board', app.shared_view(b.board))
    from app.invited_boards((select app.reader_id())) b
    where b.id = p_id
  );
end;
$$;

revoke all on function app_api.shared_board(uuid, text) from public, anon, authenticated, service_role;

grant execute on function app_api.shared_board(uuid, text) to anon, authenticated;
