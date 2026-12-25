-- Paths, requests, votes, the shared map and reviews. Runs after the catalogue
-- and before private state, in a read committed transaction with an active run.
-- Each relation is staged with a policy. A row with no policy is inserted and
-- linked. Any other row stays in the source and becomes an exception, and so
-- does every row that depends on it.
set local search_path = pg_catalog, pg_temp;

-- Paths. The current revision is set after the revisions are published.
create temp table rel_objectives on commit drop as
select o.*, c.credit_id,
  case when o.created_by is not null and c.credit_id is null then 'CREDIT' end as policy
from public.objectives o
cross join lateral (select pg_temp.credit(o.created_by) as credit_id) c;

insert into app.paths (id, slug, creator_credit_id, state, created_at, updated_at)
select id, slug, credit_id,
  (case status when 'archived' then 'withdrawn' else status::text end)::app.publication_state,
  created_at, updated_at
from rel_objectives where policy is null;

select pg_temp.link('public.objectives', pg_temp.key(id), 'app.paths', pg_temp.key(id))
from rel_objectives where policy is null;

select pg_temp.reject('public.objectives', pg_temp.key(id), policy)
from rel_objectives where policy is not null;

-- The source records neither the actor nor the time of a withdrawal.
insert into app.moderation_events (id, target_kind, target_id, action)
select pg_temp.derived('path_withdrawal', id), 'path', id, 'withdraw'
from rel_objectives where policy is null and status = 'archived';

select pg_temp.link('public.objectives', pg_temp.key(id),
  'app.moderation_events', pg_temp.key(pg_temp.derived('path_withdrawal', id)))
from rel_objectives where policy is null and status = 'archived';

-- Requests come before path nodes, which can name them. A request with no
-- author row has an unknown requester.
create temp table rel_requests on commit drop as
select r.*,
  case
    when r.dependent_guide_base_id is not null
      and not exists (select from app.guide_families f where f.id = r.dependent_guide_base_id) then 'PARENT'
    when r.resolved_guide_base_id is not null
      and not exists (select from app.guide_families f where f.id = r.resolved_guide_base_id) then 'PARENT'
    when r.objective_id is not null
      and not exists (select from app.paths p where p.id = r.objective_id) then 'PARENT'
  end as policy
from public.requests r;

create temp table rel_request_authors on commit drop as
select a.*, c.credit_id,
  case
    when r.id is null or r.policy is not null then 'PARENT'
    when a.author_id is not null and c.credit_id is null then 'CREDIT'
  end as policy
from api.request_authors a
left join rel_requests r on r.id = a.request_id
cross join lateral (select pg_temp.credit(a.author_id) as credit_id) c;

insert into app.requests (
  id, title, summary, requester_credit_id, dependent_family_id, path_id, official_family_id, created_at
)
select r.id, r.title, r.summary, a.credit_id, r.dependent_guide_base_id, r.objective_id,
  r.resolved_guide_base_id, r.created_at
from rel_requests r
left join rel_request_authors a on a.request_id = r.id and a.policy is null
where r.policy is null;

select pg_temp.link('public.requests', pg_temp.key(id), 'app.requests', pg_temp.key(id))
from rel_requests where policy is null;

select pg_temp.reject('public.requests', pg_temp.key(id), policy)
from rel_requests where policy is not null;

select pg_temp.link('api.request_authors', jsonb_build_object('request_id', request_id),
  'app.requests', pg_temp.key(request_id))
from rel_request_authors where policy is null;

select pg_temp.reject('api.request_authors', jsonb_build_object('request_id', request_id), policy)
from rel_request_authors where policy is not null;

create temp table rel_request_claims on commit drop as
select c.*,
  case
    when not exists (select from app.requests r where r.id = c.todo_id)
      or not exists (select from app.guide_families f where f.id = c.guide_base_id) then 'PARENT'
  end as policy
from public.request_claims c;

insert into app.request_claims (request_id, family_id, created_at)
select todo_id, guide_base_id, created_at
from rel_request_claims where policy is null;

select pg_temp.link('public.request_claims',
  jsonb_build_object('todo_id', todo_id, 'guide_base_id', guide_base_id),
  'app.request_claims',
  jsonb_build_object('request_id', todo_id, 'family_id', guide_base_id))
