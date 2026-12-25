-- The manifest records bytes that were read earlier. Every use below joins it
-- to the current source row and the current Storage row, so an old manifest is
-- refused instead of trusted.
do $$
begin
  if (select count(*) from media_manifest) <> 1 or exists (
    select from media_manifest
    where data <> '{}'::jsonb and data->>'format' is distinct from 'bluelearn.media/1'
  ) then
    raise exception 'The media manifest is not one supported document.';
  end if;
end;
$$;

create temporary table media_evidence as
select x.*, o.owner_id, coalesce(
  o.version is not distinct from x.version and (o.metadata->>'size')::bigint = x.size
    and o.metadata->>'mimetype' = x.mime_type,
  false
) as is_current
from (
  select 'public.media_assets' as relation, a.id, null::text as placeholder, a.bucket, a.object_key,
         a.object_id, a.version, a.state, a.size, a.sha256, a.mime_type
  from media_manifest m cross join lateral jsonb_to_recordset(coalesce(m.data->'assets', '[]')) as a(
    id uuid, bucket text, object_key text, object_id uuid, version text, state text,
    size bigint, sha256 text, mime_type text
  )
  union all
  select i.relation, i.id, i.placeholder, i.bucket, i.object_key,
         i.object_id, i.version, i.state, i.size, i.sha256, i.mime_type
  from media_manifest m cross join lateral jsonb_to_recordset(coalesce(m.data->'inline', '[]')) as i(
    relation text, id uuid, placeholder text, bucket text, object_key text, object_id uuid,
    version text, state text, size bigint, sha256 text, mime_type text
  )
) x left join storage.objects o
  on o.id = x.object_id and o.bucket_id = x.bucket and o.name = x.object_key;

create unique index media_evidence_source
  on media_evidence (relation, id, placeholder) nulls not distinct;

select pg_temp.reject('storage.buckets', jsonb_build_object('id', w.id), 'media_bucket_access')
from (values ('media'), ('drafts'), ('protected')) as w(id)
left join storage.buckets b on b.id = w.id
where b.public is distinct from (w.id = 'media');

-- Old Markdown holds the public address. A text can name an object without a
-- revision_assets row, and that use counts for access as well.
create temporary table media_mentions as
select distinct r.id as revision_id, m.found[1] as object_key
from public.guide_revisions r cross join lateral regexp_matches(
  r.body, '/(?:object|render/image)/public/media/([A-Za-z0-9/_.-]+)', 'g'
) as m(found)
where not r.is_purged
union
select e.id, m.found[1]
from api.community_editions e cross join lateral regexp_matches(
  e.html, '/(?:object|render/image)/public/media/([A-Za-z0-9/_.-]+)', 'g'
) as m(found);

create temporary table media_uses as
select s.asset_id, s.revision_id, s.is_linked,
  coalesce(e.access = 'purged', false) as is_purged,
  coalesce(e.published_at is not null and e.access = 'available'
    and v.state <> 'withdrawn' and f.state <> 'withdrawn', false) as is_public,
  exists (
    select from app.disclaimers m where m.slug = 'mature' and (
      exists (
        select from app.variation_disclaimers w
        where w.disclaimer_id = m.id and w.variation_id = coalesce(e.variation_id, d.variation_id)
      ) or exists (
        select from app.edition_disclaimers w where w.disclaimer_id = m.id and w.edition_id = e.id
      ) or exists (
        select from app.draft_disclaimers w where w.disclaimer_id = m.id and w.draft_id = d.id
      )
    )
  ) as is_mature
from (
  select asset_id, revision_id, true as is_linked from public.revision_assets
  union all
  select distinct a.id, m.revision_id, false
  from media_mentions m join public.media_assets a
    on a.storage_key in (m.object_key, rtrim(m.object_key, '.'))
  where not exists (
    select from public.revision_assets l where l.asset_id = a.id and l.revision_id = m.revision_id
  )
) s
left join app.guide_editions e on e.id = s.revision_id
left join app.guide_drafts d on d.id = s.revision_id
left join app.guide_variations v on v.id = e.variation_id
left join app.guide_families f on f.id = v.family_id;

select pg_temp.reject(case when exists (select from api.community_editions e where e.id = m.revision_id)
    then 'api.community_editions' else 'public.guide_revisions' end,
  pg_temp.key(m.revision_id), 'media_reference_broken',
  jsonb_build_array('app.media_assets'))
from media_mentions m
where not exists (
  select from public.media_assets a where a.storage_key in (m.object_key, rtrim(m.object_key, '.'))
);

