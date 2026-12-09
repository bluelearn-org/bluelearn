create extension if not exists pg_trgm with schema extensions;

create function public.search_published_content(
  p_collection text,
  p_query text,
  p_page integer,
  p_per_page integer,
  p_knowledge_type text default null
)
returns table (found bigint, ids uuid[])
language sql
stable
security invoker
set search_path = ''
as $$
  with candidates as (
    select g.id, g.title, tags.names, g.summary
    from public.published_guides g
    cross join lateral (
      select string_agg(distinct s.name, ' ' order by s.name) as names
      from public.guide_revision_subjects grs
      join public.subjects s on s.id = grs.subject_id
      where grs.guide_revision_id = g.revision_id and s.slug is not null
    ) tags
    where p_collection = 'guides' and g.base_slug is not null and g.title is not null
      and (p_knowledge_type is null or g.knowledge_type::text = p_knowledge_type)

    union all

    select o.id, r.title, null, r.summary
    from public.objectives o
    join public.objective_revisions r on r.id = o.current_revision_id
    where p_collection = 'objectives' and p_knowledge_type is null
      and o.status = 'published' and o.slug is not null
      and r.status = 'published' and r.title is not null
  ), terms as (
    select plainto_tsquery('pg_catalog.english', btrim(p_query)) as query
  ), search_query as (
    select case when numnode(query) > 0 then (query::text || ':*')::tsquery else query end as query
    from terms
  ), documents as materialized (
    select id, title,
      setweight(to_tsvector('pg_catalog.english', title), 'A') ||
      setweight(to_tsvector('pg_catalog.english', coalesce(names, '')), 'B') ||
      setweight(to_tsvector('pg_catalog.english', coalesce(summary, '')), 'D') as document
    from candidates
  ), word_matches as (
    select id, title, ts_rank(document, query) as score
    from documents cross join search_query
    where document @@ query
  ), fuzzy_scores as materialized (
    select id, title, extensions.word_similarity(btrim(p_query), concat_ws(' ', title, names)) as score
    from candidates
    where length(btrim(p_query)) >= 3 and not exists (select 1 from word_matches)
  ), matches as (
    select id, title, score from word_matches

    union all

    select id, title, score from fuzzy_scores where score >= 0.5
  )
  select (select count(*) from matches), array(
    select id from matches
    order by lower(title) = lower(btrim(p_query)) desc, score desc, lower(title), id
    limit least(p_per_page, 50)
    offset (p_page::bigint - 1) * least(p_per_page, 50)
  );
$$;

revoke all on function public.search_published_content(text, text, integer, integer, text) from public, service_role;

grant execute on function public.search_published_content(text, text, integer, integer, text) to anon, authenticated;
