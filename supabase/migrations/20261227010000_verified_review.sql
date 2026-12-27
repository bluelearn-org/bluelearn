-- An edition submitted for review has no public number or publication date.
-- The same immutable source draft/version cannot be published a second way.
alter type app.edition_origin add value 'submission';
-- The original inline check received a PostgreSQL-generated name.
do $$
declare
  original name;
begin
  select conname into strict original from pg_catalog.pg_constraint
    where conrelid = 'app.guide_editions'::regclass and contype = 'c'
      and pg_catalog.pg_get_constraintdef(oid) like '%legacy_submission%';
  execute format('alter table app.guide_editions drop constraint %I', original);
end;
$$;

alter table app.guide_editions
  add constraint guide_editions_publication check (
    origin::text in ('legacy_submission', 'submission') or published_at is not null
  );

-- A request for changes closes this snapshot as rejected. A revision gets a
-- new edition and case, while the writer can distinguish it from a refusal.
alter table app.review_decisions add column changes_requested boolean not null default false
  check (not changes_requested or (decision = 'rejected' and coalesce(notes, '') ~ '[^[:space:]]'));
alter table app.review_cases add column answers_request_id uuid references app.requests (id);

create or replace function app.published_edition(p_actor uuid, p_id uuid, p_version bigint)
returns uuid
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  edition record;
begin
  select e.id, e.published_at into edition from app.guide_editions e
  join app.credits c on c.id = e.credit_id
  where e.source_draft_id = p_id and e.source_draft_version = p_version and c.account_id = p_actor;
  if found and edition.published_at is null then
    raise sqlstate 'PT409' using message = 'This version was submitted. Edit the draft to preview a new version.';
  end if;
  return edition.id;
end;
$$;

