-- The first site began to record a status later, so an early account has no row.
-- It treats such an account as active.
insert into app.accounts (id, username, display_name, bio, status, status_changed_at, created_at, updated_at)
select p.id, p.username, p.display_name, p.bio, coalesce(s.status::text, 'active')::app.account_status,
       coalesce(s.updated_at, p.created_at), p.created_at, p.updated_at
from public.profiles p left join public.user_statuses s on s.user_id = p.id;

-- Keep credits opaque and preserve the same random identities through a refreshed copy.
insert into app.credits (id, account_id)
select coalesce(c.id, gen_random_uuid()), p.id
from public.profiles p left join prior_credits c on c.account_id = p.id;

insert into app.account_roles (account_id, role, granted_at)
select user_id, role::text::app.app_role, granted_at from public.user_roles;

insert into app.account_private (account_id, date_of_birth, updated_at)
select user_id, date_of_birth, coalesce((to_jsonb(d)->>'updated_at')::timestamptz,
  (select snapshot_at from app_import.runs where id = current_setting('app.import_run')::uuid))
from public.account_details d;

-- The five required defaults belong only to the empty installation. Legacy IDs win here.
delete from app.disclaimers;

insert into app.disclaimers (id, slug, label, description)
select id, slug, label, description from public.disclaimers;

select pg_temp.link('public.profiles', pg_temp.key(id), 'app.accounts', pg_temp.key(id)),
       pg_temp.link('public.profiles', pg_temp.key(id), 'app.credits', pg_temp.key(pg_temp.credit(id)))
from public.profiles;

select pg_temp.link('public.user_statuses', jsonb_build_object('user_id', s.user_id), 'app.accounts', pg_temp.key(a.id),
       case when s.updated_at is null then '{"updated_at":null}'::jsonb end)
from public.user_statuses s join app.accounts a on a.id = s.user_id;

select pg_temp.link('public.user_roles', jsonb_build_object('user_id', user_id, 'role', role),
       'app.account_roles', jsonb_build_object('account_id', user_id, 'role', role))
from public.user_roles;

select pg_temp.link('public.account_details', jsonb_build_object('user_id', user_id),
       'app.account_private', jsonb_build_object('account_id', user_id),
       case when not (to_jsonb(d) ? 'updated_at') then '{"absent":["updated_at"]}'::jsonb end)
from public.account_details d;

select pg_temp.link('public.disclaimers', pg_temp.key(id), 'app.disclaimers', pg_temp.key(id)) from public.disclaimers;

select pg_temp.link('public.notification_types', jsonb_build_object('type', type),
       'app.notification_types', jsonb_build_object('type', type)) from public.notification_types;
