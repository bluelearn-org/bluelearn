-- Feedback stays pinned to the revision the panel reviewed.

create type public.review_anchor_kind as enum ('passage', 'block');

create type public.review_suggestion_status as enum ('pending', 'accepted', 'rejected');

-- Source offsets use browser UTF-16 units; source_text comes from the server.
-- Block indexes and rendered-text offsets remain reader coordinates.
create table public.review_threads (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.review_cases (id) on delete restrict,
  revision_id uuid not null references public.guide_revisions (id) on delete restrict,
  author_id uuid references public.profiles (id) on delete set null,
  anchor_kind public.review_anchor_kind not null,
  start_block integer not null,
  start_offset integer not null,
  end_block integer not null,
  end_offset integer not null,
  quote text not null,
  source_start integer,
  source_end integer,
  source_text text,
  body text not null,
  created_at timestamptz not null default now(),
  constraint review_threads_anchor_valid check (
    start_block >= 0
    and start_offset >= 0
    and end_offset >= 0
    and end_block between start_block and 10000
    and (end_block > start_block or end_offset >= start_offset)
    and char_length(quote) <= 2000
    and (anchor_kind = 'passage' or (start_block = end_block and start_offset = 0))
  ),
  constraint review_threads_source_valid check (
    (source_start is null and source_end is null and source_text is null)
    or (source_start >= 0 and source_end > source_start and source_text is not null)
  ),
  constraint review_threads_body_length check (
    char_length(btrim(body)) between 1 and 10000
  )
);

create index review_threads_case_id_idx on public.review_threads (case_id);

create table public.review_thread_replies (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.review_threads (id) on delete restrict,
  author_id uuid references public.profiles (id) on delete set null,
  body text not null,
  created_at timestamptz not null default now(),
  constraint review_thread_replies_body_length check (
    char_length(btrim(body)) between 1 and 10000
  )
);

create index review_thread_replies_thread_id_idx
  on public.review_thread_replies (thread_id);

-- Keep applied_revision_id so verifier attribution survives publication.
create table public.review_suggestions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.review_cases (id) on delete restrict,
  revision_id uuid not null references public.guide_revisions (id) on delete restrict,
  author_id uuid references public.profiles (id) on delete set null,
  block_index integer not null,
  block_length integer not null,
  quote text not null,
  source_start integer not null,
  source_end integer not null,
  source_text text not null,
  proposed text not null,
  note text,
  status public.review_suggestion_status not null default 'pending',
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  applied_revision_id uuid references public.guide_revisions (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint review_suggestions_anchor_valid check (
    block_index between 0 and 10000
    and block_length >= 0
    and char_length(quote) <= 2000
    and source_start >= 0
    and source_end > source_start
  ),
  constraint review_suggestions_changes_text check (proposed <> source_text),
  constraint review_suggestions_text_length check (
    char_length(proposed) <= 20000
    and (note is null or char_length(btrim(note)) between 1 and 10000)
  ),
  constraint review_suggestions_decided check (
    (status = 'pending') = (decided_at is null)
  ),
  constraint review_suggestions_applied_when_accepted check (
    applied_revision_id is null or status = 'accepted'
  )
);

create index review_suggestions_case_id_idx
  on public.review_suggestions (case_id, status);

-- Direct client writes could bypass the suggestion status that gates publication.
-- API reads enforce case visibility; writes use the checked functions below.
alter table public.review_threads enable row level security;
alter table public.review_thread_replies enable row level security;
alter table public.review_suggestions enable row level security;

revoke all on public.review_threads, public.review_thread_replies, public.review_suggestions
  from anon, authenticated;

