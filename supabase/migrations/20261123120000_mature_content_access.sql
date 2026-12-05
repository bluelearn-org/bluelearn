-- Birth dates must not live in the publicly readable profiles table.
create table public.account_details (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  date_of_birth date,
  constraint date_of_birth_not_future check (date_of_birth <= current_date)
);

alter table public.account_details enable row level security;

revoke all on public.account_details from anon, authenticated;
grant select, insert, update on public.account_details to authenticated;

create policy "Users can read their account details"
  on public.account_details for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Users can insert their account details"
  on public.account_details for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "Users can update their account details"
  on public.account_details for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Protect history, diffs and direct PostgREST reads as well as the reader.
-- Existing permissive policies still determine publication/ownership.
create or replace function public.can_read_mature_revision(p_guide_id uuid, p_revision_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1 from public.guide_disclaimers gd
    join public.disclaimers d on d.id = gd.disclaimer_id
    where gd.guide_id = p_guide_id and d.slug = 'mature'
    union all
    select 1 from public.guide_revision_disclaimers grd
    join public.disclaimers d on d.id = grd.disclaimer_id
    where grd.guide_revision_id = p_revision_id and d.slug = 'mature'
  ) or exists (
    select 1 from public.account_details a
    where a.user_id = auth.uid() and a.date_of_birth is not null
      and extract(year from age((now() at time zone 'UTC')::date, a.date_of_birth)) >= 18
  ) or exists (
    select 1
    from public.guide_review_cases grc
    join public.guide_revisions gr on gr.id = grc.guide_revision_id
    join public.review_cases rc on rc.id = grc.case_id
    join public.review_panels rp on rp.case_id = rc.id
    where grc.guide_revision_id = p_revision_id
      and rc.created_by is not distinct from gr.author_id
      and public.has_live_review_seat(rp.id, (select auth.uid()))
  );
$$;

revoke all on function public.can_read_mature_revision(uuid, uuid) from public;
grant execute on function public.can_read_mature_revision(uuid, uuid) to anon, authenticated;

create policy "Mature revisions require an adult account"
  on public.guide_revisions as restrictive for select to anon, authenticated
  using (
    author_id = (select auth.uid())
    or public.can_read_mature_revision(guide_id, id)
  );