-- Both lanes consume the exact preview and copy the same text, subjects and
-- images. Only immediate publication moves pointers or sends a variant notice.
create function app.freeze_draft(
  p_id uuid,
  p_version bigint,
  p_confirmation uuid,
  p_public_for_all boolean,
  p_review boolean,
  out edition uuid,
  out request_id uuid
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  result record;
  draft app.guide_drafts;
  family uuid;
  variation uuid;
  author uuid;
  teacher uuid;
  own_topic uuid;
begin
  if p_public_for_all is not true then
    raise check_violation using message = 'Confirm that everyone can read this edition.';
  end if;

  edition := app.published_edition(actor, p_id, p_version);
  if edition is not null then
    if p_review then
      raise sqlstate 'PT409' using message = 'Edit the published draft before submitting a new version.';
    end if;
    return;
  end if;

  -- The teachers of this topic can get a notice. A deletion locks its account
  -- first, so take them before the topic.
  perform 1 from app.guide_drafts d
  join app.guide_variations v on v.id = d.variation_id
  join app.guide_families f on f.id = v.family_id
  join app.guide_variations t on t.id in (v.id, f.canonical_variation_id)
  join app.credits c on c.id = t.credit_id
  join app.accounts a on a.id = c.account_id
  where d.id = p_id and d.owner_id = actor
  order by a.id
  for key share of a;

  select * into result from app.prepare_publication(actor, p_id, p_version);

  delete from app.publication_confirmations c
    where c.id = p_confirmation and c.draft_id = p_id and c.draft_version = p_version
      and c.base_edition_id is not distinct from result.base_id
      and c.result_digest = result.digest and c.expires_at > clock_timestamp();
  if not found then
    -- The writer saw another public text beside this one, so the page must show
    -- the new one before it asks again.
    if exists (
      select from app.publication_confirmations c
      where c.id = p_confirmation and c.draft_id = p_id and c.draft_version = p_version
        and c.base_edition_id is distinct from result.base_id and c.expires_at > clock_timestamp()
    ) then
      raise sqlstate 'PT412' using message = 'The public guide changed. Compare both texts before publishing.';
    end if;

    raise sqlstate 'PT409' using message = 'Preview this draft again before publishing.';
  end if;

  select * into strict draft from app.guide_drafts d where d.id = p_id;
  select v.id, v.family_id into strict variation, family
    from app.guide_variations v where v.id = draft.variation_id;
  select c.id into strict author from app.credits c where c.account_id = actor;

  if result.is_fork then
    -- An official topic has one explanation, so this guide starts its own topic.
    insert into app.guide_families (knowledge_type, is_official)
      select f.knowledge_type, exists (
        select from app.account_roles r where r.account_id = actor and r.role = 'official'
      )
      from app.guide_families f where f.id = family and f.is_official
      returning id into own_topic;
    family := coalesce(own_topic, family);

    insert into app.guide_variations (family_id, credit_id, derived_from_variation_id)
      values (family, author, variation)
      returning id into variation;
  end if;

  if p_review and exists (
    select from app.guide_editions e join app.review_cases k on k.edition_id = e.id
    where e.variation_id = variation and k.status in ('pending', 'in_review')
  ) then
    raise sqlstate 'PT409' using message = 'This explanation is already under review.';
  end if;

  request_id := (result.request ->> 0)::uuid;
  insert into app.guide_editions (
    variation_id, number, credit_id, title, summary, change_summary, word_count, origin,
    parent_edition_id, restored_from_edition_id, source_draft_id, source_draft_version, published_at
  )
  values (
    variation, case when not p_review then result.number end, author, draft.title, draft.summary, draft.change_summary,
    regexp_count(draft.body, '\S+'), case when p_review then 'submission' else 'community' end::app.edition_origin,
    coalesce(result.base_id, draft.base_edition_id), draft.restored_from_edition_id, p_id, p_version, case when not p_review then now() end
  )
  returning id into edition;
  insert into app.edition_contents (edition_id, format, body) values (edition, 'markdown', draft.body);
  insert into app.edition_subjects (edition_id, position, subject_id, label)
    select edition, t.position, s.id, case when s.id is null then t.label end
    from app.draft_subjects t
    left join app.subjects s on s.id = t.subject_id and s.status = 'published'
    where t.draft_id = p_id and (s.id is not null or btrim(t.label) <> '');
  -- An older draft can hold images without a name. Its text has their address.
  insert into app.edition_assets (edition_id, asset_id, placeholder)
    select edition, a.asset_id, a.placeholder
    from app.draft_assets a
    where a.draft_id = p_id and (a.placeholder is null or result.article -> 'images' ? a.placeholder);

  if p_review then
    if not exists (select from app.edition_subjects t where t.edition_id = edition) then
      raise check_violation using message = 'Add a subject before submitting for review.';
    end if;
    if result.is_fork then
      update app.guide_drafts d set variation_id = variation, base_edition_id = null where d.id = p_id;
    end if;
    return;
  end if;

  update app.guide_families f
    set state = 'published', slug = coalesce(f.slug, app.free_slug(draft.title)), updated_at = now()
    where f.id = family and f.state = 'draft';
  update app.guide_variations v
    set state = 'published', slug = coalesce(v.slug, app.free_slug(draft.title, family)),
      community_edition_id = edition, last_number = result.number, updated_at = now()
    where v.id = variation;
  insert into app.pointer_events (pointer, family_id, variation_id, from_id, to_id, cause, actor_credit_id, occurred_at)
    values (
      'community', family, variation, result.base_id, edition,
      case when draft.restored_from_edition_id is null then 'publish' else 'restore' end::app.pointer_cause,
      author, now()
    );

  -- The version stays, so a repeated request finds this edition.
  update app.guide_drafts d
    set variation_id = variation, base_edition_id = edition, restored_from_edition_id = null
    where d.id = p_id;

  if result.request is not null then
    insert into app.request_answers (request_id, edition_id, answered_at)
      values (request_id, edition, now());
  end if;

  if result.is_fork and own_topic is null then
    select c.account_id into teacher from app.guide_families f
      join app.guide_variations v on v.id = f.canonical_variation_id
      join app.credits c on c.id = v.credit_id
      where f.id = family;

    if teacher is not null then
      perform app.notify(
        teacher, 'variant_created', author, jsonb_build_object('guide_id', variation), null
      );
    end if;
  end if;
end;
$$;

revoke all on function app.freeze_draft(uuid, bigint, uuid, boolean, boolean) from public, anon, authenticated, service_role;

create or replace function app_api.publish_draft(
  p_id uuid,
  p_version bigint,
  p_confirmation uuid,
  p_public_for_all boolean
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select e.edition from app.freeze_draft(p_id, p_version, p_confirmation, p_public_for_all, false) e;
$$;

-- The proposal set stays frozen after a panel opens. The only addition is
-- the panel's own final placement, not another proposal from the reviewer.
create or replace function app.join_review_case()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  joined app.review_cases;
begin
  if tg_op = 'UPDATE' then
    if new.case_id is not distinct from old.case_id then
      return new;
    end if;
  end if;

  select * into joined from app.review_cases where id = new.case_id for share;
  if tg_op = 'INSERT' and joined.status = 'in_review' and new.state = 'applied'
    and new.kind = 'edge_add' and new.edge_type = 'prerequisite' and new.proposer_credit_id is null
    and exists (
      select from app.guide_editions e
      join app.guide_variations v on v.id = e.variation_id
      join app.review_panels p on p.case_id = joined.id and p.closed_at is null
      join app.review_seats s on s.panel_id = p.id and s.status = 'assigned'
      join app.review_decisions d on d.seat_id = s.id and d.decision = 'approved'
      join app.credits c on c.id = s.member_credit_id
      where e.id = joined.edition_id and e.origin::text = 'submission'
        and v.family_id in (new.from_family_id, new.to_family_id)
        and p.target_seat_count = 1 and c.account_id = (select app.reader_id())
        and exists (
          select from app.prerequisite_edges edge
          where edge.from_family_id = new.from_family_id and edge.to_family_id = new.to_family_id
            and edge.edge_type = 'prerequisite' and not edge.is_suspended
        )
    ) then
    return new;
  end if;

  if joined.status in ('approved', 'rejected')
    or exists (select from app.review_panels where case_id = new.case_id) then
    raise check_violation using message = 'This review has started. New proposals cannot join it.';
  end if;

  if not (
    case joined.case_type
      when 'path_change' then new.kind = 'path_revision'
      when 'map_change' then new.kind <> 'path_revision'
      when 'default_choice' then false
      else new.kind in ('edge_add', 'edge_suspend', 'edge_restore')
    end
  ) then
    raise check_violation using message = 'This proposal does not match the type of review.';
  end if;

  if new.kind = 'path_revision' and not exists (
    select from app.path_revisions where id = new.path_revision_id and status = 'proposed'
  ) then
    raise check_violation using message = 'Submit this path version before requesting its review.';
  end if;
  return new;
end;
$$;

create or replace function app.check_case_closure()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  closing uuid := coalesce(to_jsonb(new) ->> 'case_id', to_jsonb(new) ->> 'id')::uuid;
  result text;
begin
  select status::text into result from app.review_cases where id = closing;

  if result not in ('approved', 'rejected')
    or (tg_table_name = 'review_panels' and (to_jsonb(new) ->> 'outcome') is distinct from result)
    or exists (select from app.review_panels where case_id = closing and closed_at is null)
    or not exists (select from app.review_panels where case_id = closing and outcome::text = result) then
    raise check_violation using message = 'A review and its group must close together with the same outcome.';
  end if;
  if exists (
    select from app.graph_proposals
    where case_id = closing
      and not (
        (result = 'rejected' and state = 'declined')
        or (result = 'approved' and state = 'applied')
        or (result = 'approved' and state = 'declined' and kind = 'edge_add' and edge_type = 'prerequisite'
          and exists (
             select from app.review_cases c
             join app.guide_editions e on e.id = c.edition_id
             join app.review_panels p on p.case_id = c.id and p.outcome = 'approved'
             join app.review_seats s on s.panel_id = p.id and s.status = 'completed'
             join app.review_decisions d on d.seat_id = s.id and d.decision = 'approved'
             where c.id = closing and e.origin::text = 'submission' and p.target_seat_count = 1
          ))
      )
  ) then
    raise check_violation using message = 'Every linked proposal must be decided with its review.';
  end if;
  if result = 'approved' and exists (
    select from app.review_suggestions where case_id = closing and status = 'pending'
  ) then
    raise check_violation using message = 'Answer every suggestion before approving this review.';
  end if;
  return null;
end;
$$;

-- Resolve only current Verified topics. A prerequisite points to this topic;
-- a next step points away from it. A topic cannot be on both sides.
create function app.review_placement(p_family uuid, p_prerequisites text[], p_next text[])
returns table (before_id uuid, after_id uuid)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  resolved integer;
begin
  return query
    select case when e.family_slug = any(p_prerequisites) then e.family_id else p_family end,
      case when e.family_slug = any(p_prerequisites) then p_family else e.family_id end
    from app.public_editions e
    where e.is_default and e.family_id <> p_family and e.family_slug = any(p_prerequisites || p_next);
  get diagnostics resolved = row_count;
  if resolved is distinct from cardinality(p_prerequisites) + cardinality(p_next) then
    raise check_violation using message = 'Choose distinct Verified guides other than this topic.';
  end if;
end;
$$;

revoke all on function app.review_placement(uuid, text[], text[]) from public, anon, authenticated, service_role;

create function app_api.submit_draft(
  p_id uuid,
  p_version bigint,
  p_confirmation uuid,
  p_public_for_all boolean,
  p_standards_checked boolean,
  p_prerequisites text[],
  p_next text[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  snapshot record;
  topic uuid;
  author uuid;
  review uuid;
  kind app.case_type;
begin
  if p_standards_checked is not true then
    raise check_violation using message = 'Check the guide against the standards first.';
  end if;
  select * into snapshot from app.freeze_draft(p_id, p_version, p_confirmation, p_public_for_all, true);
  select v.family_id, e.credit_id,
    case when v.approved_edition_id is null then 'guide_publish' else 'guide_edit' end::app.case_type
    into strict topic, author, kind
  from app.guide_editions e join app.guide_variations v on v.id = e.variation_id
  where e.id = snapshot.edition;

  insert into app.review_cases (case_type, edition_id, opened_by_credit_id, answers_request_id)
    values (kind, snapshot.edition, author, snapshot.request_id) returning id into review;
  insert into app.graph_proposals (
    case_id, proposer_credit_id, kind, edge_type, from_family_id, to_family_id, state
  )
    select review, author, 'edge_add', 'prerequisite', before_id, after_id, 'in_review'
    from app.review_placement(topic, p_prerequisites, p_next);
  insert into app.review_panels (case_id, target_seat_count) values (review, 1);
  return review;
end;
$$;

revoke all on function app_api.submit_draft(uuid, bigint, uuid, boolean, boolean, text[], text[]) from public, anon, authenticated, service_role;
grant execute on function app_api.submit_draft(uuid, bigint, uuid, boolean, boolean, text[], text[]) to authenticated;

create function app.is_reviewer(p_account uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select from app.account_roles r join app.accounts a on a.id = r.account_id
    where r.account_id = p_account and a.status = 'active' and r.role in ('verifier', 'admin')
  );
$$;

revoke all on function app.is_reviewer(uuid) from public, anon, authenticated, service_role;

-- Resolve the current panel rather than assuming a case can only ever have one.
create view app.submission_reviews as
select k.id, k.created_at, e.id as edition_id, v.family_id, e.source_draft_id as draft_id,
  e.credit_id, e.title, e.summary, coalesce(app.credit_label(e.credit_id), 'Former author') as author,
  case when d.changes_requested then 'changes' else k.status::text end as status,
  s.member_credit_id, d.notes as note
from app.review_cases k
join app.guide_editions e on e.id = k.edition_id and e.origin::text = 'submission' and e.access = 'available'
join app.guide_variations v on v.id = e.variation_id
join lateral (
  select p.id from app.review_panels p where p.case_id = k.id
  order by p.closed_at desc nulls first, p.opened_at desc, p.id limit 1
) panel on true
left join app.review_seats s on s.panel_id = panel.id and s.status in ('assigned', 'completed')
left join app.review_decisions d on d.seat_id = s.id;

revoke all on app.submission_reviews from public, anon, authenticated, service_role;

create function app_api.my_submissions()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'title', r.title, 'status', r.status, 'note', r.note,
    'edition_id', r.edition_id, 'draft_id', r.draft_id
  ) order by r.created_at desc, r.id), '[]')
  from app.submission_reviews r join app.credits c on c.id = r.credit_id
  where c.account_id = (select app.active_reader());
$$;

revoke all on function app_api.my_submissions() from public, anon, authenticated, service_role;
grant execute on function app_api.my_submissions() to authenticated;

create function app.review_summary(p_review app.submission_reviews, p_credit uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_review.id, 'title', p_review.title, 'author', p_review.author,
    'status', p_review.status, 'created_at', p_review.created_at,
    'mine', coalesce(p_review.member_credit_id = p_credit, false),
    'available', p_review.status = 'pending' and p_review.member_credit_id is null and p_review.credit_id <> p_credit
  );
$$;

revoke all on function app.review_summary(app.submission_reviews, uuid) from public, anon, authenticated, service_role;

create function app_api.review_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor uuid := app.active_reader();
  reviewer uuid;
begin
  if not app.is_reviewer(actor) then
    raise insufficient_privilege using message = 'Only verifiers and admins can open the review queue.';
  end if;
  select id into strict reviewer from app.credits where account_id = actor;
  return (
    select coalesce(jsonb_agg(app.review_summary(r, reviewer) order by r.created_at, r.id), '[]')
    from app.submission_reviews r where r.status in ('pending', 'in_review')
  );
end;
$$;

revoke all on function app_api.review_queue() from public, anon, authenticated, service_role;
grant execute on function app_api.review_queue() to authenticated;

create function app_api.review_detail(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor uuid := app.active_reader();
  reader uuid;
  review app.submission_reviews;
begin
  select id into strict reader from app.credits where account_id = actor;
  select * into review from app.submission_reviews r
    where r.id = p_id and (r.credit_id = reader or app.is_reviewer(actor));
  if not found then
    raise sqlstate 'PT404' using message = 'This review is not available.';
  end if;
  return app.review_summary(review, reader) || jsonb_build_object(
    'edition_id', review.edition_id, 'summary', coalesce(review.summary, ''),
    'body', (select t.body from app.edition_contents t where t.edition_id = review.edition_id),
    'images', app.edition_image_names(review.edition_id),
    'subjects', array(select t.name from app.public_tags t where t.edition_id = review.edition_id order by t.position),
    'prerequisites', array(
      select f.slug from app.graph_proposals g join app.guide_families f on f.id = g.from_family_id
      where g.case_id = p_id and g.to_family_id = review.family_id and g.state <> 'declined' order by f.slug
    ),
    'next', array(
      select f.slug from app.graph_proposals g join app.guide_families f on f.id = g.to_family_id
      where g.case_id = p_id and g.from_family_id = review.family_id and g.state <> 'declined' order by f.slug
    )
  );
end;
$$;

revoke all on function app_api.review_detail(uuid) from public, anon, authenticated, service_role;
grant execute on function app_api.review_detail(uuid) to authenticated;

-- Claim and decision lock the same case and panel, then recheck membership.
-- Do not apply the single-seat decision rule to imported or larger panels.
create function app.lock_review(p_id uuid, out reviewer uuid, out panel uuid, out edition uuid)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor uuid := app.require_active();
  author uuid;
begin
  perform from app.account_roles r where r.account_id = actor and r.role in ('verifier', 'admin') for share;
  if not found then
    raise insufficient_privilege using message = 'Only verifiers and admins can review a guide.';
  end if;
  select id into strict reviewer from app.credits where account_id = actor;
  select p.id, e.id, e.credit_id into panel, edition, author
  from app.review_cases k
  join app.guide_editions e on e.id = k.edition_id and e.origin::text = 'submission' and e.access = 'available'
  join app.review_panels p on p.case_id = k.id and p.closed_at is null and p.target_seat_count = 1
  where k.id = p_id and k.status in ('pending', 'in_review') and e.published_at is null
  for update of k, p;
  if not found then
    raise sqlstate 'PT409' using message = 'This review is not open.';
  end if;
  if author = reviewer then
    raise insufficient_privilege using message = 'Reviewers cannot decide their own work.';
  end if;
end;
$$;

revoke all on function app.lock_review(uuid) from public, anon, authenticated, service_role;

create function app_api.claim_review(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  review record;
begin
  select * into review from app.lock_review(p_id);
  update app.review_cases set status = 'in_review', updated_at = now()
    where id = p_id and status = 'pending';
  if not found or exists (
    select from app.review_seats where panel_id = review.panel and status in ('assigned', 'completed')
  ) then
    raise sqlstate 'PT409' using message = 'This review has already been claimed.';
  end if;
  insert into app.review_seats (panel_id, member_credit_id) values (review.panel, review.reviewer);
end;
$$;

revoke all on function app_api.claim_review(uuid) from public, anon, authenticated, service_role;
grant execute on function app_api.claim_review(uuid) to authenticated;

create function app.approve_submission(p_id uuid, p_edition uuid, p_reviewer uuid, p_prerequisites text[], p_next text[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  edition app.guide_editions;
  variation app.guide_variations;
  family app.guide_families;
  placement record;
begin
  perform app.lock_prerequisite_graph();
  select f.* into strict family from app.guide_families f
    join app.guide_variations v on v.family_id = f.id
    join app.guide_editions e on e.variation_id = v.id
    where e.id = p_edition for update of f;
  select v.* into strict variation from app.guide_variations v
    join app.guide_editions e on e.variation_id = v.id where e.id = p_edition for update of v;
  select * into strict edition from app.guide_editions where id = p_edition for update;
  -- Never replace a newer Community edition with the reviewed snapshot.
  if family.state = 'withdrawn' or variation.state = 'withdrawn' or edition.access <> 'available'
    or (variation.community_edition_id is not null and variation.community_edition_id is distinct from edition.parent_edition_id)
    or exists (select from app.variation_disclaimers where variation_id = variation.id)
    or exists (
      select from app.edition_disclaimers
      where edition_id in (p_edition, edition.parent_edition_id, variation.approved_edition_id)
    ) then
    raise sqlstate 'PT409' using message = 'The guide changed during review. Request an updated submission.';
  end if;

  -- Reuse an existing live edge, but never silently restore a suspended one.
  -- The graph trigger checks cycles, including those formed by this batch.
  for placement in select * from app.review_placement(family.id, p_prerequisites, p_next) loop
    if exists (
      select from app.prerequisite_edges
      where from_family_id = placement.before_id and to_family_id = placement.after_id
        and edge_type = 'prerequisite' and is_suspended
    ) then
      raise check_violation using message = 'This prerequisite is suspended.';
    end if;
    insert into app.prerequisite_edges (from_family_id, to_family_id, edge_type)
      values (placement.before_id, placement.after_id, 'prerequisite')
      on conflict (from_family_id, to_family_id) where edge_type = 'prerequisite' do nothing;
    update app.graph_proposals set state = 'applied', decided_at = now()
      where case_id = p_id and state = 'in_review'
        and from_family_id = placement.before_id and to_family_id = placement.after_id;
    if not found then
      insert into app.graph_proposals (
        case_id, kind, edge_type, from_family_id, to_family_id, state, decided_at
      ) values (p_id, 'edge_add', 'prerequisite', placement.before_id, placement.after_id, 'applied', now());
    end if;
  end loop;

  update app.guide_editions set number = variation.last_number + 1, published_at = now(), approved_at = now()
    where id = p_edition;
  insert into app.edition_verifications (edition_id, verifier_credit_id) values (p_edition, p_reviewer);
  update app.guide_variations v
    set state = 'published', slug = coalesce(v.slug, app.free_slug(edition.title, family.id)),
      community_edition_id = p_edition, approved_edition_id = p_edition,
      last_number = v.last_number + 1, updated_at = now()
    where v.id = variation.id;
  update app.guide_families f
    set state = 'published', slug = coalesce(f.slug, app.free_slug(edition.title)),
      canonical_variation_id = variation.id, updated_at = now()
    where f.id = family.id;
  insert into app.pointer_events (pointer, family_id, variation_id, from_id, to_id, cause, case_id, actor_credit_id)
    values ('community', family.id, variation.id, variation.community_edition_id, p_edition, 'panel', p_id, p_reviewer),
      ('approved', family.id, variation.id, variation.approved_edition_id, p_edition, 'panel', p_id, p_reviewer);
  if family.canonical_variation_id is distinct from variation.id then
    insert into app.pointer_events (pointer, family_id, from_id, to_id, cause, case_id, actor_credit_id)
      values ('canonical', family.id, family.canonical_variation_id, variation.id, 'reviewer_choice', p_id, p_reviewer);
  end if;
  update app.guide_drafts set base_edition_id = p_edition, restored_from_edition_id = null
    where id = edition.source_draft_id and version = edition.source_draft_version;
  insert into app.request_answers (request_id, edition_id, answered_at)
    select q.id, p_edition, now() from app.review_cases k join app.requests q on q.id = k.answers_request_id
    where k.id = p_id and q.chosen_edition_id is null and q.official_family_id is null for update of q;
end;
$$;

revoke all on function app.approve_submission(uuid, uuid, uuid, text[], text[]) from public, anon, authenticated, service_role;

create function app_api.decide_review(
  p_id uuid, p_decision text, p_note text, p_prerequisites text[], p_next text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  review record;
  seat uuid;
  result app.review_outcome;
begin
  select * into review from app.lock_review(p_id);
  select id into seat from app.review_seats
    where panel_id = review.panel and member_credit_id = review.reviewer and status = 'assigned' for update;
  if not found then
    raise insufficient_privilege using message = 'Only the reviewer holding this seat can decide.';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject', 'changes') then
    raise check_violation using message = 'Choose a review decision.';
  end if;
  if char_length(p_note) > 2000 or (p_decision <> 'approve' and coalesce(p_note, '') !~ '[^[:space:]]') then
    raise check_violation using message = 'Give the writer a reason in at most 2000 characters.';
  end if;
  result := case when p_decision = 'approve' then 'approved' else 'rejected' end;
  insert into app.review_decisions (seat_id, decision, notes, changes_requested)
    values (seat, result, nullif(btrim(p_note), ''), p_decision = 'changes');
  if result = 'approved' then
    perform app.approve_submission(p_id, review.edition, review.reviewer, p_prerequisites, p_next);
  end if;
  update app.graph_proposals set state = 'declined', decided_at = now()
    where case_id = p_id and state = 'in_review';
  update app.review_seats set status = 'completed' where id = seat;
  update app.review_panels set closed_at = now(), outcome = result where id = review.panel;
  update app.review_cases set status = result::text::app.case_status, updated_at = now() where id = p_id;
end;
$$;

revoke all on function app_api.decide_review(uuid, text, text, text[], text[]) from public, anon, authenticated, service_role;
grant execute on function app_api.decide_review(uuid, text, text, text[], text[]) to authenticated;

-- A private placeholder must pass the same check at both the image RPC and
-- Storage, even if somebody already knows the object key.
create function app.can_read_submission(p_edition uuid, p_reader uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select from app.guide_editions e
    join app.credits c on c.id = e.credit_id
    where e.id = p_edition and e.published_at is null and e.access = 'available'
      and e.origin::text = 'submission' and (c.account_id = p_reader or app.is_reviewer(p_reader))
  );
$$;

revoke all on function app.can_read_submission(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function app_api.guide_image(p_parent_id uuid, p_name text, p_confirmed boolean default false)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  reader uuid := app.reader_id();
begin
  return (
    select m.bucket || '/' || m.object_key
    from app.media_assets m
    where m.id = coalesce(
      (
        select a.asset_id from app.draft_assets a
        join app.guide_drafts d on d.id = a.draft_id and d.owner_id = reader
        where a.draft_id = p_parent_id and a.placeholder = p_name
      ),
      (
        select a.asset_id from app.edition_assets a
        left join app.public_editions e on e.id = a.edition_id
        where a.edition_id = p_parent_id and a.placeholder = p_name
          and ((e.id is not null and (not e.mature or app.can_read_mature(p_confirmed)))
            or app.can_read_submission(a.edition_id, reader))
      )
    )
  );
end;
$$;

create or replace function app.can_open_image(p_bucket text, p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select from app.media_assets m
    join app.edition_assets a on a.asset_id = m.id
    left join app.public_editions e on e.id = a.edition_id
    where m.bucket = p_bucket and m.object_key = p_key
      and ((e.id is not null and (not e.mature or app.can_read_mature(true)))
        or app.can_read_submission(a.edition_id, (select app.reader_id())))
  ) and app.has_open_session();
$$;

-- Legacy media keys occur directly in article text. A draft alone is not
-- evidence that the file is public.
create or replace function app_api.public_image(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select from app.media_assets m
    join storage.objects o on o.bucket_id = m.bucket and o.name = m.object_key
    where m.bucket = 'media' and m.object_key = p_key and (
      exists (
        select from app.edition_assets a join app.public_editions e on e.id = a.edition_id
        where a.asset_id = m.id and not e.mature
      ) or exists (
        select from app.edition_contents t join app.public_editions e on e.id = t.edition_id
        where not e.mature and strpos(t.body, m.object_key) > 0
      )
    )
  );
$$;

-- Do not reveal a private decision's case ID, or count a private snapshot
-- as the first public edition on an author's profile.
create or replace function app_api.profile_page(p_username text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  person app.accounts;
  credit uuid;
begin
  select * into person from app.accounts a
  where lower(a.username) = lower(p_username) and a.status <> 'suspended';
  if not found then
    raise sqlstate 'PT404' using message = 'This profile is not available.';
  end if;

  -- A withheld credit keeps the person's name away from the work.
  select c.id into credit from app.credits c where c.account_id = person.id and c.withheld_at is null;

  return (
    with guide as materialized (
      select e.* from app.public_editions e where e.credit_id = credit
    ),
    path as materialized (
      select r.*, p.slug from app.path_revisions r
      join app.paths p on p.id = r.path_id and p.state = 'published'
      where r.credit_id = credit and r.status = 'published'
    ),
    review as materialized (
      select d.created_at, k.id as case_id, k.status, k.edition_id
      from app.review_seats s
      join app.review_decisions d on d.seat_id = s.id
      join app.review_panels n on n.id = s.panel_id
      join app.review_cases k on k.id = n.case_id and k.status in ('approved', 'rejected')
      where s.member_credit_id = credit and not exists (
        select from app.guide_editions e
        where e.id = k.edition_id and e.origin::text = 'submission' and e.published_at is null
      )
    ),
    vote as (
      select o.direction from app.votes o
      where o.variation_id in (select guide.variation_id from guide)
    ),
    activity as (
      select g.created_at, json_build_object(
        'content_kind', 'guide',
        'is_variant', f.canonical_variation_id <> g.variation_id and f.canonical_variation_id is not null,
        'is_creation', not exists (
          select from app.guide_editions o
          where o.variation_id = g.variation_id and o.created_at < g.created_at
            and (o.origin::text <> 'submission' or o.published_at is not null)
        ),
        'title', coalesce(g.title, 'Untitled'),
        'change_summary', g.change_summary,
        'created_at', g.created_at,
        'status', 'published',
        'target_slug', g.variation_slug,
        'base_slug', g.family_slug,
        'review_case_id', (
          select k.id from app.review_cases k
          where k.edition_id = g.id and k.status in ('approved', 'rejected')
          order by k.created_at desc limit 1
        ),
        'revision_id', g.id,
        'subjects', app.edition_tags(g.id)
      ) as item
      from guide g join app.guide_families f on f.id = g.family_id
      union all
      select p.created_at, json_build_object(
        'content_kind', 'objective',
        'is_variant', false,
        'is_creation', not exists (
          select from app.path_revisions o
          where o.path_id = p.path_id and o.status = 'published' and o.created_at < p.created_at
        ),
        'title', coalesce(p.title, 'Untitled'),
        'change_summary', p.change_summary,
        'created_at', p.created_at,
        'status', 'published',
        'target_slug', p.slug,
        'base_slug', null,
        'review_case_id', null,
        'revision_id', p.id,
        'subjects', '[]'::json
      )
      from path p
      union all
      select r.created_at, json_build_object(
        'content_kind', 'review',
        'is_variant', false,
        'is_creation', false,
        'title', coalesce(e.title, 'Untitled'),
        'change_summary', e.change_summary,
        'created_at', r.created_at,
        'status', r.status,
        'target_slug', e.variation_slug,
        'base_slug', e.family_slug,
        'review_case_id', r.case_id,
        'revision_id', e.id,
        'subjects', '[]'::json
      )
      from review r left join app.public_editions e on e.id = r.edition_id
    )
    select json_build_object(
      'profile', json_build_object(
        'id', person.id,
        'username', person.username,
        'display_name', person.display_name,
        'bio', person.bio,
        'created_at', person.created_at
      ),
      'roles', array(
        select r.role from app.account_roles r
        where r.account_id = person.id and r.role <> 'admin' and person.status = 'active'
        order by r.role
      ),
      'stats', json_build_object(
        'upvotes', (select count(*) from vote where direction = 'up'),
        'downvotes', (select count(*) from vote where direction = 'down'),
        'contributions', (select count(*) from guide) + (select count(*) from path),
        'reviews', (select count(*) from review)
      ),
      'activity', (
        select coalesce(json_agg(activity.item order by activity.created_at desc), '[]') from activity
      ),
      'is_owner', false
    )
  );
end;
$$;
