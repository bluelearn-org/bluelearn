alter table public.review_cases
  alter column time_limit drop default;

drop trigger if exists panel_members_set_expires_at on public.panel_members;

drop function if exists public.set_panel_member_expires_at();

update public.review_cases
  set time_limit = null
  where case_type in ('guide_publish', 'guide_edit')
    and status in ('pending', 'in_review')
    and time_limit is not null;

update public.panel_members pm
  set expires_at = null
  from public.review_panels rp
  join public.review_cases rc on rc.id = rp.case_id
  where pm.panel_id = rp.id
    and rp.closed_at is null
    and rc.case_type in ('guide_publish', 'guide_edit')
    and rc.status in ('pending', 'in_review')
    and pm.status = 'assigned'
    and pm.expires_at is not null;

create or replace function public.assemble_review_panel(
  p_case_id uuid,
  p_policy_default integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.case_status;
  v_case_type public.case_type;
  v_created_by uuid;
  v_pool_size integer;
  v_verifiers uuid[];
  v_panel_id uuid;
begin
  select status, case_type, created_by
    into v_status, v_case_type, v_created_by
    from public.review_cases
    where id = p_case_id
    for update;

  if not found then
    raise exception 'Review case not found' using errcode = 'no_data_found';
  end if;

  if v_status <> 'pending' then
    return null;
  end if;
  if exists (
    select 1 from public.review_panels
    where case_id = p_case_id and closed_at is null
  ) then
    return null;
  end if;

  if v_case_type in ('official_publish', 'official_edit') then
    select count(*)
      into v_pool_size
      from public.eligible_panel_admins(v_created_by);

    if v_pool_size < 2 then
      return null;
    end if;

    insert into public.review_panels (case_id, target_seat_count)
      values (p_case_id, v_pool_size)
      returning id into v_panel_id;

    insert into public.panel_members (panel_id, member_id)
    select v_panel_id, id
      from public.eligible_panel_admins(v_created_by);
  else
    v_verifiers := array(
      select id
        from public.eligible_panel_verifiers(v_created_by)
        order by random()
        limit least(p_policy_default, 3)
    );

    if cardinality(v_verifiers) = 0 then
      return null;
    end if;

    insert into public.review_panels (case_id, target_seat_count)
      values (p_case_id, cardinality(v_verifiers))
      returning id into v_panel_id;

    insert into public.panel_members (panel_id, member_id)
    select v_panel_id, unnest(v_verifiers);
  end if;

  update public.review_cases
    set status = 'in_review'
    where id = p_case_id;

  return v_panel_id;
end;
$$;

revoke execute on function public.assemble_review_panel(uuid, integer) from public, anon, authenticated;
grant execute on function public.assemble_review_panel(uuid, integer) to service_role;

-- Callers lock the panel before checking its seats.
create or replace function public.fill_review_seats(
  p_panel_id uuid,
  p_created_by uuid,
  p_count integer,
  p_role public.app_role default 'verifier'
)
returns setof uuid
language sql
security invoker
set search_path = ''
as $$
  insert into public.panel_members as seat (panel_id, member_id)
  select p_panel_id, ur.user_id
    from public.user_roles ur
    join public.user_statuses us on us.user_id = ur.user_id
    left join public.panel_members pm on pm.panel_id = p_panel_id and pm.member_id = ur.user_id
    where ur.role = p_role
      and us.status = 'active'
      and ur.user_id is distinct from p_created_by
      and (pm.id is null or pm.status = 'replaced')
      and not exists (select 1 from public.review_decisions where panel_member_id = pm.id)
    order by pm.id is not null, coalesce(pm.expires_at, pm.assigned_at), random()
    limit p_count
  on conflict (panel_id, member_id) do update
    set status = 'assigned',
        assigned_at = excluded.assigned_at,
        expires_at = null
    where seat.status = 'replaced'
  returning seat.member_id;
$$;

revoke all on function public.fill_review_seats(uuid, uuid, integer, public.app_role)
  from public, anon, authenticated, service_role;

create or replace function public.sweep_expired_review_seats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_panel record;
  v_needed integer;
  v_split boolean;
  v_replaced integer;
  v_filled integer;
  v_replaced_count integer := 0;
  v_assigned_count integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('sweep_expired_review_seats')) then
    return jsonb_build_object(
      'replaced_count', 0,
      'assigned_count', 0,
      'skipped', true
    );
  end if;

  for v_panel in (
    select rp.id as panel_id, rp.target_seat_count, rc.created_by
      from public.review_panels rp
      join public.review_cases rc on rc.id = rp.case_id
      where rp.closed_at is null
        and rc.status = 'in_review'
        and rc.case_type in ('guide_publish', 'guide_edit')
        and exists (
          select 1 from public.panel_members pm
            where pm.panel_id = rp.id
              and pm.status in ('assigned', 'completed')
            having count(*) < rp.target_seat_count
              or bool_or(pm.status = 'assigned' and now() > pm.expires_at)
              or (rp.target_seat_count = 2 and count(*) filter (where pm.status = 'completed') = 2)
        )
      order by random()
      limit 100
      for update of rp skip locked
  ) loop
    update public.panel_members pm
      set status = 'replaced'
      where pm.panel_id = v_panel.panel_id
        and pm.status = 'assigned'
        and now() > pm.expires_at
        and not exists (select 1 from public.review_decisions where panel_member_id = pm.id);

    get diagnostics v_replaced = row_count;
    v_replaced_count := v_replaced_count + v_replaced;

    select v_panel.target_seat_count - count(*),
           count(*) filter (where d.decision = 'approved') = 1
           and count(*) filter (where d.decision = 'rejected') = 1
      into v_needed, v_split
      from public.panel_members pm
      left join public.review_decisions d on d.panel_member_id = pm.id
      where pm.panel_id = v_panel.panel_id and pm.status in ('assigned', 'completed');

    if v_needed > 0 then
      select count(*) into v_filled
        from public.fill_review_seats(v_panel.panel_id, v_panel.created_by, v_needed);

      if v_panel.target_seat_count = 3 and v_split and v_filled = 0 then
        select count(*) into v_filled
          from public.fill_review_seats(v_panel.panel_id, v_panel.created_by, 1, 'admin');
      end if;

      v_assigned_count := v_assigned_count + v_filled;
      continue;
    end if;

    -- A split pair still needs two matching votes after the third member joins.
    continue when v_panel.target_seat_count <> 2 or not v_split or v_needed <> 0;

    perform * from public.fill_review_seats(v_panel.panel_id, v_panel.created_by, 1, 'admin');

    if not found then
      perform * from public.fill_review_seats(v_panel.panel_id, v_panel.created_by, 1);
    end if;

    continue when not found;

    update public.review_panels set target_seat_count = 3 where id = v_panel.panel_id;
    v_assigned_count := v_assigned_count + 1;
  end loop;

  return jsonb_build_object(
    'replaced_count', v_replaced_count,
    'assigned_count', v_assigned_count,
    'skipped', false
  );
