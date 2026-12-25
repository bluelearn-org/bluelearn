import { destinations } from "./destinations";
import { type Audit, identifier, sources } from "./audit";

// The ledger is evidence to challenge, not the source of the expected records.
export async function lineage(audit: Audit) {
  audit.phase = "ledger";
  const db = audit.db;
  const [status] = await db`
    select (select count(*)::int from app_import.exceptions where resolved_at is null) as outstanding,
      (select count(*)::int from app_import.runs where state = 'running') as incomplete,
      (select id from app_import.runs where state = 'complete' order by finished_at desc limit 1) as latest`;
  audit.fail("ledger", "unresolved", status.outstanding);
  audit.fail("ledger", "incomplete", status.incomplete);
  if (!status.latest) audit.fail("ledger", "no_complete_copy");

  const result: Record<string, { mapped: number; split: number; excluded: number }> = {};
  let total = 0;
  const contracts = { ...sources, "auth.users": { keys: ["id"], outputs: ["auth.users"] } };
  for (const [table, spec] of Object.entries(contracts)) {
    if (!spec.keys || !spec.outputs?.length || !audit.source[table]) continue;
    audit.phase = table;
    const keys = spec.keys.map(k => `'${k}', s.${identifier(k)}`).join(",");
    const pairs = destinations(table, spec.keys, spec.outputs);
    const [rows] = await audit.rows<{
      mapped: number; split: number; excluded: number; unresolved: number; links: number;
    }>(`
      with records as (
        select jsonb_build_object(${keys}) as k, ${pairs} as pairs from ${table} s
      ), links as (
        select source_key, count(*) as destinations, jsonb_object_agg(target_relation,target_key) as pairs
        from app_import.identity_map where source_relation = '${table}' group by source_key
      )
      select count(*) filter(where destinations = 1 and not l.pairs ? 'excluded')::int as mapped,
        count(*) filter(where destinations > 1)::int as split,
        count(*) filter(where l.pairs ? 'excluded')::int as excluded,
        count(*) filter(where r.pairs is distinct from l.pairs)::int as unresolved,
        coalesce(sum(destinations),0)::int as links
      from records r full join links l on k = source_key`);
    audit.fail(table, "wrong_destination", rows.unresolved);
    total += rows.links;
    result[table] = { mapped: rows.mapped, split: rows.split, excluded: rows.excluded };
  }
  if (total !== audit.target["app_import.identity_map"].rows) audit.fail("ledger", "unclaimed_links");

  const [stale] = await db`select count(*)::int n from app_import.identity_map
    where run_id is distinct from ${status.latest}::uuid`;
  audit.fail("ledger", "stale_links", stale.n);

  // Reconstruct values which exist only in reverse lookup, never by guessing a missing parent.
  const [residue] = await audit.rows<{ bad: number }>(`
    with expected as (
      select 'public.guide_revisions' src, jsonb_build_object('id',id) k, 'app.guide_editions' dst,
        jsonb_build_object('updated_at',updated_at) fields from public.guide_revisions where status <> 'draft'
      union all select 'public.guide_edges', jsonb_build_object('id',e.id), 'app.graph_proposals',
        jsonb_build_object('updated_at',e.updated_at) from public.guide_edges e
        join app.graph_proposals p on p.id = e.id
      union all select 'api.community_editions', jsonb_build_object('id',id), 'app.guide_editions',
        jsonb_build_object('number',number,'source_updated_at',source_updated_at) from api.community_editions
      union all select 'api.reading_preferences', jsonb_build_object('user_id',user_id,'catalogue',catalogue),
        'app.reading_preferences', jsonb_build_object('epoch',epoch,'catalogue',catalogue)
        from api.reading_preferences where catalogue = 'live'
      union all select 'api.shelf_items',jsonb_build_object('id',id),
        case when recent then 'app.reading_history' else 'app.saved_places' end,
        jsonb_build_object('catalogue',catalogue) from api.shelf_items where catalogue = 'live'
    )
    select count(*)::int bad from expected e left join app_import.identity_map i
      on (e.src,e.k,e.dst)=(i.source_relation,i.source_key,i.target_relation)
    where (i.residue @> e.fields) is not true`);
  audit.fail("ledger", "lost_reverse_fields", residue.bad);
  return result;
}
