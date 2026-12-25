set local search_path = pg_catalog, pg_temp;

-- An exception names unknown fields but never holds their values.
create function pg_temp.reader_unknown_keys(p_object jsonb, p_known text[])
returns jsonb
language sql
immutable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(field.name order by field.name), '[]')
  from jsonb_object_keys(
    case when jsonb_typeof(p_object) = 'object' then p_object else '{}' end
  ) as field(name)
  where field.name <> all (p_known);
$$;

-- These are the rules of the Next shelf. The result is null for a valid reference
-- and otherwise lists its unknown fields. An absent field can also be a JSON null.
create function pg_temp.reader_work_faults(p_work jsonb)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  extra jsonb := pg_temp.reader_unknown_keys(p_work, array[
    'kind', 'slug', 'title', 'author', 'variant', 'local', 'edition',
    'path', 'node', 'focus', 'view', 'route', 'planet', 'island'
  ]);
  work jsonb;
begin
  if jsonb_typeof(p_work) is distinct from 'object' or extra <> '[]' then
    return extra;
  end if;

  work := jsonb_strip_nulls(p_work);
  if not work ?& array['kind', 'slug', 'title'] or exists (
    select from jsonb_each(work) as field(key, value)
    where not coalesce(case
      when field.key = 'kind' then field.value in ('"guide"', '"map"')
      when field.key in ('slug', 'variant', 'path', 'route') then app.is_identifier(field.value)
      when field.key in ('title', 'author', 'node', 'planet', 'island') then
        app.is_text(field.value, 500)
        and (field.value #>> '{}') ~ '\S'
        and (field.value #>> '{}') !~ '[[:cntrl:]]'
      when field.key in ('local', 'focus') then field.value = '"1"'
      when field.key = 'view' then field.value in ('"list"', '"overview"')
      when field.key = 'edition' then
        jsonb_typeof(field.value) = 'string'
        and pg_input_is_valid(field.value #>> '{}', 'uuid')
    end, false)
  ) then
    return extra;
  end if;

  if (work ? 'island' and not work ? 'planet')
    or (work ? 'planet' and (work ->> 'kind' <> 'map' or work ->> 'slug' <> 'world'))
    or (work ? 'local' and work ->> 'kind' = 'map')
    or (work ? 'local' and not work ?| array['variant', 'edition'])
    or (work ? 'edition' and (
      not work ? 'local' or work ? 'variant' or work ->> 'slug' <> work ->> 'edition'
    )) then
    return extra;
  end if;

  return null;
end;
$$;

insert into app.subject_follows (account_id, subject_id)
select f.user_id, f.subject_id
from public.subject_follows f
join app.accounts a on a.id = f.user_id
join app.subjects s on s.id = f.subject_id;

select pg_temp.link(
  'public.subject_follows',
  jsonb_build_object('user_id', f.user_id, 'subject_id', f.subject_id),
  'app.subject_follows',
  jsonb_build_object('account_id', t.account_id, 'subject_id', t.subject_id)
)
from public.subject_follows f
join app.subject_follows t on t.account_id = f.user_id and t.subject_id = f.subject_id;

select pg_temp.reject(
  'public.subject_follows',
  jsonb_build_object('user_id', f.user_id, 'subject_id', f.subject_id),
  case when a.id is null then 'ACCOUNT' else 'PARENT' end
)
from public.subject_follows f
left join app.accounts a on a.id = f.user_id
where not exists (
  select from app.subject_follows t
  where t.account_id = f.user_id and t.subject_id = f.subject_id
);

insert into app.notification_preferences (account_id, type, channel, enabled)
select p.user_id, p.type, p.channel::text::app.notice_channel, p.enabled
from public.notification_preferences p
join app.accounts a on a.id = p.user_id
join app.notification_types k on k.type = p.type;

select pg_temp.link(
  'public.notification_preferences',
  jsonb_build_object('user_id', p.user_id, 'type', p.type, 'channel', p.channel),
  'app.notification_preferences',
  jsonb_build_object('account_id', t.account_id, 'type', t.type, 'channel', t.channel)
)
from public.notification_preferences p
join app.notification_preferences t
  on t.account_id = p.user_id and t.type = p.type and t.channel::text = p.channel::text;

select pg_temp.reject(
  'public.notification_preferences',
  jsonb_build_object('user_id', p.user_id, 'type', p.type, 'channel', p.channel),
  case when a.id is null then 'ACCOUNT' else 'PARENT' end
)
from public.notification_preferences p
left join app.accounts a on a.id = p.user_id
where not exists (
  select from app.notification_preferences t
  where t.account_id = p.user_id and t.type = p.type and t.channel::text = p.channel::text
);

-- The copy keeps the read state and the text that was sent. It sends nothing.
insert into app.notifications (
  id, recipient_id, type, actor_credit_id, data, group_key, group_count, occurred_at, read_at
)
select
  n.id, n.recipient_id, n.type, pg_temp.credit(n.actor_id), n.data,
  n.group_key, n.group_count, n.occurred_at, n.read_at
from public.notifications n
join app.accounts a on a.id = n.recipient_id
join app.notification_types k on k.type = n.type
where jsonb_typeof(n.data) = 'object'
  and (n.actor_id is null or pg_temp.credit(n.actor_id) is not null);

select pg_temp.link(
  'public.notifications', pg_temp.key(n.id), 'app.notifications', pg_temp.key(t.id)
)
from public.notifications n
join app.notifications t on t.id = n.id;

select pg_temp.reject(
  'public.notifications',
  pg_temp.key(n.id),
  case
    when a.id is null then 'ACCOUNT'
    when k.type is null then 'PARENT'
    when jsonb_typeof(n.data) <> 'object' then 'JSON'
    else 'CREDIT'
  end
)
from public.notifications n
left join app.accounts a on a.id = n.recipient_id
left join app.notification_types k on k.type = n.type
where not exists (select from app.notifications t where t.id = n.id);

-- Copy the counters. A new count would send old milestones again.
insert into app.vote_notice_states (
  author_id, variation_id, type, total, notified_total, started_at, feedback
)
select
  s.author_id, s.guide_id, s.type, s.total, s.notified_total, s.started_at, s.feedback
from public.notification_vote_tallies s
join app.accounts a on a.id = s.author_id
join app.guide_variations v on v.id = s.guide_id
join app.notification_types k on k.type = s.type
where jsonb_typeof(s.feedback) = 'array'
  and not exists (
    select from jsonb_array_elements(
      case when jsonb_typeof(s.feedback) = 'array' then s.feedback else '[]' end
    ) as item(entry)
    where jsonb_typeof(item.entry) <> 'object'
      or pg_temp.reader_unknown_keys(item.entry, array['reason', 'note']) <> '[]'
  );

select pg_temp.link(
  'public.notification_vote_tallies',
  jsonb_build_object('author_id', s.author_id, 'guide_id', s.guide_id, 'type', s.type),
  'app.vote_notice_states',
  jsonb_build_object('author_id', t.author_id, 'variation_id', t.variation_id, 'type', t.type)
)
from public.notification_vote_tallies s
join app.vote_notice_states t
  on t.author_id = s.author_id and t.variation_id = s.guide_id and t.type = s.type;

-- The voters of a rejected counter are its dependents. Each also gets an exception.
select pg_temp.reject(
  'public.notification_vote_tallies',
  jsonb_build_object('author_id', s.author_id, 'guide_id', s.guide_id, 'type', s.type),
  case
    when a.id is null then 'ACCOUNT'
    when v.id is null or k.type is null then 'PARENT'
    else 'JSON'
  end,
  (
    select coalesce(jsonb_agg(jsonb_build_object(
      'author_id', w.author_id, 'guide_id', w.guide_id, 'type', w.type, 'voter_id', w.voter_id
    )), '[]')
    from public.notification_voters w
    where w.author_id = s.author_id and w.guide_id = s.guide_id and w.type = s.type
  ) || (
    select coalesce(jsonb_agg(distinct field.name), '[]')
    from jsonb_array_elements(
      case when jsonb_typeof(s.feedback) = 'array' then s.feedback else '[]' end
    ) as item(entry)
    cross join lateral jsonb_array_elements(
      pg_temp.reader_unknown_keys(item.entry, array['reason', 'note'])
    ) as field(name)
  )
)
from public.notification_vote_tallies s
left join app.accounts a on a.id = s.author_id
left join app.guide_variations v on v.id = s.guide_id
left join app.notification_types k on k.type = s.type
where not exists (
  select from app.vote_notice_states t
  where t.author_id = s.author_id and t.variation_id = s.guide_id and t.type = s.type
);

insert into app.vote_notice_voters (author_id, variation_id, type, voter_id)
select w.author_id, w.guide_id, w.type, w.voter_id
from public.notification_voters w
join app.accounts a on a.id = w.voter_id
join app.vote_notice_states s
  on s.author_id = w.author_id and s.variation_id = w.guide_id and s.type = w.type;

select pg_temp.link(
  'public.notification_voters',
  jsonb_build_object(
    'author_id', w.author_id, 'guide_id', w.guide_id, 'type', w.type, 'voter_id', w.voter_id
  ),
  'app.vote_notice_voters',
  jsonb_build_object(
    'author_id', t.author_id, 'variation_id', t.variation_id, 'type', t.type, 'voter_id', t.voter_id
  )
)
from public.notification_voters w
join app.vote_notice_voters t
  on t.author_id = w.author_id and t.variation_id = w.guide_id
  and t.type = w.type and t.voter_id = w.voter_id;

select pg_temp.reject(
  'public.notification_voters',
  jsonb_build_object(
    'author_id', w.author_id, 'guide_id', w.guide_id, 'type', w.type, 'voter_id', w.voter_id
  ),
  case when a.id is null then 'ACCOUNT' else 'PARENT' end
)
from public.notification_voters w
left join app.accounts a on a.id = w.voter_id
where not exists (
  select from app.vote_notice_voters t
  where t.author_id = w.author_id and t.variation_id = w.guide_id
    and t.type = w.type and t.voter_id = w.voter_id
);

-- A draft card must name a working draft of the map's owner. Removing the card
-- would change the map, so a map with any other draft card stays out whole.
create temp table reader_boards on commit drop as
select
  b.id,
  case
    when a.id is null then 'ACCOUNT'
    when not app.valid_board(b.board) then 'JSON'
    when drafts.missing > 0 then 'PARENT'
  end as policy,
  drafts.affected
from api.boards b
left join app.accounts a on a.id = b.owner_id
cross join lateral (
  select
    count(*) as missing,
    coalesce(
      jsonb_agg(distinct jsonb_build_object('id', lower(item.card ->> 'accountDraftId')))
        filter (where pg_input_is_valid(item.card ->> 'accountDraftId', 'uuid')),
      '[]'
    ) as affected
  from jsonb_array_elements(
    case when jsonb_typeof(b.board -> 'nodes') = 'array' then b.board -> 'nodes' else '[]' end
  ) as item(card)
  where item.card ? 'accountDraftId'
    and not exists (
      select from app.guide_drafts d
      where d.owner_id = b.owner_id
        and d.id::text = lower(item.card ->> 'accountDraftId')
    )
) as drafts;

insert into app.boards (id, owner_id, name, board, version, updated_at)
select b.id, b.owner_id, b.name, b.board, b.version, b.updated_at
from api.boards b
join pg_temp.reader_boards r on r.id = b.id
where r.policy is null;

select pg_temp.link('api.boards', pg_temp.key(id), 'app.boards', pg_temp.key(id))
from pg_temp.reader_boards
where policy is null;

select pg_temp.reject('api.boards', pg_temp.key(id), policy, affected)
from pg_temp.reader_boards
where policy is not null;

-- Consent for the example catalogue is not consent for the real one.
select pg_temp.skip(
  'api.reading_preferences',
  jsonb_build_object('user_id', p.user_id, 'catalogue', p.catalogue),
  'Example catalogue'
)
from api.reading_preferences p
where p.catalogue = 'seeded';

-- The epoch moves by one, so a tab from before the import cannot add a visit.
insert into app.reading_preferences (account_id, enabled, epoch, version)
select p.user_id, p.enabled, p.epoch + 1, p.version
from api.reading_preferences p
join app.accounts a on a.id = p.user_id
where p.catalogue = 'live'
  and p.epoch between 1 and 9223372036854775806
  and p.version >= 0;

select pg_temp.link(
  'api.reading_preferences',
  jsonb_build_object('user_id', p.user_id, 'catalogue', p.catalogue),
  'app.reading_preferences',
  jsonb_build_object('account_id', t.account_id),
  jsonb_build_object('catalogue', p.catalogue, 'epoch', p.epoch)
)
from api.reading_preferences p
join app.reading_preferences t on t.account_id = p.user_id
where p.catalogue = 'live';

select pg_temp.reject(
  'api.reading_preferences',
  jsonb_build_object('user_id', p.user_id, 'catalogue', p.catalogue),
  case when a.id is null then 'ACCOUNT' else 'VALUE' end,
  (
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id) order by s.id), '[]')
    from api.shelf_items s
    where s.user_id = p.user_id and s.catalogue = 'live' and s.recent
  )
)
from api.reading_preferences p
left join app.accounts a on a.id = p.user_id
where p.catalogue = 'live'
  and not exists (select from app.reading_preferences t where t.account_id = p.user_id);