end;
$$;

revoke execute on function public.sweep_expired_review_seats() from public, anon, authenticated;
grant execute on function public.sweep_expired_review_seats() to service_role;

create or replace function public.reassign_panel_member(
  p_panel_id uuid,
  p_member_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case_id uuid;
  v_created_by uuid;
  v_closed_at timestamptz;
  v_seat_id uuid;
  v_seat_status public.seat_status;
  v_new_member uuid;
begin
  select case_id, closed_at
    into v_case_id, v_closed_at
    from public.review_panels
    where id = p_panel_id
    for update;

  if not found then
    raise exception 'Review panel not found' using errcode = 'no_data_found';
  end if;

  if v_closed_at is not null then
    return null;
  end if;

  select created_by into v_created_by
    from public.review_cases
    where id = v_case_id
      and status = 'in_review'
      and case_type in ('guide_publish', 'guide_edit');

  if not found then
    return null;
  end if;

  select id, status into v_seat_id, v_seat_status
    from public.panel_members
    where panel_id = p_panel_id
      and member_id = p_member_id
    for update;

  if not found then
    raise exception 'Selected member is not on selected panel.' using errcode = 'no_data_found';
  end if;

  if v_seat_status <> 'assigned' or exists (
    select 1 from public.review_decisions where panel_member_id = v_seat_id
  ) then
    return null;
  end if;

  -- Keep the outgoing seat assigned until a different member has taken it.
  insert into public.panel_members (panel_id, member_id)
  select p_panel_id, id
    from public.eligible_panel_verifiers(v_created_by, p_panel_id)
    order by random()
    limit 1
  returning member_id into v_new_member;

  if not found then
    return null;
  end if;

  update public.panel_members
    set status = 'replaced'
    where id = v_seat_id;

  return v_new_member;
end;
$$;

revoke execute on function public.reassign_panel_member(uuid, uuid) from public, anon;
grant execute on function public.reassign_panel_member(uuid, uuid) to authenticated, service_role;

create or replace function public.cast_review_decision(
  p_case_id uuid,
  p_decision public.review_outcome,
  p_notes text default null,
  p_reasons public.decision_reason[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_panel_id uuid;
  v_member_id uuid;
  v_seat_status public.seat_status;
  v_expires_at timestamptz;
  v_decision_id uuid;
  v_created_at timestamptz;
  v_reasons public.decision_reason[];
begin
  select id into v_panel_id
    from public.review_panels
    where case_id = p_case_id and closed_at is null
    for update;

  if not found then
    raise exception 'No active review panel for this case'
      using errcode = 'invalid_parameter_value';
  end if;

  select id, status, expires_at
    into v_member_id, v_seat_status, v_expires_at
    from public.panel_members
    where panel_id = v_panel_id
      and member_id = (select auth.uid())
      and status in ('assigned', 'completed');

  if not found then
    raise exception 'You are not an active panelist on this case'
      using errcode = 'insufficient_privilege';
  end if;

  if v_seat_status = 'assigned'
     and v_expires_at is not null
     and now() > v_expires_at then
    raise exception 'Your review window for this case has closed'
      using errcode = 'check_violation';
  end if;

  insert into public.review_decisions (panel_member_id, decision, notes)
    values (v_member_id, p_decision, p_notes)
    on conflict (panel_member_id) do update
      set decision = excluded.decision, notes = excluded.notes
    returning id, created_at into v_decision_id, v_created_at;

  delete from public.review_decision_reasons where decision_id = v_decision_id;

  if p_decision = 'rejected' and p_reasons is not null then
    insert into public.review_decision_reasons (decision_id, reason)
    select v_decision_id, r from unnest(p_reasons) r;
  end if;

  update public.panel_members set status = 'completed' where id = v_member_id;

  v_reasons := case
    when p_decision = 'rejected' then coalesce(p_reasons, '{}')
    else '{}'
  end;

  return jsonb_build_object(
    'id', v_decision_id,
    'decision', p_decision,
    'notes', p_notes,
    'reasons', to_jsonb(v_reasons),
    'created_at', v_created_at
  );
end;
$$;

revoke execute on function public.cast_review_decision(uuid, public.review_outcome, text, public.decision_reason[])
  from public, anon;
grant execute on function public.cast_review_decision(
  uuid, public.review_outcome, text, public.decision_reason[]
) to authenticated;
