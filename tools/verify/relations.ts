import type { Audit } from './audit';

// Credits have random IDs. A person without a credit keeps the profile UUID here,
// which no credit may use, so a lost credit differs instead of reading as null.
//
// A few sources have no approved destination. They carry a state that the target
// cannot hold, so the comparison fails whether the row was copied or skipped.
export async function verify(audit: Audit) {
  // The source state of a topic decides. A Community edition can publish a draft
  // topic in the target, but it never approves that topic's place on the map.
  await audit.compare('prerequisite_edges', ['id'], `
    select e.id, e.from_guide_base_id as from_family_id, e.to_guide_base_id as to_family_id,
           e.edge_type, e.is_suspended, e.created_at, e.updated_at
    from public.guide_edges e
    join public.guide_bases f on f.id = e.from_guide_base_id
    join public.guide_bases t on t.id = e.to_guide_base_id
    where e.is_suspended or (f.status <> 'draft' and t.status <> 'draft')
  `);

  // The source review screen shows a case the prerequisites that lead into its own
  // topic. Only that links an edge to a case, and two open cases prove neither.
  await audit.compare('graph_proposals', ['id'], `
    with open_cases as (
      select g.guide_base_id, array_agg(c.id) as ids
      from public.review_cases c
      join public.guide_review_cases l on l.case_id = c.id
      join public.guide_revisions r on r.id = l.guide_revision_id
      join public.guides g on g.id = r.guide_id
      where c.status in ('pending', 'in_review')
      group by g.guide_base_id
    )
    select e.id, 'edge_add' as kind,
           e.from_guide_base_id as from_family_id, e.to_guide_base_id as to_family_id, e.edge_type,
           null::uuid as edge_id, null::uuid as path_revision_id,
           case when cardinality(o.ids) = 1 then o.ids[1] end as case_id,
           null::uuid as proposer_credit_id, null::text as rationale,
           case
             when o.ids is null then 'open'
             when cardinality(o.ids) = 1 then 'in_review'
             else 'unresolved: several open cases'
           end as state,
           null::uuid as decided_by_credit_id, null::timestamptz as decided_at, e.created_at
    from public.guide_edges e
    join public.guide_bases f on f.id = e.from_guide_base_id
    join public.guide_bases t on t.id = e.to_guide_base_id
    left join open_cases o
      on o.guide_base_id = t.id and t.status = 'draft' and e.edge_type = 'prerequisite'
    where not e.is_suspended and (f.status = 'draft' or t.status = 'draft')
  `);

  await audit.compare('paths', ['id'], `
    select o.id, o.slug, coalesce(c.id, o.created_by) as creator_credit_id, o.current_revision_id,
           case o.status when 'archived' then 'withdrawn' else o.status::text end as state,
           o.created_at, o.updated_at
    from public.objectives o
    left join app.credits c on c.account_id = o.created_by
  `);

  await audit.compare('path_revisions', ['id'], `
    select r.id, r.objective_id as path_id, coalesce(c.id, r.author_id) as credit_id,
           r.title, r.summary, r.change_summary, r.based_on_revision_id,
           r.status, 1 as version, r.created_at, r.updated_at, r.published_at
    from public.objective_revisions r
    left join app.credits c on c.account_id = r.author_id
    where r.status <> 'draft' or r.author_id is not null
  `);

  // A path draft of a deleted account has no owner, so nothing of it is copied.
  const owned = (field: string) => `not exists (
    select from public.objective_revisions r
    where r.id = ${field} and r.status = 'draft' and r.author_id is null
  )`;

  await audit.compare('path_nodes', ['id'], `
    select n.id, n.revision_id, n.guide_base_id as family_id, n.guide_id as variation_id,
           n.request_id, n.title, n.summary, n.note,
           n.is_target, n.is_included, n.is_featured, n.target_position
    from public.objective_revision_nodes n where ${owned("n.revision_id")}
  `);

  await audit.compare('path_edges', ['revision_id', 'from_node_id', 'to_node_id'], `
    select e.revision_id, e.from_node_id, e.to_node_id
    from public.objective_revision_edges e where ${owned("e.revision_id")}
  `);

  await audit.compare('path_node_orders', ['revision_id', 'target_node_id', 'node_id'], `
    select o.revision_id, o.target_node_id, o.node_id, o.position
    from public.objective_revision_node_orders o where ${owned("o.revision_id")}
  `);

  await audit.compare('path_revision_subjects', ['revision_id', 'subject_id'], `
    select s.objective_revision_id as revision_id, s.subject_id
    from public.objective_revision_subjects s where ${owned("s.objective_revision_id")}
  `);

  // A chosen answer is not an official resolution. Each keeps its own column.
  await audit.compare('requests', ['id'], `
    select r.id, r.title, r.summary, coalesce(c.id, a.author_id) as requester_credit_id,
           r.dependent_guide_base_id as dependent_family_id, r.objective_id as path_id,
           a.resolved_edition_id as chosen_edition_id,
           r.resolved_guide_base_id as official_family_id, r.created_at
    from public.requests r
    left join api.request_authors a on a.request_id = r.id
    left join app.credits c on c.account_id = a.author_id
  `);

  await audit.compare('request_claims', ['request_id', 'family_id'], `
    select c.todo_id as request_id, c.guide_base_id as family_id, c.created_at
    from public.request_claims c
  `);

  // The source has no answer time.
  await audit.compare('request_answers', ['request_id', 'edition_id'], `
    select a.request_id, a.edition_id, null::timestamptz as answered_at
    from api.request_answers a
  `);

  // The source records neither the edition a voter saw nor when a vote turned up.
  await audit.compare('votes', ['voter_id', 'variation_id'], `
    select v.voter_id, v.guide_id as variation_id, v.direction, v.reason, v.note,
           null::uuid as cast_on_edition_id, v.created_at, v.updated_at, null::timestamptz as up_since
    from public.votes v
  `);

  // An imported case type needs an edition, so a case without its link cannot match.
  await audit.compare('review_cases', ['id'], `
    select r.id, r.case_type, l.guide_revision_id as edition_id,
           coalesce(c.id, r.created_by) as opened_by_credit_id,
           r.status, r.time_limit, r.created_at, r.updated_at, null::uuid as answers_request_id
    from public.review_cases r
    left join public.guide_review_cases l on l.case_id = r.id
    left join app.credits c on c.account_id = r.created_by
  `);

  await audit.compare('review_panels', ['id'], `
    select p.id, p.case_id, p.target_seat_count, p.opened_at, p.closed_at, p.outcome
    from public.review_panels p
  `);

  await audit.compare('review_seats', ['id'], `
    select m.id, m.panel_id, coalesce(c.id, m.member_id) as member_credit_id,
           m.status, m.assigned_at, m.expires_at
    from public.panel_members m
    left join app.credits c on c.account_id = m.member_id
  `);

  // The source keeps no replacement history. Any imported row would be invented.
  await audit.compare('review_replacements', ['old_seat_id'], `
    select null::uuid as old_seat_id, null::uuid as new_seat_id, null::uuid as actor_credit_id,
           null::text as reason, null::timestamptz as replaced_at
    where false
  `);

  // A past vote on the text never counts as a vote on the map.
  await audit.compare('review_decisions', ['id'], `
    select d.id, d.panel_member_id as seat_id, d.decision, d.notes, d.created_at,
           null::text as map_decision, false as changes_requested
    from public.review_decisions d
  `);

  await audit.compare('review_decision_reasons', ['decision_id', 'reason'], `
    select r.decision_id, r.reason
    from public.review_decision_reasons r
  `);

  await audit.compare('review_threads', ['id'], `
    select t.id, t.case_id, t.revision_id as edition_id, coalesce(c.id, t.author_id) as author_credit_id,
           t.anchor_kind, t.start_block, t.start_offset, t.end_block, t.end_offset, t.quote, t.body,
           t.source_start, t.source_end, t.source_text, t.created_at, t.edited_at, t.deleted_at
    from public.review_threads t
    left join app.credits c on c.account_id = t.author_id
  `);

  await audit.compare('review_replies', ['id'], `
    select r.id, r.thread_id, coalesce(c.id, r.author_id) as author_credit_id,
           r.body, r.created_at, r.edited_at, r.deleted_at
    from public.review_thread_replies r
    left join app.credits c on c.account_id = r.author_id
  `);

  await audit.compare('review_suggestions', ['id'], `
    select s.id, s.case_id, s.revision_id as edition_id, coalesce(a.id, s.author_id) as author_credit_id,
           s.block_index, s.block_length, s.quote, s.source_start, s.source_end, s.source_text,
           s.proposed, s.note, s.status, coalesce(d.id, s.decided_by) as decided_by_credit_id,
           s.decided_at, s.applied_revision_id as applied_edition_id, s.created_at
    from public.review_suggestions s
    left join app.credits a on a.account_id = s.author_id
    left join app.credits d on d.account_id = s.decided_by
  `);

  await audit.compare('review_deadline_notices', ['seat_id', 'member_id', 'expires_at'], `
    select n.seat_id, n.member_id, n.expires_at
    from public.review_deadline_notifications n
  `);
}
