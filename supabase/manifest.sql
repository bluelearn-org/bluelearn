-- Run as the local database owner after migrations, before loading example data.
select c.oid::regclass as relation, c.relrowsecurity as row_security,
       string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
         || case when a.attnotnull then ' not null' else '' end, ', ' order by a.attnum) as columns
from pg_class c
join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
where c.relnamespace in ('app'::regnamespace, 'app_import'::regnamespace) and c.relkind = 'r'
group by c.oid
order by c.oid::regclass::text;

select p.oid::regprocedure as signature, pg_get_function_result(p.oid) as result,
       has_function_privilege('anon', p.oid, 'execute') as anonymous,
       has_function_privilege('authenticated', p.oid, 'execute') as signed_in
from pg_proc p
where p.pronamespace = 'app_api'::regnamespace
order by p.oid::regprocedure::text;

select slug, label from app.disclaimers order by slug;

select type, category, default_enabled from app.notification_types order by type;

select id, public, file_size_limit, allowed_mime_types
from storage.buckets where id in ('media', 'drafts', 'protected') order by id;

select policyname, roles, cmd, qual, with_check
from pg_policies where schemaname = 'storage' and tablename = 'objects'
order by policyname;
