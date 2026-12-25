import type { Audit } from "./audit";

// Every edition the source holds. Approved revisions take the first numbers of
// their explanation; Community editions take the next ones.
const editions = `
  community as (
    select c.id, c.draft_id, c.author_id, coalesce(g.id, c.id) as variation_id,
      coalesce(g.guide_base_id, c.id) as family_id, c.draft_id is null as orphan
    from api.community_guides c
    left join public.guide_revisions r on r.id = c.draft_id
    left join public.guides g on g.id = r.guide_id
  ),
  source_editions as (
    select r.id, r.guide_id as variation_id, r.author_id, r.title, r.summary, r.change_summary,
      r.word_count, case when applied.parent is not null then 'accepted_edits'
        when r.approved_at is null then 'legacy_submission' else 'legacy_approved' end as origin,
      coalesce(r.revised_from_revision_id,applied.parent) as parent_edition_id, null::uuid as source_draft_id, null::integer as source_draft_version,
      case when r.is_purged then 'purged' else 'available' end as access,
      r.created_at, r.approved_at as published_at, r.approved_at, null::integer as source_number
    from public.guide_revisions r
    left join lateral (
      select revision_id as parent from public.review_suggestions s
      where s.applied_revision_id = r.id group by revision_id order by revision_id limit 1
    ) applied on true
    where r.status = 'submitted'
    union all
    select e.id, c.variation_id, c.author_id, e.title, e.summary, null,
      null, 'community', null, c.draft_id, case when d.id is not null then 1 end,
      'available', e.published_at, e.published_at, null, e.number
    from api.community_editions e
    join community c on c.id = e.guide_id
    left join public.guide_revisions d on d.id = c.draft_id and d.status = 'draft'
      and d.author_id is not null and d.updated_at = e.source_updated_at
  ),
  editions as (
    select s.*, case when s.published_at is not null then row_number() over (
      partition by s.variation_id, s.published_at is null
      order by (s.origin = 'community'), s.published_at, s.created_at, s.source_number, s.id
    ) end as number
    from source_editions s
  )`;

// A purged revision keeps its record but can no longer be a current edition.
const approved = `
  approved as (
    select g.id as variation_id, r.id as edition_id
    from public.guides g
    join public.guide_revisions r on r.id = g.current_revision_id and r.guide_id = g.id
    where r.status = 'submitted' and r.approved_at is not null and not r.is_purged
  )`;

// A credit is compared by its account. A detached credit never equals an absent one.
const credit = (alias: string) =>
  `case when ${alias}.id is not null then coalesce(${alias}.account_id::text, 'detached:' || ${alias}.id::text) end`;

// The contract asks for a generated slug without naming its form, so a usable one is
// reported as generated. An unusable one stays visible and fails the comparison.
const usable = (slug: string) => `coalesce(${slug} ~ '^[^[:space:]/?#%&]+$', false)`;
const slug = (target: string, source: string) => `
  case when ${source} is not null or not ${usable(target)} then ${target} end as slug,
  ${source} is null and ${usable(target)} as generated_slug`;

// The source has no family for an orphan Community guide. Its new family is
// identified by the one explanation it must hold.
const orphanFamilies = `
  orphan_families as (
    select v.family_id, (array_agg(v.id))[1] as variation_id
    from app.guide_variations v
    left join public.guide_bases b on b.id = v.family_id
    where b.id is null
    group by v.family_id having count(*) = 1
  )`;