-- Expose only the current published header when RLS withholds the revision.
create function public.get_guide_reader_metadata(p_guide_id uuid)
returns table (id uuid, title text, summary text, word_count integer, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.title, r.summary, r.word_count, r.created_at
  from public.guides g
  join public.guide_bases b on b.id = g.guide_base_id
  join public.guide_revisions r on r.id = g.current_revision_id
  where g.id = p_guide_id and g.status = 'published'
    and b.status = 'published' and r.status = 'submitted'
    and r.approved_at is not null;
$$;

revoke all on function public.get_guide_reader_metadata(uuid) from public;
grant execute on function public.get_guide_reader_metadata(uuid) to anon, authenticated;

drop policy if exists "Authenticated users can manage guide disclaimers" on public.guide_disclaimers;

create policy "Moderators and admins can manage guide disclaimers"
  on public.guide_disclaimers for all to authenticated
  using ((select public.has_role('moderator')) or (select public.has_role('admin')));

revoke truncate on public.guide_disclaimers from public, anon, authenticated;

-- A reader must not be able to remove the flag to bypass the age gate. Once
-- published, removing/reassigning a mature warning is a moderation action.
create function public.protect_mature_disclaimer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() = 'authenticated'
     and exists (select 1 from public.disclaimers where id = old.disclaimer_id and slug = 'mature')
     and exists (select 1 from public.guides where id = old.guide_id and status <> 'draft')
     and not (public.has_role('moderator') or public.has_role('admin')) then
    raise exception 'Only moderators can remove a published mature disclaimer' using errcode = 'BL001';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.protect_mature_disclaimer() from public;

create trigger protect_mature_disclaimer
  before delete or update on public.guide_disclaimers
  for each row execute function public.protect_mature_disclaimer();

-- Keep published cards discoverable without granting access to revision bodies.
create or replace view public.published_guides with (security_invoker = on) as
select gb.id, gb.slug as base_slug, gb.knowledge_type, gb.status, gb.created_at,
  g.id as guide_id, g.slug as guide_slug, g.author_id,
  r.id as revision_id, r.title, r.summary, r.word_count,
  (select coalesce(array_agg(grs.subject_id), '{}'::uuid[])
   from public.guide_revision_subjects grs where grs.guide_revision_id = r.id) as subject_ids,
  gb.is_official
from public.guide_bases gb
join public.guides g on g.id = gb.canonical_guide_id
cross join lateral public.get_guide_reader_metadata(g.id) r
where gb.status = 'published';

-- An author's last suggestion decision can release an approval without a seat.
do $$
begin
  if to_regprocedure('public.finalize_review_panel(uuid)') is null then
    alter function public.close_review_panel(uuid) rename to finalize_review_panel;
  end if;
end;
$$;

create or replace function public.finalize_review_panel(p_case_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_panel_id uuid;
  v_target integer;
  v_case_type public.case_type;
  v_threshold integer;
  v_approve integer;
  v_reject integer;
  v_outcome public.review_outcome;
  v_revision_id uuid;
  v_reviewed_id uuid;
  v_guide_id uuid;
  v_base_id uuid;
  v_base_slug text;
  v_title text;
  v_slug_base text;
  v_slug text;
  v_suffix integer;
  v_subject record;
  v_edit record;
  v_original text;
  v_body text;
  v_from integer;
  v_to integer;
begin
  select rp.id, rp.target_seat_count, rc.case_type
    into v_panel_id, v_target, v_case_type
    from public.review_panels rp
    join public.review_cases rc on rc.id = rp.case_id
    where rp.case_id = p_case_id and rp.closed_at is null
    for update of rp;

  if not found then
    return;
  end if;

  v_threshold := case
    when v_case_type in ('official_publish', 'official_edit') then 2
    else v_target / 2 + 1
  end;

  select
    count(*) filter (where d.decision = 'approved'),
    count(*) filter (where d.decision = 'rejected')
    into v_approve, v_reject
    from public.panel_members pm
    join public.review_decisions d on d.panel_member_id = pm.id
    where pm.panel_id = v_panel_id;

  if v_approve >= v_threshold then
    v_outcome := 'approved';
  elsif v_reject >= v_threshold then
    v_outcome := 'rejected';
  else
    return;
  end if;

  -- Pending edits delay approval only; rejection needs no author decision.
  if v_outcome = 'approved' and exists (
    select 1
      from public.review_suggestions s
      where s.case_id = p_case_id and s.status = 'pending'
  ) then
    return;
  end if;

  update public.review_panels
    set outcome = v_outcome, closed_at = now()
    where id = v_panel_id;

  update public.review_cases
    set status = v_outcome::text::public.case_status
    where id = p_case_id;

  if v_outcome <> 'approved' then
    return;
  end if;

  select grc.guide_revision_id, gr.guide_id, g.guide_base_id, gr.title, b.slug
    into v_revision_id, v_guide_id, v_base_id, v_title, v_base_slug
    from public.guide_review_cases grc
    join public.guide_revisions gr on gr.id = grc.guide_revision_id
    join public.guides g on g.id = gr.guide_id
    join public.guide_bases b on b.id = g.guide_base_id
    where grc.case_id = p_case_id;

  update public.guide_revisions
    set approved_at = now()
    where id = v_revision_id;

  if exists (
    select 1
      from public.review_suggestions s
      where s.case_id = p_case_id and s.status = 'accepted'
  ) then
    v_reviewed_id := v_revision_id;
    select gr.body into v_original
      from public.guide_revisions gr
      where gr.id = v_reviewed_id;
    v_body := v_original;

    -- Back to front, so each splice leaves the offsets of the earlier ones intact.
    for v_edit in
      select s.id, s.source_start, s.source_end, s.source_text, s.proposed
        from public.review_suggestions s
        where s.case_id = p_case_id and s.status = 'accepted'
        order by s.source_start desc
    loop
      v_from := public.utf16_char_offset(v_original, v_edit.source_start);
      v_to := public.utf16_char_offset(v_original, v_edit.source_end);

      if v_from is null
         or v_to is null
         or substr(v_original, v_from + 1, v_to - v_from) is distinct from v_edit.source_text then
        raise exception 'Accepted edit % no longer matches its revision', v_edit.id
          using errcode = 'data_corrupted';
      end if;

      v_body := overlay(v_body placing v_edit.proposed from v_from + 1 for v_to - v_from);
    end loop;

    -- Keep accepted edits strictly later in history so the diff isolates them.
    insert into public.guide_revisions (
      guide_id, title, summary, body, change_summary, author_id, status, approved_at
    )
    select
      gr.guide_id, gr.title, gr.summary, v_body, 'Accepted reviewer edits',
      gr.author_id, 'submitted',
      greatest(clock_timestamp(), now() + interval '1 microsecond')
    from public.guide_revisions gr
    where gr.id = v_reviewed_id
    returning id into v_revision_id;

    insert into public.guide_revision_subjects (guide_revision_id, subject_id)
      select v_revision_id, grs.subject_id
        from public.guide_revision_subjects grs
        where grs.guide_revision_id = v_reviewed_id;

    -- The insert trigger seeds the live guide's set; use the reviewed revision's.
    delete from public.guide_revision_disclaimers
      where guide_revision_id = v_revision_id;
    insert into public.guide_revision_disclaimers (guide_revision_id, disclaimer_id)
      select v_revision_id, disclaimer_id
        from public.guide_revision_disclaimers
        where guide_revision_id = v_reviewed_id;

    -- Register verifier-added media here so revision purges cannot delete it.
    -- Storage-key matching scans media_assets on each publication.
    insert into public.revision_assets (revision_id, asset_id)
      select v_revision_id, ra.asset_id
        from public.revision_assets ra
        where ra.revision_id = v_reviewed_id
      union
      select v_revision_id, ma.id
        from public.media_assets ma
        where strpos(v_body, ma.storage_key) > 0
      on conflict do nothing;

    update public.review_suggestions
      set applied_revision_id = v_revision_id
      where case_id = p_case_id and status = 'accepted';
  end if;

  if v_case_type in ('guide_publish', 'official_publish') then
    v_slug_base := lower(
      trim(both '-' from regexp_replace(coalesce(v_title, ''), '[^a-zA-Z0-9]+', '-', 'g'))
    );

    if v_slug_base = '' then
      v_slug_base := 'guide';
    end if;

    v_slug := v_slug_base;
    v_suffix := 1;

    while exists (
      select 1 from public.guides
      where guide_base_id = v_base_id and slug = v_slug and id <> v_guide_id
    ) loop
      v_suffix := v_suffix + 1;
      v_slug := v_slug_base || '-' || v_suffix;
    end loop;

    update public.guides
      set current_revision_id = v_revision_id,
          status = 'published',
          slug = coalesce(slug, v_slug)
      where id = v_guide_id;

    if v_base_slug is null then
      v_slug := v_slug_base;
      v_suffix := 1;

      while exists (
        select 1 from public.guide_bases where slug = v_slug and id <> v_base_id
      ) loop
        v_suffix := v_suffix + 1;
        v_slug := v_slug_base || '-' || v_suffix;
      end loop;

      v_base_slug := v_slug;
    end if;

    update public.guide_bases
      set status = 'published',
          canonical_guide_id = coalesce(canonical_guide_id, v_guide_id),
          slug = coalesce(slug, v_base_slug)
      where id = v_base_id;

    update public.requests
      set status = 'resolved',
          resolved_guide_base_id = v_base_id
      where status = 'open'
        and id in (
          select tc.todo_id
          from public.request_claims tc
          where tc.guide_base_id = v_base_id
        );
  else
    update public.guides
      set current_revision_id = v_revision_id
      where id = v_guide_id;
  end if;

  -- Retained warnings must not enter the removal trigger during approval.
  delete from public.guide_disclaimers gd
    where gd.guide_id = v_guide_id
      and not exists (
        select 1 from public.guide_revision_disclaimers grd
        where grd.guide_revision_id = v_revision_id
          and grd.disclaimer_id = gd.disclaimer_id
      );
  insert into public.guide_disclaimers (guide_id, disclaimer_id)
    select v_guide_id, disclaimer_id
      from public.guide_revision_disclaimers
      where guide_revision_id = v_revision_id
    on conflict do nothing;

  for v_subject in
    select s.id, s.name
      from public.subjects s
      join public.guide_revision_subjects grs on grs.subject_id = s.id
      where grs.guide_revision_id = v_revision_id
        and s.slug is null
      for update of s
  loop
    v_slug_base := lower(
      trim(both '-' from regexp_replace(coalesce(v_subject.name, ''), '[^a-zA-Z0-9]+', '-', 'g'))
    );

    if v_slug_base = '' then
      v_slug_base := 'subject';
    end if;

    v_slug := v_slug_base;
    v_suffix := 1;

    while exists (
      select 1 from public.subjects where slug = v_slug
    ) loop
      v_suffix := v_suffix + 1;
      v_slug := v_slug_base || '-' || v_suffix;
    end loop;

    update public.subjects set slug = v_slug where id = v_subject.id;
  end loop;

  update public.subjects s
    set status = 'published'
    from public.guide_revision_subjects grs
    where grs.guide_revision_id = v_revision_id
      and grs.subject_id = s.id
      and s.status <> 'published';
end;
$$;

revoke all on function public.finalize_review_panel(uuid) from public, anon, authenticated, service_role;

-- Only the vote transaction can mark the caller's live seat completed.
alter function public.cast_review_decision(uuid, public.review_outcome, text, public.decision_reason[])
  security definer;

revoke execute on function public.cast_review_decision(uuid, public.review_outcome, text, public.decision_reason[])
  from public, anon;

drop policy if exists "Panelists can complete their own seat" on public.panel_members;

revoke update on public.panel_members from public, anon, authenticated;

create or replace function public.review_thread_anchor_is_current(p_thread public.review_threads)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.guide_review_cases grc
    join public.guide_revisions gr on gr.id = grc.guide_revision_id
    where grc.case_id = p_thread.case_id
      and gr.id = p_thread.revision_id
      and gr.body is not null
      and case
        when p_thread.source_start is null then true
        else public.review_anchor_source(gr.body, p_thread.source_start, p_thread.source_end)
          = p_thread.source_text
      end
  );
$$;

revoke all on function public.review_thread_anchor_is_current(public.review_threads)
  from public, anon, authenticated;
grant execute on function public.review_thread_anchor_is_current(public.review_threads)
  to service_role;

create or replace function public.close_review_panel(p_case_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_panel_id uuid;
  v_closed_at timestamptz;
begin
  select rp.id, rp.closed_at into v_panel_id, v_closed_at
    from public.review_panels rp
    where rp.case_id = p_case_id
    order by rp.closed_at desc nulls first
    limit 1
    for update;

  if auth.role() is distinct from 'service_role'
     and not public.has_live_review_seat(v_panel_id, (select auth.uid())) then
    raise insufficient_privilege using message = 'Only panel members can close this review panel';
  end if;

  if v_panel_id is not null and v_closed_at is null then
    perform public.finalize_review_panel(p_case_id);
  end if;
end;
$$;

revoke all on function public.close_review_panel(uuid) from public, anon;
grant execute on function public.close_review_panel(uuid) to authenticated, service_role;

create or replace function public.decide_review_suggestion(
  p_case_id uuid,
  p_suggestion_id uuid,
  p_decision public.review_suggestion_status
)
returns public.case_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case record;
  v_suggestion record;
  v_status public.case_status;
begin
  if p_decision is null or p_decision = 'pending' then
    raise exception 'A suggestion can only be accepted or rejected'
      using errcode = 'invalid_parameter_value';
  end if;

  perform 1
    from public.review_suggestions s
    where s.id = p_suggestion_id and s.case_id = p_case_id;

  if not found then
    raise exception 'Suggestion not found' using errcode = 'no_data_found';
  end if;

  select * into v_case from public.lock_open_review_case(p_case_id);

  if v_case.revision_author_id is distinct from (select auth.uid()) then
    raise exception 'Only the guide author can accept or reject suggested edits'
      using errcode = 'insufficient_privilege';
  end if;
  if not public.is_active_guide_author() then
    raise exception 'Suspended users cannot take part in reviews'
      using errcode = 'insufficient_privilege';
  end if;

  select s.status, s.source_start, s.source_end
    into v_suggestion
    from public.review_suggestions s
    where s.id = p_suggestion_id
    for update;

  if v_suggestion.status <> 'pending' then
    raise exception 'This suggestion was already decided'
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  -- Reject overlapping edits before they reach the publication splice.
  if p_decision = 'accepted' and exists (
    select 1
      from public.review_suggestions s
      where s.case_id = p_case_id
        and s.status = 'accepted'
        and s.source_start < v_suggestion.source_end
        and v_suggestion.source_start < s.source_end
  ) then
    raise exception 'This edit overlaps an edit that was already accepted'
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  update public.review_suggestions
    set status = p_decision,
        decided_by = (select auth.uid()),
        decided_at = now()
    where id = p_suggestion_id;

  perform public.finalize_review_panel(p_case_id);

  select rc.status into v_status from public.review_cases rc where rc.id = p_case_id;

  return v_status;
end;
$$;

create or replace function public.count_published_guides_by_subject(p_subject_ids uuid[])
returns table (subject_id uuid, guides_total bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select tag.subject_id, count(*)
  from public.published_guides g
  cross join lateral unnest(g.subject_ids) as tag(subject_id)
  where tag.subject_id = any(p_subject_ids)
  group by tag.subject_id;
$$;

revoke execute on function public.count_published_guides_by_subject(uuid[]) from public;
grant execute on function public.count_published_guides_by_subject(uuid[]) to anon, authenticated;

create or replace function public.copy_guide_revision(
  p_guide_id uuid, p_source_revision_id uuid, p_rollback boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_draft_id uuid;
begin
  insert into public.guide_revisions (guide_id, title, summary, body, change_summary, author_id, status)
    select r.guide_id, r.title, r.summary, r.body,
      case when p_rollback then
        'Rolled back to revision from ' || to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD')
      end,
      (select auth.uid()), 'draft'
    from public.guide_revisions r
    where r.guide_id = p_guide_id and r.id = p_source_revision_id
    returning id into v_draft_id;

  if not found then return null; end if;

  -- The insert trigger seeds the live warnings. Keep a mature warning that
  -- belongs to the copied text even if the guide's live set does not have it.
  insert into public.guide_revision_disclaimers (guide_revision_id, disclaimer_id)
    select v_draft_id, grd.disclaimer_id
    from public.guide_revision_disclaimers grd
    join public.disclaimers d on d.id = grd.disclaimer_id
    where grd.guide_revision_id = p_source_revision_id and d.slug = 'mature'
  on conflict do nothing;

  return v_draft_id;
end;
$$;

revoke execute on function public.copy_guide_revision(uuid, uuid, boolean) from public, anon;
grant execute on function public.copy_guide_revision(uuid, uuid, boolean) to authenticated;