from rel_request_claims where policy is null;

select pg_temp.reject('public.request_claims',
  jsonb_build_object('todo_id', todo_id, 'guide_base_id', guide_base_id), policy)
from rel_request_claims where policy is not null;

-- The source records no answer time, so it stays null.
create temp table rel_request_answers on commit drop as
select a.*,
  case
    when not exists (select from app.requests r where r.id = a.request_id)
      or not exists (select from app.guide_editions e where e.id = a.edition_id) then 'PARENT'
  end as policy
from api.request_answers a;

insert into app.request_answers (request_id, edition_id)
select request_id, edition_id
from rel_request_answers where policy is null;

select pg_temp.link('api.request_answers',
  jsonb_build_object('request_id', request_id, 'edition_id', edition_id),
  'app.request_answers',
  jsonb_build_object('request_id', request_id, 'edition_id', edition_id))
from rel_request_answers where policy is null;

select pg_temp.reject('api.request_answers',
  jsonb_build_object('request_id', request_id, 'edition_id', edition_id), policy)
from rel_request_answers where policy is not null;

-- The requester's choice changes neither the official answer nor the map.
update app.requests r
set chosen_edition_id = a.resolved_edition_id
from rel_request_authors a
join app.request_answers n on n.request_id = a.request_id and n.edition_id = a.resolved_edition_id
where r.id = a.request_id and a.policy is null;

select pg_temp.reject('api.request_authors', jsonb_build_object('request_id', a.request_id), 'POINTER')
from rel_request_authors a
where a.policy is null and a.resolved_edition_id is not null
  and not exists (
    select from app.request_answers n
    where n.request_id = a.request_id and n.edition_id = a.resolved_edition_id
  );

-- Path revisions. The source allows a base from another path; the target does not.
create temp table rel_objective_revisions on commit drop as
select r.*, c.credit_id,
  case
    when not exists (select from app.paths p where p.id = r.objective_id) then 'PARENT'
    when r.author_id is not null and c.credit_id is null then 'CREDIT'
    when r.status = 'draft' and r.author_id is null then 'CREDIT'
    when (r.status = 'published') <> (r.published_at is not null) then 'TIME'
    when r.based_on_revision_id is not null and not exists (
      select from public.objective_revisions b
      where b.id = r.based_on_revision_id and b.objective_id = r.objective_id
    ) then 'PARENT'
  end as policy
from public.objective_revisions r
cross join lateral (select pg_temp.credit(r.author_id) as credit_id) c;

with recursive blocked (id) as (
  select id from rel_objective_revisions where policy is not null
  union
  select r.id from rel_objective_revisions r join blocked b on b.id = r.based_on_revision_id
)
update rel_objective_revisions r set policy = 'PARENT'
from blocked b
where b.id = r.id and r.policy is null;

-- Every revision starts as a draft, because only a draft accepts its content.
insert into app.path_revisions (
  id, path_id, credit_id, title, summary, change_summary, based_on_revision_id, created_at, updated_at
)
select id, objective_id, credit_id, title, summary, change_summary, based_on_revision_id, created_at, updated_at
from rel_objective_revisions where policy is null;

select pg_temp.link('public.objective_revisions', pg_temp.key(id), 'app.path_revisions', pg_temp.key(id))
from rel_objective_revisions where policy is null;

select pg_temp.reject('public.objective_revisions', pg_temp.key(id), policy)
from rel_objective_revisions where policy is not null;

create temp table rel_objective_revision_nodes on commit drop as
select n.*,
  case
    when not exists (select from app.path_revisions r where r.id = n.revision_id) then 'PARENT'
    when n.guide_id is not null and not exists (
      select from app.guide_variations v where v.id = n.guide_id and v.family_id = n.guide_base_id
    ) then 'PARENT'
    when n.request_id is not null
      and not exists (select from app.requests q where q.id = n.request_id) then 'PARENT'
  end as policy
from public.objective_revision_nodes n;