-- A purge removes the bytes on purpose. Any other missing file was gone before
-- the copy, which media.ts and the capture both prove. Its record stays, so the
-- image shows as missing, as it did before.
-- The first site made every upload public. An image that nobody published stays
-- where it is, because going back needs it, and the ledger names it.
create temporary table media_catalogue as
select s.id, s.storage_key, s.created_at, pg_temp.credit(s.uploaded_by) as credit_id,
  e.size, e.sha256, e.mime_type, coalesce(u.unlinked, 0) as unlinked,
  case
    when e.state = 'missing' and u.is_purged then 'deleted'
    when e.state = 'missing' then 'missing'
    when u.asset_id is null then 'unreferenced'
    when not u.is_public then 'unpublished'
  end as exposure,
  case
    when e.id is null then 'media_evidence_missing'
    when e.bucket <> 'media' or e.object_key <> s.storage_key then 'media_evidence_stale'
    when s.uploaded_by is not null and pg_temp.credit(s.uploaded_by) is null then 'media_credit_missing'
    when e.state = 'missing' and not exists (
      select from storage.objects o where o.bucket_id = 'media' and o.name = s.storage_key
    ) then null
    when e.state = 'missing' then 'media_object_missing'
    when e.state = 'unreadable' then 'media_object_unreadable'
    when e.state = 'invalid' then 'media_type_invalid'
    when e.state is distinct from 'verified' then 'media_bytes_changed'
    when not e.is_current then 'media_evidence_stale'
    when u.is_mature then 'media_protected_public'
    when u.is_purged then 'media_purged_public'
  end as policy
from public.media_assets s
left join media_evidence e on e.relation = 'public.media_assets' and e.id = s.id
left join (
  select asset_id, bool_or(is_public) as is_public, bool_or(is_mature) as is_mature,
         bool_and(is_purged) as is_purged, count(*) filter (where not is_linked) as unlinked
  from media_uses group by asset_id
) u on u.asset_id = s.id;

insert into app.media_assets (id, bucket, object_key, uploader_credit_id, mime_type, byte_size, sha256, created_at)
select id, 'media', storage_key, credit_id, mime_type, size, decode(sha256, 'hex'), created_at
from media_catalogue where policy is null;

select pg_temp.link('public.media_assets', pg_temp.key(id), 'app.media_assets', pg_temp.key(id),
  nullif(jsonb_strip_nulls(jsonb_build_object('exposure', exposure, 'unlinked_uses', nullif(unlinked, 0))), '{}'))
from media_catalogue where policy is null;

select pg_temp.reject('public.media_assets', pg_temp.key(c.id), c.policy, coalesce((
  select jsonb_agg(jsonb_build_object('revision_id', l.revision_id, 'asset_id', l.asset_id) order by l.revision_id)
  from public.revision_assets l where l.asset_id = c.id
), '[]'))
from media_catalogue c where c.policy is not null;

insert into app.edition_assets (edition_id, asset_id)
select l.revision_id, l.asset_id
from public.revision_assets l
join media_catalogue c on c.id = l.asset_id and c.policy is null
join app.guide_editions e on e.id = l.revision_id;

insert into app.draft_assets (draft_id, asset_id)
select l.revision_id, l.asset_id
from public.revision_assets l
join media_catalogue c on c.id = l.asset_id and c.policy is null
join app.guide_drafts d on d.id = l.revision_id;

select pg_temp.link('public.revision_assets',
  jsonb_build_object('revision_id', edition_id, 'asset_id', asset_id),
  'app.edition_assets', jsonb_build_object('edition_id', edition_id, 'asset_id', asset_id))
from app.edition_assets;

select pg_temp.link('public.revision_assets',
  jsonb_build_object('revision_id', draft_id, 'asset_id', asset_id),
  'app.draft_assets', jsonb_build_object('draft_id', draft_id, 'asset_id', asset_id))
from app.draft_assets;

select pg_temp.reject('public.revision_assets',
  jsonb_build_object('revision_id', l.revision_id, 'asset_id', l.asset_id),
  case when c.policy is null then 'media_parent_missing' else 'media_asset_rejected' end)
from public.revision_assets l
left join media_catalogue c on c.id = l.asset_id
where c.policy is not null or not (
  exists (select from app.guide_editions e where e.id = l.revision_id)
  or exists (select from app.guide_drafts d where d.id = l.revision_id)
);

-- The Next line kept each image as a data URL inside its row. Hash the current
-- value again, so a draft that changed after the copy cannot pass.
create temporary table media_inline as
select s.relation, s.id, s.placeholder, s.credit_id, s.created_at, e.object_id, e.bucket, e.object_key,
  e.size, e.sha256, e.mime_type,
  case
    when not s.has_parent then 'media_parent_missing'
    when b.bytes is null then 'media_inline_invalid'
    when e.id is null then 'media_evidence_missing'
    when e.state = 'missing' then 'media_object_missing'
    when e.state = 'unreadable' then 'media_object_unreadable'
    when e.state is distinct from 'verified' then 'media_bytes_changed'
    when not e.is_current then 'media_evidence_stale'
    when not coalesce(case s.relation
      when 'api.draft_details' then e.bucket = 'drafts' and starts_with(e.object_key, s.owner_id::text || '/import/')
      else e.bucket = 'protected'
    end, false) then 'media_access_invalid'
    when s.relation = 'api.draft_details' and e.owner_id <> s.owner_id::text then 'media_owner_conflict'
    when not starts_with(s.value, 'data:' || e.mime_type || ';base64,')
      or octet_length(b.bytes) <> e.size or encode(sha256(b.bytes), 'hex') <> e.sha256
      then 'media_bytes_changed'
  end as policy
