-- The list, reader, and vote target use the same published revision. This
-- view contains no manuscript. Either set of disclaimers can restrict it.
create view api.reader_editions as
select b.id as base_id, b.slug, b.is_official,
       coalesce(g.id = b.canonical_guide_id, false) as is_canonical,
       g.id as guide_id, g.slug as variant, g.author_id,
       coalesce(p.username, '') as author,
       r.id as revision_id, coalesce(r.title, 'Untitled guide') as title,
       r.approved_at as created_at, r.word_count,
       array(
         select d.slug from public.disclaimers d
          where d.id in (
            select gd.disclaimer_id from public.guide_disclaimers gd where gd.guide_id = g.id
            union all
            select rd.disclaimer_id from public.guide_revision_disclaimers rd where rd.guide_revision_id = r.id
          ) order by d.slug
       ) as disclaimers
  from public.guide_bases b
  join public.guides g on g.guide_base_id = b.id
  join public.guide_revisions r on r.id = g.current_revision_id and r.guide_id = g.id
  left join public.profiles p on p.id = g.author_id
 where b.status = 'published' and g.status = 'published'
   and b.slug is not null and g.slug is not null
   and r.status = 'submitted' and r.approved_at is not null and not r.is_purged;

create function api.reader_access(p_user_id uuid, p_mature boolean, p_confirmed boolean)
returns text language sql stable as $$
  select case
    when s.status is distinct from 'active' then 'inactive'
    when not p_mature then 'allowed'
    when a.date_of_birth is null then 'date_of_birth_required'
    when extract(year from age((now() at time zone 'UTC')::date, a.date_of_birth)) < 18 then 'underage'
    when not p_confirmed then 'confirmation_required'
    else 'allowed'
  end
  from (values (p_user_id)) as u(id)
  left join public.user_statuses s on s.user_id = u.id
  left join public.account_details a on a.user_id = u.id;
$$;