insert into app.path_nodes (
  id, revision_id, family_id, variation_id, request_id, title, summary, note,
  is_target, is_included, is_featured, target_position
)
select id, revision_id, guide_base_id, guide_id, request_id, title, summary, note,
  is_target, is_included, is_featured, target_position
from rel_objective_revision_nodes where policy is null;

select pg_temp.link('public.objective_revision_nodes', pg_temp.key(id), 'app.path_nodes', pg_temp.key(id))
from rel_objective_revision_nodes where policy is null;

select pg_temp.reject('public.objective_revision_nodes', pg_temp.key(id), policy)
from rel_objective_revision_nodes where policy is not null;

create temp table rel_objective_revision_edges on commit drop as
select e.*, k.key,
  case
    when not exists (
      select from app.path_nodes n where n.id = e.from_node_id and n.revision_id = e.revision_id
    ) or not exists (
      select from app.path_nodes n where n.id = e.to_node_id and n.revision_id = e.revision_id
    ) then 'PARENT'
  end as policy
from public.objective_revision_edges e
cross join lateral (
  select jsonb_build_object(
    'revision_id', e.revision_id, 'from_node_id', e.from_node_id, 'to_node_id', e.to_node_id
  ) as key
) k;

insert into app.path_edges (revision_id, from_node_id, to_node_id)
select revision_id, from_node_id, to_node_id
from rel_objective_revision_edges where policy is null;

select pg_temp.link('public.objective_revision_edges', key, 'app.path_edges', key)
from rel_objective_revision_edges where policy is null;

select pg_temp.reject('public.objective_revision_edges', key, policy)
from rel_objective_revision_edges where policy is not null;

create temp table rel_objective_revision_node_orders on commit drop as
select o.*, k.key,
  case
    when not exists (
      select from app.path_nodes n where n.id = o.target_node_id and n.revision_id = o.revision_id
    ) or not exists (
      select from app.path_nodes n where n.id = o.node_id and n.revision_id = o.revision_id
    ) then 'PARENT'
  end as policy
from public.objective_revision_node_orders o
cross join lateral (
  select jsonb_build_object(
    'revision_id', o.revision_id, 'target_node_id', o.target_node_id, 'node_id', o.node_id
  ) as key
) k;

insert into app.path_node_orders (revision_id, target_node_id, node_id, position)
select revision_id, target_node_id, node_id, position
from rel_objective_revision_node_orders where policy is null;

select pg_temp.link('public.objective_revision_node_orders', key, 'app.path_node_orders', key)
from rel_objective_revision_node_orders where policy is null;

select pg_temp.reject('public.objective_revision_node_orders', key, policy)
from rel_objective_revision_node_orders where policy is not null;

create temp table rel_objective_revision_subjects on commit drop as
select s.*,
  case
    when not exists (select from app.path_revisions r where r.id = s.objective_revision_id)
      or not exists (select from app.subjects t where t.id = s.subject_id) then 'PARENT'
  end as policy
from public.objective_revision_subjects s;

insert into app.path_revision_subjects (revision_id, subject_id)
select objective_revision_id, subject_id
from rel_objective_revision_subjects where policy is null;

select pg_temp.link('public.objective_revision_subjects',
  jsonb_build_object('objective_revision_id', objective_revision_id, 'subject_id', subject_id),
  'app.path_revision_subjects',
  jsonb_build_object('revision_id', objective_revision_id, 'subject_id', subject_id))
from rel_objective_revision_subjects where policy is null;

select pg_temp.reject('public.objective_revision_subjects',
  jsonb_build_object('objective_revision_id', objective_revision_id, 'subject_id', subject_id), policy)
from rel_objective_revision_subjects where policy is not null;

-- The lifecycle has no direct move from draft to published. Neither step
-- changes the source times.
update app.path_revisions t set status = 'proposed'
from rel_objective_revisions r
where r.id = t.id and r.policy is null and r.status = 'published';

update app.path_revisions t set status = 'published', published_at = r.published_at
from rel_objective_revisions r
where r.id = t.id and r.policy is null and r.status = 'published';

update app.paths p set current_revision_id = o.current_revision_id
from rel_objectives o
join app.path_revisions r
  on r.id = o.current_revision_id and r.path_id = o.id and r.status = 'published'
where p.id = o.id;