from (
  select 'api.draft_details' as relation, s.revision_id as id, i.key as placeholder, i.value,
    d.id is not null as has_parent, d.owner_id, pg_temp.credit(d.owner_id) as credit_id,
    d.created_at
  from api.draft_details s
  left join app.guide_drafts d on d.id = s.revision_id
  cross join lateral jsonb_each_text(
    case jsonb_typeof(s.details->'images') when 'object' then s.details->'images' else '{}' end
  ) i
  union all
  select 'api.community_editions', s.id, i.key, i.value,
    e.id is not null, null, e.credit_id, e.published_at
  from api.community_editions s
  left join app.guide_editions e on e.id = s.id
  cross join lateral jsonb_each_text(case jsonb_typeof(s.images) when 'object' then s.images else '{}' end) i
) s
left join media_evidence e on e.relation = s.relation and e.id = s.id and e.placeholder = s.placeholder
cross join lateral (
  select case
    when s.has_parent and s.placeholder ~ '^image-[0-9]{1,10}-[0-9]{1,10}$' and s.value ~
      '^data:image/(?:png|jpeg|webp);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$'
    then decode(split_part(s.value, ',', 2), 'base64')
  end as bytes
  offset 0
) b;

select pg_temp.reject('api.draft_details', jsonb_build_object('revision_id', revision_id), 'media_inline_invalid')
from api.draft_details
where details ? 'images' and jsonb_typeof(details->'images') <> 'object';

select pg_temp.reject('api.community_editions', pg_temp.key(id), 'media_inline_invalid')
from api.community_editions where jsonb_typeof(images) <> 'object';

select pg_temp.reject(relation,
  jsonb_build_object(case relation when 'api.draft_details' then 'revision_id' else 'id' end, id),
  policy, jsonb_agg(placeholder order by placeholder))
from media_inline where policy is not null
group by relation, id, policy;

-- Editions of one guide share an object when the bytes are the same.
insert into app.media_assets (id, bucket, object_key, uploader_credit_id, mime_type, byte_size, sha256, created_at)
select distinct on (bucket, object_key)
  pg_temp.new_id('media.inline', jsonb_build_object('bucket', bucket, 'object_key', object_key)),
  bucket, object_key, credit_id, mime_type, size, decode(sha256, 'hex'), created_at
from media_inline where policy is null
order by bucket, object_key, created_at, id;

insert into app.edition_assets (edition_id, asset_id, placeholder)
select id, pg_temp.new_id('media.inline', jsonb_build_object('bucket', bucket, 'object_key', object_key)), placeholder
from media_inline where policy is null and relation = 'api.community_editions';

insert into app.draft_assets (draft_id, asset_id, placeholder)
select id, pg_temp.new_id('media.inline', jsonb_build_object('bucket', bucket, 'object_key', object_key)), placeholder
from media_inline where policy is null and relation = 'api.draft_details';

-- The copy used the service key, which records no owner. The read policy for
-- drafts compares this column with the reader's account. Only a copy that has
-- no owner is claimed, so no legacy object and no earlier claim can change.
update storage.objects o set owner_id = d.owner_id::text
from media_inline i join app.guide_drafts d on d.id = i.id
where i.relation = 'api.draft_details' and i.policy is null
  and o.id = i.object_id and o.bucket_id = 'drafts' and o.owner_id is null;

-- Deleting an account removes its images with the owner's own token, and Storage
-- compares this column. A file that has an owner keeps it.
update storage.objects o set owner_id = s.uploaded_by::text
from public.media_assets s
where o.bucket_id = 'media' and o.name = s.storage_key and o.owner_id is null
  and s.uploaded_by is not null;

-- Storage has no source row to map, so each object that nothing names is an
-- exception. A draft edited before a refresh leaves its earlier private copy.
-- At most its author can read that copy, so only the manifest records it.
select pg_temp.reject('storage.objects', pg_temp.key(o.id),
  case when o.bucket_id = 'media' and starts_with(o.name, 'import/')
    then 'media_copy_stale' else 'media_object_orphan' end,
  jsonb_build_array(o.bucket_id))
from storage.objects o
where not exists (
  select from public.media_assets a where o.bucket_id = 'media' and a.storage_key = o.name
) and not exists (
  select from media_inline i where i.bucket = o.bucket_id and i.object_key = o.name
) and not (
  o.bucket_id = 'protected' and starts_with(o.name, 'import/')
  or o.bucket_id = 'drafts' and split_part(o.name, '/', 2) = 'import'
);
