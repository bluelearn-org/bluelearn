-- Each plan table gives a policy code to a row that cannot be imported. A row
-- without a code is imported. No plan table holds the text of a guide.

insert into app.subjects (id, name, slug, summary, status, creator_credit_id, created_at)
select id, name, slug, summary, status::text::app.subject_state, pg_temp.credit(creator_id), created_at
from public.subjects;

select pg_temp.link('public.subjects', pg_temp.key(id), 'app.subjects', pg_temp.key(id)) from public.subjects;

-- The source records accepted reviewer edits only through the suggestions that
-- name the resulting revision. The reviewed revision is its parent.
create temporary table catalogue_revisions as
with applied as (
  select applied_revision_id as id,
    (array_agg(distinct revision_id))[1] as reviewed_id,
    count(distinct revision_id) as reviewed_count
  from public.review_suggestions
  where applied_revision_id is not null
  group by applied_revision_id
)
select r.id, r.guide_id,
  case
    when r.status = 'draft' then 'draft'
    when a.id is not null then 'accepted_edits'
    when r.approved_at is not null then 'legacy_approved'
    else 'legacy_submission'
  end as kind,
  coalesce(r.revised_from_revision_id, a.reviewed_id) as parent_id,
  case when r.status = 'submitted' and r.approved_at is not null then (row_number() over (
    partition by r.guide_id, r.status, r.approved_at is null
    order by r.approved_at, r.created_at, r.id
  ))::integer end as number,
  case
    when r.status = 'draft' and (r.approved_at is not null or r.is_purged or a.id is not null)
      or a.id is not null and r.approved_at is null then 'unsupported_revision_state'
    when r.status = 'draft' and r.author_id is null then 'ownerless_draft'
    when r.status = 'submitted' and not r.is_purged and r.body is null then 'missing_body'
    when p.id = r.id or p.status = 'draft' or p.guide_id <> r.guide_id then 'invalid_revision_parent'
    when a.reviewed_count > 1 or a.reviewed_id <> r.revised_from_revision_id
      or a.id is not null and p.author_id is distinct from r.author_id then 'invalid_accepted_edits'
  end as policy
from public.guide_revisions r
left join applied a on a.id = r.id
left join public.guide_revisions p on p.id = coalesce(r.revised_from_revision_id, a.reviewed_id);

with recursive lost as (
  select id from catalogue_revisions where policy is not null
  union
  select child.id from catalogue_revisions child join lost on lost.id = child.parent_id
)
update catalogue_revisions r set policy = 'rejected_parent'
from lost
where lost.id = r.id and r.policy is null;

-- A community guide continues the explanation of its draft. When the draft is
-- gone, the guide becomes its own explanation in a new topic.
create temporary table catalogue_communities as
select c.id, c.draft_id, coalesce(d.guide_id, c.id) as variation_id, d.id is null as is_orphan,
  case
    when d.id is not null and c.author_id is distinct from g.author_id then 'community_author_conflict'
    when d.id is null and not exists (
      select from api.community_editions e where e.guide_id = c.id
    ) then 'community_guide_without_source'
    when d.id is null and exists (select from public.guides other where other.id = c.id) then 'identity_conflict'
  end as policy
from api.community_guides c
left join public.guide_revisions d on d.id = c.draft_id
left join public.guides g on g.id = d.guide_id;

-- Two drafts of one explanation can each have a community guide. Their editions
-- join by time, and each guide keeps its own order even if its times do not.
create temporary table catalogue_editions as
select e.id, e.guide_id, c.variation_id, e.title, e.published_at,
  (coalesce(a.last_number, 0) + row_number() over (
    partition by c.variation_id order by e.reached_at, e.number, e.id
  ))::integer as number,
  case
    when c.policy is not null then 'rejected_parent'
    when exists (select from public.guide_revisions r where r.id = e.id) then 'identity_conflict'
    when exists (select from unnest(e.subjects) as s(label) where s.label is null) then 'unnamed_subject'
    when e.verified_by = g.author_id then 'self_verification'
  end as policy