select pg_temp.reject('public.objectives', pg_temp.key(o.id), 'POINTER')
from rel_objectives o
where o.policy is null and o.current_revision_id is not null
  and not exists (
    select from app.paths p where p.id = o.id and p.current_revision_id = o.current_revision_id
  );

-- Review cases keep their source status. Two open cases for one edition are
-- both exceptions.
create temp table rel_review_cases on commit drop as
select c.*, g.guide_revision_id, o.credit_id,
  case
    when not exists (select from app.guide_editions e where e.id = g.guide_revision_id) then 'PARENT'
    when c.created_by is not null and o.credit_id is null then 'CREDIT'
    when c.status in ('pending', 'in_review')
      and count(*) filter (where c.status in ('pending', 'in_review'))
        over (partition by g.guide_revision_id) > 1 then 'UNIQUE'
  end as policy
from public.review_cases c
left join public.guide_review_cases g on g.case_id = c.id
cross join lateral (select pg_temp.credit(c.created_by) as credit_id) o;

insert into app.review_cases (
  id, case_type, edition_id, opened_by_credit_id, status, time_limit, created_at, updated_at
)
select id, case_type::text::app.case_type, guide_revision_id, credit_id,
  status::text::app.case_status, time_limit, created_at, updated_at
from rel_review_cases where policy is null;

select pg_temp.link('public.review_cases', pg_temp.key(id), 'app.review_cases', pg_temp.key(id))
from rel_review_cases where policy is null;

select pg_temp.reject('public.review_cases', pg_temp.key(id), policy)
from rel_review_cases where policy is not null;

select pg_temp.link('public.guide_review_cases', jsonb_build_object('case_id', id),
  'app.review_cases', pg_temp.key(id))
from rel_review_cases where policy is null;

select pg_temp.reject('public.guide_review_cases', jsonb_build_object('case_id', id), 'PARENT')
from rel_review_cases where policy is not null and guide_revision_id is not null;

-- An active edge with a draft end was never approved, so it becomes a proposal.
-- The source showed a review group the prerequisites that lead to the reviewed
-- topic. That is the only evidence that joins an edge to a case. An edge added
-- after the submission, or a topic with several open cases, is ambiguous.
create temp table rel_guide_edges on commit drop as
select e.*, p.is_proposal, k.case_ids,
  case
    when not exists (select from app.guide_families f where f.id = e.from_guide_base_id)
      or not exists (select from app.guide_families f where f.id = e.to_guide_base_id) then 'PARENT'
    when cardinality(k.case_ids) > 1 or e.created_at > k.opened_at then 'SPLIT'
    when k.case_ids is not null
      and not exists (select from app.review_cases c where c.id = k.case_ids[1]) then 'PARENT'
  end as policy
from public.guide_edges e
left join public.guide_bases source on source.id = e.from_guide_base_id
left join public.guide_bases target on target.id = e.to_guide_base_id
cross join lateral (
  select not e.is_suspended and (source.status = 'draft' or target.status = 'draft') as is_proposal
) p
cross join lateral (
  select array_agg(c.id order by c.id) as case_ids, min(c.created_at) as opened_at
  from public.guides g
  join public.guide_revisions r on r.guide_id = g.id
  join public.guide_review_cases gc on gc.guide_revision_id = r.id
  join public.review_cases c on c.id = gc.case_id
  where p.is_proposal and target.status = 'draft' and e.edge_type = 'prerequisite'
    and g.guide_base_id = e.to_guide_base_id
    and c.status in ('pending', 'in_review')
) k;

-- Each active edge on a circle is an exception, so the cause is named.
with recursive active as (
  select id, from_guide_base_id, to_guide_base_id
  from rel_guide_edges
  where policy is null and not is_proposal and not is_suspended and edge_type = 'prerequisite'
), reached (origin, family_id) as (
  select to_guide_base_id, to_guide_base_id from active
  union
  select r.origin, a.to_guide_base_id
  from reached r
  join active a on a.from_guide_base_id = r.family_id
)
update rel_guide_edges e set policy = 'VALUE'
from active a
join reached r on r.origin = a.to_guide_base_id and r.family_id = a.from_guide_base_id
where e.id = a.id;