-- A seeded bookmark with local = 1 names a guide in the account database, not an
-- example. The approved omission does not cover it, so a person must decide.
select pg_temp.skip('api.shelf_items', jsonb_build_object('id', s.id), 'Example catalogue')
from api.shelf_items s
where s.catalogue = 'seeded'
  and (s.recent or s.work ->> 'local' is null);

select pg_temp.reject('api.shelf_items', jsonb_build_object('id', s.id), 'SPLIT')
from api.shelf_items s
where s.catalogue = 'seeded'
  and not s.recent
  and s.work ->> 'local' is not null;

select pg_temp.reject(
  'api.shelf_items',
  jsonb_build_object('id', s.id),
  case when a.id is null then 'ACCOUNT' else 'JSON' end,
  pg_temp.reader_work_faults(s.work)
)
from api.shelf_items s
left join app.accounts a on a.id = s.user_id
where s.catalogue = 'live'
  and pg_temp.reader_work_faults(s.work) is not null;

-- Old slugs resolve in the source tables. The import can give a community guide a
-- new slug, and an old bookmark must not open that guide by coincidence.
create temp table reader_places on commit drop as
with valid as materialized (
  select
    s.id, s.user_id, s.recent, s.recorded_at, s.work,
    case
      when s.work ->> 'kind' = 'map' and s.work ->> 'slug' = 'world' then 'world'
      when s.work ->> 'kind' = 'map' then 'path'
      when s.work ->> 'edition' is not null then 'edition'
      when s.work ->> 'variant' is not null then 'variation'
      else 'family'
    end::app.place_kind as target_kind
  from api.shelf_items s
  where s.catalogue = 'live'
    and pg_temp.reader_work_faults(s.work) is null
)
select
  p.id, p.user_id, p.recent, p.recorded_at, p.work, p.target_kind,
  coalesce(b.id, taught.family_id) as family_id,
  coalesce(g.id, taught.id) as variation_id,
  e.id as edition_id,
  o.id as path_id,
  case
    when a.id is null then 'ACCOUNT'
    when b.id is not null and not exists (
      select from app.guide_families f where f.id = b.id
    ) then 'PARENT'
    when g.id is not null and not exists (
      select from app.guide_variations v where v.id = g.id
    ) then 'PARENT'
    when c.id is not null and e.id is null then 'PARENT'
    when o.id is not null and not exists (
      select from app.paths t where t.id = o.id
    ) then 'PARENT'
    when p.recent and not exists (
      select from app.reading_preferences r where r.account_id = p.user_id
    ) then 'PARENT'
  end as policy,
  '[]'::jsonb as affected