from (
  select id, guide_id, number, title, subjects, published_at, verified_by,
    max(published_at) over (partition by guide_id order by number) as reached_at
  from api.community_editions
) e
join catalogue_communities c on c.id = e.guide_id
join api.community_guides g on g.id = e.guide_id
left join (
  select guide_id, max(number) as last_number from catalogue_revisions group by guide_id
) a on a.guide_id = c.variation_id;

create temporary table catalogue_newest as
select distinct on (variation_id) variation_id, id, number, published_at
from catalogue_editions
where policy is null
order by variation_id, number desc;

-- The approved pointer keeps the current revision. A purged revision cannot be
-- current, so the ledger keeps that pointer. The community pointer follows the
-- approval unless a community edition is later.
create temporary table catalogue_variations as
select g.id, g.guide_base_id as family_id,
  case
    when g.status = 'archived' then 'withdrawn'
    when n.id is not null then 'published'
    else g.status::text
  end as state,
  r.id as approved_id,
  case when r.id is null or n.published_at > r.approved_at then n.id else r.id end as community_id,
  coalesce(n.number, a.last_number, 0) as last_number
from public.guides g
left join (
  select current.id, current.approved_at
  from public.guide_revisions current
  join catalogue_revisions p on p.id = current.id
  where p.number is not null and p.policy is null and not current.is_purged
) r on r.id = g.current_revision_id
left join catalogue_newest n on n.variation_id = g.id
left join (
  select guide_id, max(number) as last_number from catalogue_revisions group by guide_id
) a on a.guide_id = g.id
union all
select c.id, pg_temp.derived('guide_family', c.id), 'published', null, n.id, coalesce(n.number, 0)
from catalogue_communities c
left join catalogue_newest n on n.variation_id = c.id
where c.is_orphan and c.policy is null;

insert into app.guide_families (
  id, slug, knowledge_type, is_official, state, forked_from_family_id, created_at, updated_at
)
select b.id, b.slug, b.knowledge_type::text::app.knowledge_type, b.is_official,
  (case
    when b.status = 'archived' then 'withdrawn'
    when b.status = 'draft' and exists (
      select from catalogue_variations v join catalogue_newest n on n.variation_id = v.id
      where v.family_id = b.id and v.state = 'published'
    ) then 'published'
    else b.status::text
  end)::app.publication_state,
  b.forked_from_guide_base_id, b.created_at, b.updated_at
from public.guide_bases b;

insert into app.guide_families (id, state, created_at, updated_at)
select v.family_id, 'published', min(e.published_at), max(e.published_at)
from catalogue_communities c
join catalogue_variations v on v.id = c.id
join api.community_editions e on e.guide_id = c.id
where c.is_orphan and c.policy is null
group by v.family_id;

insert into app.guide_variations (
  id, family_id, slug, credit_id, state, last_number, created_at, updated_at
)
select g.id, g.guide_base_id, g.slug, pg_temp.credit(g.author_id), v.state::app.publication_state,
  v.last_number, g.created_at, g.updated_at
from public.guides g
join catalogue_variations v on v.id = g.id;

insert into app.guide_variations (id, family_id, credit_id, state, last_number, created_at, updated_at)
select v.id, v.family_id, pg_temp.credit(g.author_id), 'published', v.last_number, f.created_at, f.updated_at
from catalogue_communities c
join api.community_guides g on g.id = c.id
join catalogue_variations v on v.id = c.id
join app.guide_families f on f.id = v.family_id
where c.is_orphan and c.policy is null;

-- A topic or an explanation that becomes public here needs an address. The first
-- community title gives it, so a later copy of the source gives the same one.
do $$
declare
  guide record;
  stem text;
  address text;
  suffix integer;