-- Convert browser UTF-16 offsets to Postgres character offsets.
-- Return null past the end or inside a surrogate pair.
create or replace function public.utf16_char_offset(p_text text, p_units integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_text is null or p_units is null or p_units < 0 then null
    when p_units = 0 then 0
    when octet_length(p_text) = char_length(p_text) then
      case when p_units <= char_length(p_text) then p_units end
    else (
      select u.ord::integer
        from (
          select t.ord,
                 sum(case when ascii(t.ch) > 65535 then 2 else 1 end)
                   over (order by t.ord) as units
            from string_to_table(p_text, null) with ordinality as t(ch, ord)
        ) u
        where u.units = p_units
    )
  end;
$$;

revoke execute on function public.utf16_char_offset(text, integer)
  from public, anon, authenticated;

-- Reject blank slices and boundaries inside a line's non-whitespace text.
-- Indentation and trailing whitespace are allowed.
create or replace function public.review_anchor_source(
  p_body text,
  p_start integer,
  p_end integer
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_from integer := public.utf16_char_offset(p_body, p_start);
  v_to integer := public.utf16_char_offset(p_body, p_end);
  v_source text;
begin
  if v_from is null or v_to is null or v_to <= v_from then
    return null;
  end if;

  v_source := substr(p_body, v_from + 1, v_to - v_from);

  if btrim(v_source, E' \t\r\n') = '' then
    return null;
  end if;

  if substring(left(p_body, v_from) from '[^\n]*$') !~ '^[ \t]*$'
     or substring(substr(p_body, v_to + 1) from '^[^\n]*') !~ '^[ \t\r]*$' then
    return null;
  end if;

  return v_source;
end;
$$;

revoke execute on function public.review_anchor_source(text, integer, integer)
  from public, anon, authenticated;

-- Match cast_review_decision: assigned seats expire; completed seats remain eligible.
create or replace function public.has_live_review_seat(
  p_panel_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.panel_members pm
      where pm.panel_id = p_panel_id
        and pm.member_id = p_user_id
        and (
          pm.status = 'completed'
          or (
            pm.status = 'assigned'
            and (pm.expires_at is null or now() <= pm.expires_at)
          )
        )
  );
$$;

revoke execute on function public.has_live_review_seat(uuid, uuid)
  from public, anon, authenticated;

-- Share close_review_panel's row lock so feedback cannot race publication.
create or replace function public.lock_open_review_case(p_case_id uuid)
returns table (panel_id uuid, revision_id uuid, revision_author_id uuid, body text)
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.review_cases rc where rc.id = p_case_id;

  if not found then
    raise exception 'Review case not found' using errcode = 'no_data_found';
  end if;

  return query
    select rp.id, gr.id, gr.author_id, gr.body
      from public.review_panels rp
      join public.review_cases rc on rc.id = rp.case_id
      join public.guide_review_cases grc on grc.case_id = rc.id
      join public.guide_revisions gr on gr.id = grc.guide_revision_id
      where rp.case_id = p_case_id
        and rp.closed_at is null
        and rc.status = 'in_review'
      for update of rp;

  if not found then
    raise exception 'This review case is not open for feedback'
      using errcode = 'object_not_in_prerequisite_state';
  end if;
end;
$$;

revoke execute on function public.lock_open_review_case(uuid)
  from public, anon, authenticated;

create or replace function public.create_review_thread(
  p_case_id uuid,
  p_revision_id uuid,
  p_anchor_kind public.review_anchor_kind,
  p_start_block integer,
  p_start_offset integer,
  p_end_block integer,
  p_end_offset integer,
  p_quote text,
  p_body text,
  p_source_start integer default null,
  p_source_end integer default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case record;
  v_source text;
  v_id uuid;
begin
  select * into v_case from public.lock_open_review_case(p_case_id);

  if not public.has_live_review_seat(v_case.panel_id, (select auth.uid())) then
    raise exception 'Only panelists with a live seat can comment on this case'
      using errcode = 'insufficient_privilege';
  end if;
  if not public.is_active_guide_author() then
    raise exception 'Suspended users cannot take part in reviews'
      using errcode = 'insufficient_privilege';
  end if;
  if p_revision_id is distinct from v_case.revision_id then
    raise exception 'This anchor belongs to a different revision of the guide'
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  if p_source_start is not null or p_source_end is not null then
    v_source := public.review_anchor_source(v_case.body, p_source_start, p_source_end);

    if v_source is null then
      raise exception 'The anchor does not match this revision''s text'
        using errcode = 'data_exception';
    end if;
  end if;

  insert into public.review_threads (
    case_id, revision_id, author_id, anchor_kind,
    start_block, start_offset, end_block, end_offset, quote,
    source_start, source_end, source_text, body
  )
  values (
    p_case_id, v_case.revision_id, (select auth.uid()), p_anchor_kind,
    p_start_block, p_start_offset, p_end_block, p_end_offset, p_quote,
    p_source_start, p_source_end, v_source, p_body
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.create_review_thread(
  uuid, uuid, public.review_anchor_kind, integer, integer, integer, integer,
  text, text, integer, integer
) from public, anon;
grant execute on function public.create_review_thread(
  uuid, uuid, public.review_anchor_kind, integer, integer, integer, integer,
  text, text, integer, integer
) to authenticated;

create or replace function public.reply_review_thread(
  p_case_id uuid,
  p_thread_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case record;
  v_id uuid;
begin
  perform 1
    from public.review_threads t
    where t.id = p_thread_id and t.case_id = p_case_id;

  if not found then
    raise exception 'Thread not found' using errcode = 'no_data_found';
  end if;

  select * into v_case from public.lock_open_review_case(p_case_id);

  if v_case.revision_author_id is distinct from (select auth.uid())
     and not public.has_live_review_seat(v_case.panel_id, (select auth.uid())) then
    raise exception 'Only the author and panelists with a live seat can reply'
      using errcode = 'insufficient_privilege';
  end if;
  if not public.is_active_guide_author() then
    raise exception 'Suspended users cannot take part in reviews'
      using errcode = 'insufficient_privilege';
  end if;

  insert into public.review_thread_replies (thread_id, author_id, body)
    values (p_thread_id, (select auth.uid()), p_body)
    returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.reply_review_thread(uuid, uuid, text)
  from public, anon;
grant execute on function public.reply_review_thread(uuid, uuid, text)
  to authenticated;

create or replace function public.create_review_suggestion(
  p_case_id uuid,
  p_revision_id uuid,
  p_block_index integer,
  p_block_length integer,
  p_quote text,
  p_source_start integer,
  p_source_end integer,
  p_proposed text,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case record;
  v_source text;
  v_id uuid;
begin
  select * into v_case from public.lock_open_review_case(p_case_id);

  if not public.has_live_review_seat(v_case.panel_id, (select auth.uid())) then
    raise exception 'Only panelists with a live seat can comment on this case'
      using errcode = 'insufficient_privilege';
  end if;
  if not public.is_active_guide_author() then
    raise exception 'Suspended users cannot take part in reviews'
      using errcode = 'insufficient_privilege';
  end if;
  if p_revision_id is distinct from v_case.revision_id then
    raise exception 'This anchor belongs to a different revision of the guide'
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  v_source := public.review_anchor_source(v_case.body, p_source_start, p_source_end);

  if v_source is null then
    raise exception 'The anchor does not match this revision''s text'
      using errcode = 'data_exception';
  end if;
  if p_proposed = v_source then
    raise exception 'The proposed text matches the original'
      using errcode = 'data_exception';
  end if;

  insert into public.review_suggestions (
    case_id, revision_id, author_id, block_index, block_length, quote,
    source_start, source_end, source_text, proposed, note
  )
  values (
    p_case_id, v_case.revision_id, (select auth.uid()), p_block_index,
    p_block_length, p_quote, p_source_start, p_source_end, v_source,
    p_proposed, nullif(btrim(p_note), '')
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.create_review_suggestion(
  uuid, uuid, integer, integer, text, integer, integer, text, text
) from public, anon;
grant execute on function public.create_review_suggestion(
  uuid, uuid, integer, integer, text, integer, integer, text, text
) to authenticated;

-- The final suggestion decision can release a waiting approval in this transaction.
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

  perform public.close_review_panel(p_case_id);

  select rc.status into v_status from public.review_cases rc where rc.id = p_case_id;

  return v_status;
end;
$$;

revoke execute on function public.decide_review_suggestion(
  uuid, uuid, public.review_suggestion_status
) from public, anon;
grant execute on function public.decide_review_suggestion(
  uuid, uuid, public.review_suggestion_status
) to authenticated;