from valid p
left join app.accounts a on a.id = p.user_id
left join public.guide_bases b
  on p.target_kind in ('family', 'variation') and b.slug = p.work ->> 'slug'
left join public.guides g
  on p.target_kind = 'variation' and g.guide_base_id = b.id and g.slug = p.work ->> 'variant'
left join api.community_editions c
  on p.target_kind = 'edition' and c.id::text = lower(p.work ->> 'edition')
left join app.guide_editions e on e.id = c.id
left join app.guide_variations taught on taught.id = e.variation_id
left join public.objectives o
  on p.target_kind = 'path' and o.slug = p.work ->> 'slug';

-- A link with local = 1 and one without can name the same explanation.
-- The newest row stays. Each older one is an exception that names it.
update pg_temp.reader_places p
set policy = 'DERIVE',
  affected = jsonb_build_array(jsonb_build_object('id', ranked.newest))
from (
  select id, first_value(id) over (
    partition by user_id, recent,
      app.place_key(target_kind, family_id, variation_id, edition_id, path_id, work)
    order by recorded_at desc, id desc
  ) as newest
  from pg_temp.reader_places
  where policy is null
) as ranked
where ranked.id = p.id and ranked.newest <> p.id;

-- A missing target keeps its locator and shows as unavailable. An unknown variant
-- keeps its topic but never opens another teacher.
insert into app.saved_places (
  id, account_id, target_kind, family_id, variation_id, edition_id, path_id,
  place, label, byline_label, locator, saved_at
)
overriding system value
select
  id, user_id, target_kind, family_id, variation_id, edition_id, path_id,
  jsonb_strip_nulls(jsonb_build_object(
    'path', work -> 'path', 'node', work -> 'node', 'focus', work -> 'focus',
    'view', work -> 'view', 'route', work -> 'route', 'planet', work -> 'planet',
    'island', work -> 'island'
  )),
  work ->> 'title', work ->> 'author', work, recorded_at