begin
  for guide in
    select v.id, v.family_id, first.title,
      coalesce(g.status = 'draft', true) as is_new_variation,
      coalesce(b.status = 'draft', true) as is_new_family
    from app.guide_variations v
    left join public.guides g on g.id = v.id
    left join public.guide_bases b on b.id = v.family_id
    cross join lateral (
      select e.title, e.published_at from catalogue_editions e
      where e.variation_id = v.id and e.policy is null
      order by e.number limit 1
    ) first
    where v.state = 'published'
    order by first.published_at, v.id
  loop
    -- A saved place or a private map accepts at most 256 characters.
    stem := lower(btrim(regexp_replace(guide.title, '[^a-zA-Z0-9]+', '-', 'g'), '-'));
    stem := coalesce(nullif(rtrim(left(stem, 200), '-'), ''), 'guide');

    if guide.is_new_family then
      address := stem;
      suffix := 1;
      while exists (select from app.guide_families f where f.slug = address and f.id <> guide.family_id) loop
        suffix := suffix + 1;
        address := stem || '-' || suffix;
      end loop;
      update app.guide_families f set slug = address where f.id = guide.family_id and f.slug is null;
    end if;

    if guide.is_new_variation then
      address := stem;
      suffix := 1;
      while exists (
        select from app.guide_variations v
        where v.family_id = guide.family_id and v.slug = address and v.id <> guide.id
      ) loop
        suffix := suffix + 1;
        address := stem || '-' || suffix;
      end loop;
      update app.guide_variations v set slug = address where v.id = guide.id and v.slug is null;
    end if;
  end loop;
end;
$$;

insert into app.guide_editions (
  id, variation_id, number, credit_id, title, summary, change_summary, word_count, origin,
  parent_edition_id, access, created_at, published_at, approved_at
)
select r.id, r.guide_id, p.number, pg_temp.credit(r.author_id), r.title, r.summary, r.change_summary,
  r.word_count, p.kind::app.edition_origin, p.parent_id,
  (case when r.is_purged then 'purged' else 'available' end)::app.edition_access,
  r.created_at, r.approved_at, r.approved_at
from catalogue_revisions p
join public.guide_revisions r on r.id = p.id
where p.kind <> 'draft' and p.policy is null;

-- The draft imports as version 1. An edition of exactly that text names the
-- version, so a repeated publication returns the edition.
insert into app.guide_editions (
  id, variation_id, number, credit_id, title, summary, origin,
  source_draft_id, source_draft_version, created_at, published_at
)
select e.id, p.variation_id, p.number, pg_temp.credit(g.author_id), e.title, e.summary, 'community',
  g.draft_id, case when d.updated_at = e.source_updated_at then 1 end, e.published_at, e.published_at
from catalogue_editions p
join api.community_editions e on e.id = p.id
join api.community_guides g on g.id = e.guide_id
left join (
  select r.id, r.updated_at
  from public.guide_revisions r
  join catalogue_revisions draft on draft.id = r.id
  where draft.kind = 'draft' and draft.policy is null
) d on d.id = g.draft_id
where p.policy is null;

insert into app.edition_contents (edition_id, format, body)
select r.id, 'markdown', r.body
from catalogue_revisions p
join public.guide_revisions r on r.id = p.id
where p.kind <> 'draft' and p.policy is null and not r.is_purged;

insert into app.edition_contents (edition_id, format, body)
select e.id, 'html', e.html
from catalogue_editions p
join api.community_editions e on e.id = p.id
where p.policy is null;

insert into app.edition_verifications (edition_id, verifier_credit_id, verified_at)
select e.id, pg_temp.credit(e.verified_by), e.verified_at
from catalogue_editions p
join api.community_editions e on e.id = p.id
where p.policy is null and e.verified_at is not null;

update app.guide_variations v
set approved_edition_id = p.approved_id, community_edition_id = p.community_id
from catalogue_variations p
where p.id = v.id and num_nonnulls(p.approved_id, p.community_id) > 0;