insert into app.prerequisite_edges (
  id, from_family_id, to_family_id, edge_type, is_suspended, created_at, updated_at
)
select id, from_guide_base_id, to_guide_base_id, edge_type::text::app.edge_type,
  is_suspended, created_at, updated_at
from rel_guide_edges where policy is null and not is_proposal;

select pg_temp.link('public.guide_edges', pg_temp.key(id), 'app.prerequisite_edges', pg_temp.key(id))
from rel_guide_edges where policy is null and not is_proposal;

-- The first panel freezes the proposals of a case, so these come before the
-- panels. The source does not record who proposed an edge.
insert into app.graph_proposals (
  id, kind, from_family_id, to_family_id, edge_type, case_id, state, created_at
)
select id, 'edge_add', from_guide_base_id, to_guide_base_id, edge_type::text::app.edge_type, case_ids[1],
  (case when case_ids is null then 'open' else 'in_review' end)::app.proposal_state, created_at
from rel_guide_edges where policy is null and is_proposal;

select pg_temp.link('public.guide_edges', pg_temp.key(id), 'app.graph_proposals', pg_temp.key(id),
  jsonb_build_object('updated_at', updated_at))
from rel_guide_edges where policy is null and is_proposal;

select pg_temp.reject('public.guide_edges', pg_temp.key(id), policy, coalesce((
  select jsonb_agg(jsonb_build_object('source_relation', 'public.review_cases', 'source_key', pg_temp.key(c.id)))
  from unnest(case_ids) as c (id)
), '[]'))
from rel_guide_edges where policy is not null;

create temp table rel_review_panels on commit drop as
select p.*,
  case
    when c.id is null then 'PARENT'
    when p.target_seat_count <= 0 then 'VALUE'
    when (p.closed_at is null) <> (p.outcome is null) then 'VALUE'
    when p.closed_at is null and c.status in ('approved', 'rejected') then 'VALUE'
    when p.closed_at is null
      and count(*) filter (where p.closed_at is null) over (partition by p.case_id) > 1 then 'UNIQUE'
  end as policy
from public.review_panels p
left join app.review_cases c on c.id = p.case_id;

insert into app.review_panels (id, case_id, target_seat_count, opened_at, closed_at, outcome)
select id, case_id, target_seat_count, opened_at, closed_at, outcome::text::app.review_outcome
from rel_review_panels where policy is null;

select pg_temp.link('public.review_panels', pg_temp.key(id), 'app.review_panels', pg_temp.key(id))
from rel_review_panels where policy is null;

select pg_temp.reject('public.review_panels', pg_temp.key(id), policy)
from rel_review_panels where policy is not null;

-- A completed seat and its decision only stand together, so a decision that
-- cannot be kept also holds back its seat. Expiry times do not restart, and a
-- replaced seat gets no replacement record, because the source has none.
create temp table rel_panel_members on commit drop as
select m.*, o.credit_id, d.id as decision_id,
  case
    when p.id is null then 'PARENT'
    when m.member_id is not null and o.credit_id is null then 'CREDIT'
    when m.assigned_at > p.closed_at or d.created_at > p.closed_at then 'TIME'
    when p.closed_at is null and o.credit_id in (c.opened_by_credit_id, e.credit_id) then 'VALUE'
    when (d.id is not null) <> (m.status = 'completed') then 'VALUE'
  end as policy
from public.panel_members m
left join app.review_panels p on p.id = m.panel_id
left join app.review_cases c on c.id = p.case_id
left join app.guide_editions e on e.id = c.edition_id
left join public.review_decisions d on d.panel_member_id = m.id
cross join lateral (select pg_temp.credit(m.member_id) as credit_id) o;

insert into app.review_seats (id, panel_id, member_credit_id, status, assigned_at, expires_at)
select id, panel_id, credit_id, status::text::app.seat_status, assigned_at, expires_at
from rel_panel_members where policy is null;

select pg_temp.link('public.panel_members', pg_temp.key(id), 'app.review_seats', pg_temp.key(id))
from rel_panel_members where policy is null;

