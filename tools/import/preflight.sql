select pg_temp.reject('public.profiles', pg_temp.key(p.id), 'duplicate_username', jsonb_build_array('app.accounts'))
from public.profiles p join (
  select lower(username) as name from public.profiles group by lower(username) having count(*) > 1
) collisions on collisions.name = lower(p.username);

select pg_temp.reject('public.profiles', pg_temp.key(p.id), 'missing_or_deleted_auth',
  jsonb_build_array('app.accounts', 'app.credits'))
from public.profiles p left join auth.users u on u.id = p.id
where u.id is null or u.deleted_at is not null;

select pg_temp.reject('auth.users', pg_temp.key(u.id), 'missing_profile')
from auth.users u left join public.profiles p on p.id = u.id
where u.deleted_at is null and p.id is null;

select pg_temp.reject('public.profiles', pg_temp.key(p.id), 'restriction_conflict',
  jsonb_build_array('app.accounts', 'app.account_roles'))
from public.profiles p left join public.user_statuses s on s.user_id = p.id
where p.is_suspended is distinct from coalesce(s.status = 'suspended', false);

select pg_temp.reject('public.notification_types', jsonb_build_object('type', coalesce(n.type, a.type)), 'notice_default')
from public.notification_types n full join app.notification_types a on a.type = n.type
where (n.category::text, n.default_enabled) is distinct from (a.category::text, a.default_enabled);

select pg_temp.reject('public.disclaimers', jsonb_build_object('slug', d.slug), 'missing_warning')
from (values ('medical'), ('financial'), ('legal'), ('mature'), ('profanity')) as d(slug)
where not exists (select from public.disclaimers s where s.slug = d.slug);

select pg_temp.reject('public.guide_bases', pg_temp.key(f.id), 'invalid_default', jsonb_build_array('app.guide_variations'))
from public.guide_bases f
where f.canonical_guide_id is not null and not exists (
  select from public.guides g join public.guide_revisions r on r.id = g.current_revision_id
  where g.id = f.canonical_guide_id and g.guide_base_id = f.id and r.guide_id = g.id
    and r.approved_at is not null and not r.is_purged
);

select pg_temp.reject('public.guides', pg_temp.key(g.id), 'invalid_current_revision')
from public.guides g where g.current_revision_id is not null and not exists (
  select from public.guide_revisions r where r.id = g.current_revision_id and r.guide_id = g.id
);

-- The first site also leaves the status row behind when it deletes an account.
insert into abandoned
select 'public.user_statuses', jsonb_build_object('user_id', s.user_id)
from public.user_statuses s
where not exists (select from public.profiles p where p.id = s.user_id)
  and not exists (select from auth.users u where u.id = s.user_id);

select pg_temp.reject('public.user_statuses', jsonb_build_object('user_id', s.user_id), 'orphan_status',
  jsonb_build_array('app.accounts'))
from public.user_statuses s where not exists (select from public.profiles p where p.id = s.user_id);

insert into abandoned
with guide as (
  select id from public.guide_revisions where status = 'draft' and author_id is null
), path as (
  select id from public.objective_revisions where status = 'draft' and author_id is null
)
select 'public.guide_revisions', pg_temp.key(id) from guide
union all
select 'public.guide_revision_subjects',
  jsonb_build_object('guide_revision_id', guide_revision_id, 'subject_id', subject_id)
from public.guide_revision_subjects where guide_revision_id in (select id from guide)
union all
select 'public.guide_revision_disclaimers',
  jsonb_build_object('guide_revision_id', guide_revision_id, 'disclaimer_id', disclaimer_id)
from public.guide_revision_disclaimers where guide_revision_id in (select id from guide)
union all
select 'public.revision_assets', jsonb_build_object('revision_id', revision_id, 'asset_id', asset_id)
from public.revision_assets where revision_id in (select id from guide)
union all
select 'public.objective_revisions', pg_temp.key(id) from path
union all
select 'public.objective_revision_nodes', pg_temp.key(id)
from public.objective_revision_nodes where revision_id in (select id from path)
union all
select 'public.objective_revision_edges',
  jsonb_build_object('revision_id', revision_id, 'from_node_id', from_node_id, 'to_node_id', to_node_id)
from public.objective_revision_edges where revision_id in (select id from path)
union all
select 'public.objective_revision_node_orders',
  jsonb_build_object('revision_id', revision_id, 'target_node_id', target_node_id, 'node_id', node_id)
from public.objective_revision_node_orders where revision_id in (select id from path)
union all
select 'public.objective_revision_subjects',
  jsonb_build_object('objective_revision_id', objective_revision_id, 'subject_id', subject_id)
from public.objective_revision_subjects where objective_revision_id in (select id from path);