update app.guide_families f
set canonical_variation_id = v.id
from public.guide_bases b
join app.guide_variations v on v.id = b.canonical_guide_id and v.family_id = b.id
where b.id = f.id and v.approved_edition_id is not null;

select pg_temp.reject('public.guides', pg_temp.key(g.id), 'invalid_current_revision',
  jsonb_build_array('app.guide_variations'))
from public.guides g
join catalogue_revisions p on p.id = g.current_revision_id
where p.number is null;

select pg_temp.reject('public.guide_bases', pg_temp.key(b.id), 'invalid_default',
  jsonb_build_array('app.guide_families'))
from public.guide_bases b
join app.guide_families f on f.id = b.id
where b.canonical_guide_id is distinct from f.canonical_variation_id;

-- The source has no pointer history. Each event says where the pointer was when
-- the source was read.
insert into app.pointer_events (id, pointer, family_id, to_id, cause, occurred_at)
select pg_temp.derived('canonical_pointer', f.id), 'canonical', f.id, f.canonical_variation_id, 'import', run.snapshot_at
from app.guide_families f
join app_import.runs run on run.id = current_setting('app.import_run')::uuid
where f.canonical_variation_id is not null;

insert into app.pointer_events (id, pointer, family_id, variation_id, to_id, cause, occurred_at)
select pg_temp.derived(p.pointer || '_pointer', v.id), p.pointer::app.pointer_kind,
  v.family_id, v.id, p.edition_id, 'import', run.snapshot_at
from app.guide_variations v
join app_import.runs run on run.id = current_setting('app.import_run')::uuid
cross join lateral (
  values ('approved', v.approved_edition_id), ('community', v.community_edition_id)
) p(pointer, edition_id)
where p.edition_id is not null;

insert into app.moderation_events (id, target_kind, target_id, action)
select pg_temp.derived(m.kind || '_moderation', m.id), m.kind::app.moderation_target, m.id,
  m.action::app.moderation_action
from (
  select 'family' as kind, b.id, 'withdraw' as action from public.guide_bases b where b.status = 'archived'
  union all
  select 'variation', g.id, 'withdraw' from public.guides g where g.status = 'archived'
  union all
  select 'edition', e.id, 'purge' from app.guide_editions e where e.access = 'purged'
) m;

-- The images have their own import. Only their key is checked here, and they
-- are not copied to this table.
create temporary table catalogue_details as
select d.revision_id as id, s.details, f.fields,
  case
    when p.kind <> 'draft' then 'details_without_draft'
    when p.policy is not null then 'rejected_parent'
    when f.fields is not null then 'invalid_draft_details'
  end as policy