select pg_temp.reject('public.panel_members', pg_temp.key(id), policy,
  case when decision_id is null then '[]'::jsonb else jsonb_build_array(
    jsonb_build_object('source_relation', 'public.review_decisions', 'source_key', pg_temp.key(decision_id))
  ) end)
from rel_panel_members where policy is not null;

-- A content vote never becomes a map vote, so map_decision stays null.
create temp table rel_review_decisions on commit drop as
select d.*,
  case
    when d.created_at > p.closed_at then 'TIME'
    when not exists (select from app.review_seats s where s.id = d.panel_member_id) then 'PARENT'
  end as policy
from public.review_decisions d
left join public.panel_members m on m.id = d.panel_member_id
left join public.review_panels p on p.id = m.panel_id;

insert into app.review_decisions (id, seat_id, decision, notes, created_at)
select id, panel_member_id, decision::text::app.review_outcome, notes, created_at
from rel_review_decisions where policy is null;

select pg_temp.link('public.review_decisions', pg_temp.key(id), 'app.review_decisions', pg_temp.key(id))
from rel_review_decisions where policy is null;

select pg_temp.reject('public.review_decisions', pg_temp.key(id), policy)
from rel_review_decisions where policy is not null;

create temp table rel_review_decision_reasons on commit drop as
select r.*, jsonb_build_object('decision_id', r.decision_id, 'reason', r.reason) as key,
  case
    when not exists (select from app.review_decisions d where d.id = r.decision_id) then 'PARENT'
  end as policy
from public.review_decision_reasons r;

insert into app.review_decision_reasons (decision_id, reason)
select decision_id, reason::text::app.decision_reason
from rel_review_decision_reasons where policy is null;

select pg_temp.link('public.review_decision_reasons', key, 'app.review_decision_reasons', key)
from rel_review_decision_reasons where policy is null;

select pg_temp.reject('public.review_decision_reasons', key, policy)
from rel_review_decision_reasons where policy is not null;

-- The source allows a comment on an edition that its case does not review, and
-- a partial source range. The target allows neither.
create temp table rel_review_threads on commit drop as
select t.*, o.credit_id,
  case
    when not exists (
      select from app.review_cases c where c.id = t.case_id and c.edition_id = t.revision_id
    ) then 'PARENT'
    when t.author_id is not null and o.credit_id is null then 'CREDIT'
    when num_nonnulls(t.source_start, t.source_end, t.source_text) in (1, 2) then 'VALUE'
  end as policy
from public.review_threads t
cross join lateral (select pg_temp.credit(t.author_id) as credit_id) o;

insert into app.review_threads (
  id, case_id, edition_id, author_credit_id, anchor_kind, start_block, start_offset, end_block, end_offset,
  quote, body, source_start, source_end, source_text, created_at, edited_at, deleted_at
)
select id, case_id, revision_id, credit_id, anchor_kind::text::app.anchor_kind,
  start_block, start_offset, end_block, end_offset,
  quote, body, source_start, source_end, source_text, created_at, edited_at, deleted_at
from rel_review_threads where policy is null;

select pg_temp.link('public.review_threads', pg_temp.key(id), 'app.review_threads', pg_temp.key(id))
from rel_review_threads where policy is null;

select pg_temp.reject('public.review_threads', pg_temp.key(id), policy)
from rel_review_threads where policy is not null;

create temp table rel_review_thread_replies on commit drop as
select r.*, o.credit_id,
  case
    when not exists (select from app.review_threads t where t.id = r.thread_id) then 'PARENT'
    when r.author_id is not null and o.credit_id is null then 'CREDIT'
  end as policy
from public.review_thread_replies r
cross join lateral (select pg_temp.credit(r.author_id) as credit_id) o;

insert into app.review_replies (id, thread_id, author_credit_id, body, created_at, edited_at, deleted_at)
select id, thread_id, credit_id, body, created_at, edited_at, deleted_at
from rel_review_thread_replies where policy is null;

select pg_temp.link('public.review_thread_replies', pg_temp.key(id), 'app.review_replies', pg_temp.key(id))
from rel_review_thread_replies where policy is null;

select pg_temp.reject('public.review_thread_replies', pg_temp.key(id), policy)
from rel_review_thread_replies where policy is not null;