export async function verify(audit: Audit) {
  await audit.compare("guide_families", ["id"], `
    with ${editions}, ${approved},
    published as (
      select c.family_id, min(e.published_at) as first_at, max(e.published_at) as last_at
      from community c join editions e on e.variation_id = c.variation_id and e.origin = 'community'
      group by c.family_id
    ),
    families as (
      select b.id, b.slug, b.knowledge_type::text as knowledge_type, b.is_official, b.status::text as status,
        a.variation_id as canonical_variation_id, b.forked_from_guide_base_id as forked_from_family_id,
        b.created_at, b.updated_at
      from public.guide_bases b left join approved a on a.variation_id = b.canonical_guide_id
      union all
      select c.id, null, null, false, 'draft', null, null, p.first_at, p.last_at
      from community c left join published p on p.family_id = c.family_id
      where c.orphan
    )
    select f.id, f.slug, f.slug is null and f.status <> 'archived' and p.family_id is not null as generated_slug,
      f.knowledge_type, f.is_official,
      case when f.status = 'archived' then 'withdrawn'
        when f.status = 'draft' and p.family_id is not null then 'published' else f.status end as state,
      f.canonical_variation_id, f.forked_from_family_id, f.created_at, f.updated_at
    from families f left join published p on p.family_id = f.id`, `
    with ${orphanFamilies}
    select coalesce(o.variation_id, f.id) as id, ${slug("f.slug", "b.slug")},
      f.knowledge_type, f.is_official, f.state, f.canonical_variation_id, f.forked_from_family_id,
      f.created_at, f.updated_at
    from app.guide_families f
    left join public.guide_bases b on b.id = f.id
    left join orphan_families o on o.family_id = f.id`);

  await audit.compare("guide_variations", ["id"], `
    with ${editions}, ${approved},
    numbers as (
      select e.variation_id, max(e.number) as last_number,
        min(e.published_at) filter (where e.origin = 'community') as first_at,
        max(e.published_at) filter (where e.origin = 'community') as last_at
      from editions e group by e.variation_id
    ),
    latest as (
      select distinct on (e.variation_id) e.variation_id, e.id
      from editions e left join approved a on a.edition_id = e.id
      where e.origin = 'community' or a.edition_id is not null
      order by e.variation_id, e.published_at desc, (e.origin = 'community') desc, e.number desc
    ),
    variations as (
      select g.id, g.guide_base_id as family_id, g.slug, g.author_id, g.status::text as status, g.created_at, g.updated_at
      from public.guides g
      union all
      select c.id, c.family_id, null, c.author_id, 'draft', n.first_at, n.last_at
      from community c left join numbers n on n.variation_id = c.id
      where c.orphan
    )
    select v.id, v.family_id, v.slug, v.slug is null and v.status <> 'archived' and n.first_at is not null as generated_slug,
      v.author_id::text as credit,
      case when v.status = 'archived' then 'withdrawn'
        when v.status = 'draft' and n.first_at is not null then 'published' else v.status end as state,
      l.id as community_edition_id, a.edition_id as approved_edition_id, null::uuid as derived_from_variation_id,
      coalesce(n.last_number, 0) as last_number, v.created_at, v.updated_at
    from variations v
    left join numbers n on n.variation_id = v.id
    left join latest l on l.variation_id = v.id
    left join approved a on a.variation_id = v.id`, `
    with ${orphanFamilies}
    select v.id, coalesce(o.variation_id, v.family_id) as family_id, ${slug("v.slug", "g.slug")},
      ${credit("c")} as credit, v.state, v.community_edition_id, v.approved_edition_id,
      v.derived_from_variation_id, v.last_number, v.created_at, v.updated_at
    from app.guide_variations v
    left join public.guides g on g.id = v.id
    left join app.credits c on c.id = v.credit_id
    left join orphan_families o on o.family_id = v.family_id`);

  await audit.compare("guide_editions", ["id"], `
    with ${editions}
    select e.id, e.variation_id, e.number, e.author_id::text as credit, e.title, e.summary, e.change_summary,
      e.word_count, e.origin, e.parent_edition_id, null::uuid as restored_from_edition_id,
      e.source_draft_id, e.source_draft_version, e.access, e.created_at, e.published_at, e.approved_at
    from editions e`, `
    select e.id, e.variation_id, e.number, ${credit("c")} as credit, e.title, e.summary, e.change_summary,
      e.word_count, e.origin, e.parent_edition_id, e.restored_from_edition_id,
      e.source_draft_id, e.source_draft_version, e.access, e.created_at, e.published_at, e.approved_at
    from app.guide_editions e left join app.credits c on c.id = e.credit_id`);

  await audit.compare("edition_contents", ["edition_id"], `
    select r.id as edition_id, 'markdown' as format, r.body
    from public.guide_revisions r where r.status = 'submitted' and not r.is_purged
    union all
    select e.id, 'html', e.html from api.community_editions e`);

  await audit.compare("guide_drafts", ["id"], `
    with latest as (
      select distinct on (e.guide_id) e.guide_id, e.id
      from api.community_editions e
      order by e.guide_id, e.published_at desc, e.number desc
    ),
    details as (
      select d.revision_id, d.details, d.details -> 'source' as source from api.draft_details d
    )
    select r.id, r.author_id as owner_id, r.guide_id as variation_id,
      coalesce(l.id, r.revised_from_revision_id) as base_edition_id, null::uuid as restored_from_edition_id,
      v.id as source_variation_id, d.source as source_label, q.id as answers_request_id,
      r.title, r.summary, case when not r.is_purged then r.body end as body, r.change_summary,
      d.details -> 'placement' as placement,
      nullif(jsonb_strip_nulls(jsonb_build_object(
        'tagsEdited', d.details -> 'tagsEdited', 'summarySuggested', d.details -> 'summarySuggested'
      )), '{}') as assist,
      1 as version, r.created_at, r.updated_at
    from public.guide_revisions r
    left join api.community_guides c on c.draft_id = r.id
    left join latest l on l.guide_id = c.id
    left join details d on d.revision_id = r.id
    left join public.guide_bases b on d.source ->> 'kind' = 'guide' and d.source ->> 'local' = '1'
      and b.slug = d.source ->> 'slug'
    left join public.guides v on v.guide_base_id = b.id and v.slug = d.source ->> 'variant'
    left join public.requests q on d.source ->> 'kind' = 'request' and 'local-' || q.id::text = d.source ->> 'id'
    where r.status = 'draft' and r.author_id is not null`, `
    select d.id, d.owner_id, d.variation_id, d.base_edition_id, d.restored_from_edition_id,
      d.source_variation_id, d.source_label, d.answers_request_id, d.title, d.summary, d.body, d.change_summary,
      d.placement, nullif(d.assist, '{}') as assist, d.version, d.created_at, d.updated_at
    from app.guide_drafts d`);

  await audit.compare("edition_verifications", ["edition_id"], `
    select e.id as edition_id, e.verified_by::text as credit, e.verified_at
    from api.community_editions e where e.verified_at is not null`, `
    select v.edition_id, ${credit("c")} as credit, v.verified_at
    from app.edition_verifications v left join app.credits c on c.id = v.verifier_credit_id`);

  await audit.compare("subjects", ["id"], `
    select s.id, s.name, s.slug, s.summary, s.status, s.creator_id::text as credit, s.created_at
    from public.subjects s`, `
    select s.id, s.name, s.slug, s.summary, s.status, ${credit("c")} as credit, s.created_at
    from app.subjects s left join app.credits c on c.id = s.creator_credit_id`);

  await audit.compare("edition_subjects", ["edition_id", "position"], `
    select r.id as edition_id, row_number() over (partition by r.id order by s.name, s.id) - 1 as position,
      s.id as subject_id, null::text as label
    from public.guide_revision_subjects t
    join public.guide_revisions r on r.id = t.guide_revision_id and r.status = 'submitted'
    join public.subjects s on s.id = t.subject_id
    union all
    select e.id, t.position - 1, null, t.label
    from api.community_editions e cross join lateral unnest(e.subjects) with ordinality as t(label, position)`);

  // Tags carry their own order and old subjects sort by name, but nothing orders one group
  // against the other. Each keeps its order, and together they leave no gap.
  await audit.compare("draft_subjects", ["draft_id", "entry"], `
    with drafts as (
      select r.id from public.guide_revisions r where r.status = 'draft' and r.author_id is not null
    ),
    tags as (
      select r.id as draft_id, t.tag ->> 'slug' as slug_hint, t.tag ->> 'name' as name, t.position, s.id as subject_id
      from drafts r
      join api.draft_details d on d.revision_id = r.id
      cross join lateral jsonb_array_elements(d.details -> 'tags') with ordinality as t(tag, position)
      left join public.subjects s on s.slug = t.tag ->> 'slug' and s.status = 'published'
    ),
    entries as (
      select t.draft_id, t.subject_id, t.name as label, t.slug_hint, t.position
      from tags t
      union all
      select r.id, s.id, null, null, row_number() over (partition by r.id order by s.name, s.id)
      from public.guide_revision_subjects o
      join drafts r on r.id = o.guide_revision_id
      join public.subjects s on s.id = o.subject_id
      where not exists (select from tags t where t.draft_id = r.id and t.subject_id = s.id)
    )
    select e.draft_id, coalesce(e.subject_id::text, 'tag:' || e.slug_hint) as entry,
      e.subject_id, e.label, e.slug_hint, e.position as place_in_group, true as contiguous
    from entries e`, `
    select d.draft_id, coalesce(d.subject_id::text, 'tag:' || coalesce(d.slug_hint, d.label)) as entry,
      d.subject_id, d.label, d.slug_hint,
      row_number() over (partition by d.draft_id, d.slug_hint is null order by d.position) as place_in_group,
      d.position = row_number() over (partition by d.draft_id order by d.position) - 1 as contiguous
    from app.draft_subjects d`);

  // A seeded target can hold its own disclaimer IDs, so the slug identifies the warning.
  const warnings = (table: string, column: string, expected: string) =>
    audit.compare(table, [column, "disclaimer"], expected, `
      select w.${column}, d.slug as disclaimer
      from app.${table} w left join app.disclaimers d on d.id = w.disclaimer_id`);

  await warnings("variation_disclaimers", "variation_id", `
    select w.guide_id as variation_id, d.slug as disclaimer
    from public.guide_disclaimers w join public.disclaimers d on d.id = w.disclaimer_id`);
  await warnings("edition_disclaimers", "edition_id", `
    select r.id as edition_id, d.slug as disclaimer
    from public.guide_revision_disclaimers w
    join public.guide_revisions r on r.id = w.guide_revision_id and r.status = 'submitted'
    join public.disclaimers d on d.id = w.disclaimer_id
    union all
    select e.id, d.slug from api.community_editions e
    join api.community_guides c on c.id = e.guide_id
    join public.guide_revisions r on r.id = c.draft_id and r.updated_at = e.source_updated_at
    join public.guide_revision_disclaimers w on w.guide_revision_id = r.id
    join public.disclaimers d on d.id = w.disclaimer_id`);
  await warnings("draft_disclaimers", "draft_id", `
    select r.id as draft_id, d.slug as disclaimer
    from public.guide_revision_disclaimers w
    join public.guide_revisions r on r.id = w.guide_revision_id and r.status = 'draft' and r.author_id is not null
    join public.disclaimers d on d.id = w.disclaimer_id`);

  // The contract gives these records no complete destination. They need a decision
  // even when every target row matches.
  audit.phase = "catalogue_source";
  const unresolved = await audit.rows<{ name: string; code: string; count: number }>(`
    select 'guide_variations' as name, 'community_author_mismatch' as code, count(*)::int as count
    from api.community_guides c
    join public.guide_revisions r on r.id = c.draft_id
    join public.guides g on g.id = r.guide_id
    where c.author_id is distinct from g.author_id or c.author_id is distinct from r.author_id
    union all
    select 'guide_variations', 'current_without_approval', count(*)::int
    from public.guides g join public.guide_revisions r on r.id = g.current_revision_id
    where r.status <> 'submitted' or r.approved_at is null
    union all
    select 'guide_families', 'default_without_approval', count(*)::int
    from public.guide_bases b
    join public.guides g on g.id = b.canonical_guide_id
    left join public.guide_revisions r on r.id = g.current_revision_id and r.status = 'submitted'
    where r.approved_at is null
    union all
    select 'guide_drafts', 'details_without_draft', count(*)::int
    from api.draft_details d join public.guide_revisions r on r.id = d.revision_id
    where r.status <> 'draft'
    union all
    select 'guide_drafts', 'unknown_detail', count(*)::int
    from api.draft_details d
    where d.details - array['images', 'tags', 'tagsEdited', 'placement', 'summarySuggested', 'source'] <> '{}'
      or exists (select from jsonb_array_elements(d.details -> 'tags') as t(tag) where t.tag - array['slug', 'name'] <> '{}')`);

  for (const { name, code, count } of unresolved) audit.fail(name, code, count);
}