from api.draft_details d
join catalogue_revisions p on p.id = d.revision_id
cross join lateral (select d.details - 'images' as details offset 0) s
cross join lateral (
  select jsonb_agg(distinct invalid.field order by invalid.field) as fields
  from (
    select k.name
    from jsonb_object_keys(s.details) k(name)
    where k.name not in ('tags', 'tagsEdited', 'placement', 'summarySuggested', 'source')
    union all
    select 'tags.' || k.name
    from jsonb_array_elements(
      case when jsonb_typeof(s.details -> 'tags') = 'array' then s.details -> 'tags' else '[]' end
    ) t(tag)
    cross join lateral jsonb_object_keys(case when jsonb_typeof(t.tag) = 'object' then t.tag else '{}' end) k(name)
    where k.name not in ('slug', 'name')
    union all
    select 'placement.' || k.name
    from jsonb_object_keys(
      case when jsonb_typeof(s.details -> 'placement') = 'object' then s.details -> 'placement' else '{}' end
    ) k(name)
    where k.name not in ('mode', 'suggested', 'first', 'second', 'variant')
    union all
    select 'source.' || k.name
    from jsonb_object_keys(
      case when jsonb_typeof(s.details -> 'source') = 'object' then s.details -> 'source' else '{}' end
    ) k(name)
    where not case s.details #>> '{source,kind}'
      when 'guide' then k.name in ('kind', 'slug', 'local', 'variant', 'title', 'author')
      when 'request' then k.name in ('kind', 'id', 'title', 'summary')
      else k.name <> 'kind'
    end
    union all
    -- An absent field gives null here, and null is not a fault.
    select c.name
    from (values
      ('tagsEdited', jsonb_typeof(s.details -> 'tagsEdited') = 'boolean'),
      ('summarySuggested', jsonb_typeof(s.details -> 'summarySuggested') = 'boolean'),
      ('placement', jsonb_typeof(s.details -> 'placement') = 'object'),
      ('source', s.details -> 'source' is null
        or coalesce(s.details #>> '{source,kind}' in ('guide', 'request'), false)),
      ('tags', case jsonb_typeof(s.details -> 'tags') when 'array' then (
        select count(*) <= 64 and count(*) = count(distinct t.tag ->> 'slug')
          and coalesce(bool_and(
            jsonb_typeof(t.tag -> 'slug') is not distinct from 'string'
            and jsonb_typeof(t.tag -> 'name') is not distinct from 'string'
          ), true)
        from jsonb_array_elements(s.details -> 'tags') t(tag)
      ) else s.details -> 'tags' is null end)
    ) c(name, is_valid)
    where not c.is_valid
  ) invalid(field)
) f;

-- The label keeps the whole source, so an unresolved one still tells the writer
-- where the draft came from. Without a variant the source did not record which
-- explanation the writer chose. Without local = 1 the slug belongs to another catalogue.
-- catalogue-links.sql sets the answered request.
insert into app.guide_drafts (
  id, owner_id, variation_id, base_edition_id, source_variation_id, source_label,
  title, summary, body, change_summary, placement, assist, version, created_at, updated_at
)
select r.id, r.author_id, r.guide_id, coalesce(published.id, p.parent_id), origin.id, d.details -> 'source',
  r.title, r.summary, r.body, r.change_summary, d.details -> 'placement',
  nullif(jsonb_strip_nulls(jsonb_build_object(
    'tagsEdited', d.details -> 'tagsEdited', 'summarySuggested', d.details -> 'summarySuggested'
  )), '{}'),
  1, r.created_at, r.updated_at
from catalogue_revisions p
join public.guide_revisions r on r.id = p.id
left join catalogue_details d on d.id = p.id and d.policy is null
left join lateral (
  select g.id
  from public.guide_bases b
  join public.guides g on g.guide_base_id = b.id
  where d.details #>> '{source,kind}' = 'guide' and d.details #>> '{source,local}' = '1'
    and b.slug = d.details #>> '{source,slug}' and g.slug = d.details #>> '{source,variant}'
) origin on true
left join lateral (
  select e.id
  from catalogue_communities c
  join catalogue_editions e on e.guide_id = c.id
  where c.draft_id = p.id and e.policy is null
  order by e.number desc
  limit 1
) published on true
where p.kind = 'draft' and p.policy is null;

insert into app.edition_subjects (edition_id, position, subject_id)
select s.guide_revision_id, row_number() over (partition by s.guide_revision_id order by subject.name, subject.id) - 1,
  subject.id
from public.guide_revision_subjects s
join public.subjects subject on subject.id = s.subject_id
join catalogue_revisions p on p.id = s.guide_revision_id
where p.kind <> 'draft' and p.policy is null;

insert into app.edition_subjects (edition_id, position, label)
select e.id, s.position - 1, s.label
from catalogue_editions p
join api.community_editions e on e.id = p.id
cross join lateral unnest(e.subjects) with ordinality s(label, position)
where p.policy is null;

-- The label stays beside a resolved subject, so the ledger holds no private text.
insert into app.draft_subjects (draft_id, position, subject_id, label, slug_hint)
select d.id, t.position - 1, subject.id, t.tag ->> 'name', t.tag ->> 'slug'
from catalogue_details d
cross join lateral jsonb_array_elements(d.details -> 'tags') with ordinality t(tag, position)
left join public.subjects subject on subject.slug = t.tag ->> 'slug' and subject.status = 'published'
where d.policy is null;

-- A draft can also have subjects from the older editor. They follow its tags.
insert into app.draft_subjects (draft_id, position, subject_id)
select older.draft_id, older.position, older.subject_id
from (
  select s.guide_revision_id as draft_id, s.subject_id,
    (select count(*) from app.draft_subjects t where t.draft_id = s.guide_revision_id)
      + row_number() over (partition by s.guide_revision_id order by subject.name, subject.id) - 1 as position
  from public.guide_revision_subjects s
  join public.subjects subject on subject.id = s.subject_id
  join app.guide_drafts d on d.id = s.guide_revision_id
  where not exists (
    select from app.draft_subjects t where t.draft_id = s.guide_revision_id and t.subject_id = s.subject_id
  )
) older
where older.position < 64;

insert into app.variation_disclaimers (variation_id, disclaimer_id)
select guide_id, disclaimer_id from public.guide_disclaimers;

insert into app.edition_disclaimers (edition_id, disclaimer_id)
select w.guide_revision_id, w.disclaimer_id
from public.guide_revision_disclaimers w
join catalogue_revisions p on p.id = w.guide_revision_id
where p.kind <> 'draft' and p.policy is null;

insert into app.draft_disclaimers (draft_id, disclaimer_id)
select w.guide_revision_id, w.disclaimer_id
from public.guide_revision_disclaimers w
join catalogue_revisions p on p.id = w.guide_revision_id
where p.kind = 'draft' and p.policy is null;

-- Only the exact draft version can supply edition warnings. Do not silently apply
-- the current draft's warnings to an older publication with unknown restrictions.
insert into app.edition_disclaimers (edition_id, disclaimer_id)
select e.id, d.disclaimer_id
from app.guide_editions e join app.draft_disclaimers d on d.draft_id = e.source_draft_id
where e.source_draft_version = 1;

select pg_temp.reject('api.community_editions', pg_temp.key(e.id), 'unknown_warning_version')
from app.guide_editions e
where e.origin = 'community' and e.source_draft_version is null and exists (
  select from app.draft_disclaimers d where d.draft_id = e.source_draft_id
);

-- A former Community guide names its variation. Exact editions have their own IDs.
select pg_temp.reject('api.community_guides', pg_temp.key(c.id), 'ambiguous_community_link')
from catalogue_communities c join app.guide_editions e on e.id = c.id;

insert into app.link_aliases (namespace, locator, target_kind, target_id)
select 'community', c.id::text, 'variation', c.variation_id
from catalogue_communities c where c.policy is null;

select pg_temp.link('api.community_guides', pg_temp.key(c.id), 'app.link_aliases',
  jsonb_build_object('namespace', 'community', 'locator', c.id::text))
from catalogue_communities c where c.policy is null;

-- Every source row gets a link or a rejection from here on. The residue holds
-- only source values that the target does not keep.
select pg_temp.link('public.guide_bases', pg_temp.key(b.id), 'app.guide_families', pg_temp.key(f.id),
  nullif(
    case when b.status = 'draft' and f.state = 'published'
      then jsonb_build_object('status', b.status) else '{}' end
    || case when f.slug is distinct from b.slug then jsonb_build_object('slug', b.slug) else '{}' end,
    '{}'))
from public.guide_bases b
join app.guide_families f on f.id = b.id;

select pg_temp.link('public.guides', pg_temp.key(g.id), 'app.guide_variations', pg_temp.key(v.id),
  nullif(
    case when g.status = 'draft' and v.state = 'published'
      then jsonb_build_object('status', g.status) else '{}' end
    || case when v.slug is distinct from g.slug then jsonb_build_object('slug', g.slug) else '{}' end
    || case when v.approved_edition_id is distinct from g.current_revision_id
      then jsonb_build_object('current_revision_id', g.current_revision_id) else '{}' end,
    '{}'))
from public.guides g
join app.guide_variations v on v.id = g.id;

select pg_temp.reject('public.guide_revisions', pg_temp.key(id), policy,
  jsonb_build_array(case when kind = 'draft' then 'app.guide_drafts' else 'app.guide_editions' end))
from catalogue_revisions
where policy is not null;

select pg_temp.link('public.guide_revisions', pg_temp.key(r.id), 'app.guide_editions', pg_temp.key(r.id),
  jsonb_build_object('updated_at', r.updated_at)
  || case when p.parent_id is distinct from r.revised_from_revision_id
    then jsonb_build_object('revised_from_revision_id', r.revised_from_revision_id) else '{}' end)
from catalogue_revisions p
join public.guide_revisions r on r.id = p.id
where p.kind <> 'draft' and p.policy is null;

select pg_temp.link('public.guide_revisions', pg_temp.key(p.id), 'app.edition_contents',
  jsonb_build_object('edition_id', c.edition_id))
from catalogue_revisions p
join app.edition_contents c on c.edition_id = p.id
where p.policy is null;

select pg_temp.link('public.guide_revisions', pg_temp.key(r.id), 'app.guide_drafts', pg_temp.key(r.id),
  jsonb_build_object('revised_from_revision_id', r.revised_from_revision_id))
from catalogue_revisions p
join public.guide_revisions r on r.id = p.id
where p.kind = 'draft' and p.policy is null;

select pg_temp.reject('api.community_guides', pg_temp.key(id), policy,
  jsonb_build_array('app.guide_variations', 'app.guide_editions'))
from catalogue_communities
where policy is not null;

select pg_temp.link('api.community_guides', pg_temp.key(id), 'app.guide_variations', pg_temp.key(variation_id))
from catalogue_communities
where policy is null;

select pg_temp.link('api.community_guides', pg_temp.key(c.id), 'app.guide_families', pg_temp.key(v.family_id))
from catalogue_communities c
join app.guide_variations v on v.id = c.variation_id
where c.is_orphan and c.policy is null;

select pg_temp.link('api.community_guides', pg_temp.key(c.id), 'app.guide_drafts', pg_temp.key(d.id))
from catalogue_communities c
join app.guide_drafts d on d.id = c.draft_id
where c.policy is null;

select pg_temp.link('api.community_guides', pg_temp.key(newest.guide_id), 'app.guide_editions', pg_temp.key(newest.id))
from (
  select distinct on (guide_id) guide_id, id
  from catalogue_editions
  where policy is null
  order by guide_id, number desc
) newest;

select pg_temp.reject('api.community_editions', pg_temp.key(id), policy, jsonb_build_array('app.guide_editions'))
from catalogue_editions
where policy is not null;

select pg_temp.link('api.community_editions', pg_temp.key(e.id), 'app.guide_editions', pg_temp.key(e.id),
    jsonb_build_object('number', e.number, 'source_updated_at', e.source_updated_at)),
  pg_temp.link('api.community_editions', pg_temp.key(e.id), 'app.edition_contents',
    jsonb_build_object('edition_id', e.id))
from catalogue_editions p
join api.community_editions e on e.id = p.id
where p.policy is null;

select pg_temp.link('api.community_editions', pg_temp.key(p.id), 'app.edition_verifications',
  jsonb_build_object('edition_id', v.edition_id))
from catalogue_editions p
join app.edition_verifications v on v.edition_id = p.id
where p.policy is null;

-- One source row holds the whole list, and the ledger permits one key for each
-- target table. The key names the owner of the list.
select pg_temp.link('api.community_editions', pg_temp.key(p.id), 'app.edition_subjects',
  jsonb_build_object('edition_id', p.id))
from catalogue_editions p
where p.policy is null and exists (select from app.edition_subjects s where s.edition_id = p.id);

select pg_temp.reject('api.draft_details', jsonb_build_object('revision_id', id), policy,
  coalesce(fields, jsonb_build_array('app.guide_drafts')))
from catalogue_details
where policy is not null;

select pg_temp.link('api.draft_details', jsonb_build_object('revision_id', id), 'app.guide_drafts', pg_temp.key(id))
from catalogue_details
where policy is null;

select pg_temp.link('api.draft_details', jsonb_build_object('revision_id', d.id), 'app.draft_subjects',
  jsonb_build_object('draft_id', d.id))
from catalogue_details d
where d.policy is null and exists (
  select from app.draft_subjects s where s.draft_id = d.id and s.slug_hint is not null
);

select pg_temp.link(
  case e.pointer
    when 'canonical' then 'public.guide_bases'
    when 'approved' then 'public.guides'
    else case when shown.origin = 'community' then 'api.community_editions' else 'public.guide_revisions' end
  end,
  pg_temp.key(case e.pointer when 'canonical' then e.family_id when 'approved' then e.variation_id else e.to_id end),
  'app.pointer_events', pg_temp.key(e.id))
from app.pointer_events e
left join app.guide_editions shown on shown.id = e.to_id;

select pg_temp.link(
  case m.target_kind
    when 'family' then 'public.guide_bases'
    when 'variation' then 'public.guides'
    else 'public.guide_revisions'
  end,
  pg_temp.key(m.target_id), 'app.moderation_events', pg_temp.key(m.id))
from app.moderation_events m
where m.target_kind in ('family', 'variation', 'edition');

select pg_temp.link('public.guide_disclaimers', jsonb_build_object('guide_id', guide_id, 'disclaimer_id', disclaimer_id),
  'app.variation_disclaimers', jsonb_build_object('variation_id', guide_id, 'disclaimer_id', disclaimer_id))
from public.guide_disclaimers;

select case
  when p.policy is not null then pg_temp.reject('public.guide_revision_disclaimers', source.row_key, 'rejected_parent')
  when p.kind = 'draft' then pg_temp.link('public.guide_revision_disclaimers', source.row_key, 'app.draft_disclaimers',
    jsonb_build_object('draft_id', p.id, 'disclaimer_id', w.disclaimer_id))
  else pg_temp.link('public.guide_revision_disclaimers', source.row_key, 'app.edition_disclaimers',
    jsonb_build_object('edition_id', p.id, 'disclaimer_id', w.disclaimer_id))
end
from public.guide_revision_disclaimers w
join catalogue_revisions p on p.id = w.guide_revision_id
cross join lateral (
  select jsonb_build_object('guide_revision_id', w.guide_revision_id, 'disclaimer_id', w.disclaimer_id) as row_key
) source;

select case
  when p.policy is not null then pg_temp.reject('public.guide_revision_subjects', source.row_key, 'rejected_parent')
  when e.edition_id is not null then pg_temp.link('public.guide_revision_subjects', source.row_key, 'app.edition_subjects',
    jsonb_build_object('edition_id', e.edition_id, 'position', e.position))
  when d.draft_id is not null then pg_temp.link('public.guide_revision_subjects', source.row_key, 'app.draft_subjects',
    jsonb_build_object('draft_id', d.draft_id, 'position', d.position))
  else pg_temp.reject('public.guide_revision_subjects', source.row_key, 'too_many_subjects',
    jsonb_build_array('app.draft_subjects'))
end
from public.guide_revision_subjects s
join catalogue_revisions p on p.id = s.guide_revision_id
left join app.edition_subjects e on e.edition_id = s.guide_revision_id and e.subject_id = s.subject_id
left join app.draft_subjects d on d.draft_id = s.guide_revision_id and d.subject_id = s.subject_id
cross join lateral (
  select jsonb_build_object('guide_revision_id', s.guide_revision_id, 'subject_id', s.subject_id) as row_key
) source;