-- The catalogue marks an applied edition as accepted edits of the reviewed one.
create temp table rel_review_suggestions on commit drop as
select s.*, o.credit_id, o.decider_credit_id,
  case
    when not exists (
      select from app.review_cases c where c.id = s.case_id and c.edition_id = s.revision_id
    ) then 'PARENT'
    when (s.author_id is not null and o.credit_id is null)
      or (s.decided_by is not null and o.decider_credit_id is null) then 'CREDIT'
    when s.status = 'pending' and s.decided_by is not null then 'VALUE'
    when s.applied_revision_id is not null and not exists (
      select from app.guide_editions reviewed
      join app.guide_editions applied on applied.parent_edition_id = reviewed.id
      where reviewed.id = s.revision_id and applied.id = s.applied_revision_id
        and applied.variation_id = reviewed.variation_id
        and applied.credit_id is not distinct from reviewed.credit_id
        and applied.origin = 'accepted_edits' and applied.approved_at is not null
    ) then 'PARENT'
  end as policy
from public.review_suggestions s
cross join lateral (
  select pg_temp.credit(s.author_id) as credit_id, pg_temp.credit(s.decided_by) as decider_credit_id
) o;

insert into app.review_suggestions (
  id, case_id, edition_id, author_credit_id, block_index, block_length, quote, source_start, source_end,
  source_text, proposed, note, status, decided_by_credit_id, decided_at, applied_edition_id, created_at
)
select id, case_id, revision_id, credit_id, block_index, block_length, quote, source_start, source_end,
  source_text, proposed, note, status::text::app.suggestion_status, decider_credit_id, decided_at,
  applied_revision_id, created_at
from rel_review_suggestions where policy is null;

select pg_temp.link('public.review_suggestions', pg_temp.key(id), 'app.review_suggestions', pg_temp.key(id))
from rel_review_suggestions where policy is null;

select pg_temp.reject('public.review_suggestions', pg_temp.key(id), policy)
from rel_review_suggestions where policy is not null;

-- Without these rows the deadline job would send the same notice again.
create temp table rel_review_deadline_notifications on commit drop as
select n.*,
  jsonb_build_object('seat_id', n.seat_id, 'member_id', n.member_id, 'expires_at', n.expires_at) as key,
  case
    when not exists (select from app.review_seats s where s.id = n.seat_id) then 'PARENT'
    when not exists (select from app.accounts a where a.id = n.member_id) then 'ACCOUNT'
  end as policy
from public.review_deadline_notifications n;

insert into app.review_deadline_notices (seat_id, member_id, expires_at)
select seat_id, member_id, expires_at
from rel_review_deadline_notifications where policy is null;

select pg_temp.link('public.review_deadline_notifications', key, 'app.review_deadline_notices', key)
from rel_review_deadline_notifications where policy is null;

select pg_temp.reject('public.review_deadline_notifications', key, policy)
from rel_review_deadline_notifications where policy is not null;

-- The source records neither the edition a reader saw nor when a vote last
-- became an upvote, so both stay null.
create temp table rel_votes on commit drop as
select v.*,
  case
    when not exists (select from app.guide_variations g where g.id = v.guide_id) then 'PARENT'
    when not exists (select from app.accounts a where a.id = v.voter_id) then 'ACCOUNT'
  end as policy
from public.votes v;

insert into app.votes (voter_id, variation_id, direction, reason, note, created_at, updated_at)
select voter_id, guide_id, direction::text::app.vote_direction, reason::text::app.downvote_reason,
  note, created_at, updated_at
from rel_votes where policy is null;

select pg_temp.link('public.votes',
  jsonb_build_object('voter_id', voter_id, 'guide_id', guide_id),
  'app.votes',
  jsonb_build_object('voter_id', voter_id, 'variation_id', guide_id))
from rel_votes where policy is null;

select pg_temp.reject('public.votes', jsonb_build_object('voter_id', voter_id, 'guide_id', guide_id), policy)
from rel_votes where policy is not null;

-- A replaced seat passes this check only while the import run is active, so the
-- check cannot wait for the commit.
set constraints app.check_seat_outcome immediate;
set constraints app.check_seat_outcome deferred;
