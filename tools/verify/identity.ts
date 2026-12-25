import type { Audit } from "./audit";

export async function verify(audit: Audit) {
  await audit.compare("accounts", ["id"], `
    select p.id, p.username, p.display_name, p.bio,
      case when p.is_suspended then 'suspended' else coalesce(s.status::text, 'active') end as status,
      coalesce(s.updated_at, p.created_at) as status_changed_at, p.created_at, p.updated_at
    from public.profiles p left join public.user_statuses s on s.user_id = p.id
    join auth.users u on u.id = p.id and u.deleted_at is null`);
  await audit.compare("account_private", ["account_id"], `
    select user_id as account_id, date_of_birth,
      coalesce((to_jsonb(d)->>'updated_at')::timestamptz,
        (select snapshot_at from app_import.runs where state = 'complete' order by finished_at desc limit 1)) as updated_at
    from public.account_details d`);
  await audit.compare("account_roles", ["account_id", "role"], `
    select user_id as account_id, role, granted_at from public.user_roles`);
  // A generated credit has no source UUID. Its account must be one-to-one and never be its ID.
  await audit.compare("credits", ["account_id"], `
    select id as account_id, true as detached_identity, null as byline, null as withheld_at, null as ended_at
    from public.profiles`, `
    select account_id, id <> account_id as detached_identity, byline, withheld_at, ended_at from app.credits`);
  await audit.compare("disclaimers", ["id"], "select * from public.disclaimers");
  await audit.compare("publication_confirmations", ["id"], "select null::uuid as id where false");

  await audit.compare("moderation_events", ["target_kind", "target_id", "action"], `
    select kind as target_kind, id as target_id, action, null as reason, null as actor_credit_id, null as occurred_at
    from (
      select 'family' kind, id, 'withdraw' action from public.guide_bases where status = 'archived'
      union all select 'variation', id, 'withdraw' from public.guides where status = 'archived'
      union all select 'path', id, 'withdraw' from public.objectives where status = 'archived'
      union all select 'edition', id, 'purge' from public.guide_revisions where is_purged
    ) old`, `select target_kind, target_id, action, reason, actor_credit_id, occurred_at from app.moderation_events`);

  // Catalogue reconciliation checks each pointer independently against the source. Here we check its history.
  await audit.compare("pointer_events", ["pointer", "family_id", "variation_id"], `
    select pointer, family_id, variation_id, null as from_id, to_id, 'import' as cause,
      null as case_id, null as actor_credit_id,
      (select snapshot_at from app_import.runs where state = 'complete' order by finished_at desc limit 1) as occurred_at
    from (
      select 'canonical' pointer, id as family_id, null::uuid as variation_id, canonical_variation_id as to_id
      from app.guide_families
      union all select 'community', family_id, id, community_edition_id from app.guide_variations
      union all select 'approved', family_id, id, approved_edition_id from app.guide_variations
    ) moves where to_id is not null`, `
    select pointer, family_id, variation_id, from_id, to_id, cause, case_id, actor_credit_id, occurred_at
    from app.pointer_events`);
  await audit.compare("link_aliases", ["namespace", "locator"], `
    select 'community' as namespace, c.id::text as locator, 'variation' as target_kind,
      coalesce(r.guide_id, c.id) as target_id
    from api.community_guides c left join public.guide_revisions r on r.id = c.draft_id`,
    "select namespace, locator, target_kind, target_id from app.link_aliases");
}