from pg_temp.reader_places
where not recent and policy is null;

-- Paused history stays. The preference row already refuses new visits.
insert into app.reading_history (
  id, account_id, target_kind, family_id, variation_id, edition_id, path_id,
  place, label, byline_label, locator, visited_at
)
overriding system value
select
  id, user_id, target_kind, family_id, variation_id, edition_id, path_id,
  jsonb_strip_nulls(jsonb_build_object(
    'path', work -> 'path', 'node', work -> 'node', 'focus', work -> 'focus',
    'view', work -> 'view', 'route', work -> 'route', 'planet', work -> 'planet',
    'island', work -> 'island'
  )),
  work ->> 'title', work ->> 'author', work, recorded_at
from pg_temp.reader_places
where recent and policy is null;

-- The old key holds reading choices. It can be computed again from the locator,
-- so the ledger keeps only the catalogue.
select pg_temp.link(
  'api.shelf_items',
  jsonb_build_object('id', id),
  case when recent then 'app.reading_history' else 'app.saved_places' end,
  jsonb_build_object('id', id),
  jsonb_build_object('catalogue', 'live')
)
from pg_temp.reader_places
where policy is null;

select pg_temp.reject('api.shelf_items', jsonb_build_object('id', id), policy, affected)
from pg_temp.reader_places
where policy is not null;
