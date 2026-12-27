import type { Audit } from "./audit";

// Resolve source references from source rows. A slug that the import generated
// must not make an unavailable place point to a guide.
function expectedPlaces(history: boolean) {
  return `
    with entry as (
      select s.id, s.user_id as account_id, s.work, s.recorded_at,
        case
          when s.work ->> 'kind' = 'map' and s.work ->> 'slug' = 'world' then 'world'
          when s.work ->> 'kind' = 'map' then 'path'
          when s.work ->> 'edition' is not null then 'edition'
          when s.work ->> 'variant' is not null then 'variation'
          else 'family'
        end as target_kind
      from api.shelf_items s
      where s.catalogue = 'live' and s.recent = ${history}
        ${
          history
            ? `and exists (
                select from api.reading_preferences p
                where p.user_id = s.user_id and p.catalogue = 'live'
              )`
            : ""
        }
    ),
    -- An edition belongs to its draft's explanation. If the draft is gone, the
    -- community guide is the explanation and only the target knows its family.
    -- A different teacher on the draft gives no explanation, which cannot match.
    community as (
      select e.id,
        case when draft.id is null then g.id else explanation.id end as variation_id,
        case when draft.id is null then made.family_id else explanation.guide_base_id end as family_id
      from api.community_editions e
      join api.community_guides g on g.id = e.guide_id
      left join public.guide_revisions draft on draft.id = g.draft_id
      left join public.guides explanation on explanation.id = draft.guide_id
        and explanation.author_id is not distinct from g.author_id
      left join app.guide_variations made on made.id = g.id
    ),
    resolved as (
      select entry.*,
        coalesce(community.family_id, base.id) as family_id,
        coalesce(community.variation_id, guide.id) as variation_id,
        community.id as edition_id,
        objective.id as path_id
      from entry
      left join public.guide_bases base
        on entry.target_kind in ('family', 'variation')
        and base.slug = entry.work ->> 'slug'
      left join public.guides guide
        on entry.target_kind = 'variation'
        and guide.guide_base_id = base.id
        and guide.slug = entry.work ->> 'variant'
      left join community
        on entry.target_kind = 'edition'
        and community.id::text = entry.work ->> 'edition'
      left join public.objectives objective
        on entry.target_kind = 'path'
        and objective.slug = entry.work ->> 'slug'
    ),
    keyed as (
      select resolved.*,
        case
          when target_kind = 'family' and family_id is not null
            then array['family', family_id::text]
          when target_kind = 'variation' and variation_id is not null
            then array['variation', variation_id::text]
          when target_kind = 'edition' and edition_id is not null
            then array['edition', edition_id::text]
          when target_kind = 'path' and path_id is not null
            then array['path', path_id::text]
          when target_kind = 'world' then array[
            'world', work ->> 'route', work ->> 'node', work ->> 'variant',
            case when work ->> 'node' is null then work ->> 'planet' end,
            case when work ->> 'node' is null then work ->> 'island' end
          ]
          else array[
            'unresolved', work ->> 'kind', work ->> 'slug', work ->> 'variant',
            work ->> 'local', work ->> 'edition'
          ]
        end as place_key
      from resolved
    )
    -- A local and a public reference can name one place. The newest one stays.
    select distinct on (account_id, place_key)
      id, account_id, target_kind, family_id, variation_id, edition_id, path_id,
      jsonb_strip_nulls(jsonb_build_object(
        'path', work -> 'path',
        'node', work -> 'node',
        'focus', work -> 'focus',
        'view', work -> 'view',
        'route', work -> 'route',
        'planet', work -> 'planet',
        'island', work -> 'island'
      )) as place,
      work ->> 'title' as label,
      work ->> 'author' as byline_label,
      work as locator,
      place_key,
      recorded_at as ${history ? "visited_at" : "saved_at"},
      true as sequence_is_past_id
    from keyed
    order by account_id, place_key, recorded_at desc, id desc`;
}

// A sequence behind a copied ID makes a later save fail.
function actualPlaces(table: "saved_places" | "reading_history") {
  return `
    select place.*, place.id < (
      select case when is_called then last_value + 1 else last_value end
      from app.${table}_id_seq
    ) as sequence_is_past_id
    from app.${table} place`;
}

export async function verify(audit: Audit) {
  await audit.compare(
    "subject_follows",
    ["account_id", "subject_id"],
    `select user_id as account_id, subject_id from public.subject_follows`,
  );

  await audit.compare(
    "notification_types",
    ["type"],
    `select type, category, default_enabled from public.notification_types`,
  );

  await audit.compare(
    "notification_preferences",
    ["account_id", "type", "channel"],
    `select user_id as account_id, type, channel, enabled
     from public.notification_preferences`,
  );

  // Compare the account behind the credit. The separate flag keeps a lost or
  // detached credit different from a notice that never had an actor.
  await audit.compare(
    "notifications",
    ["id"],
    `select id, recipient_id, type, actor_id as actor_account_id,
       actor_id is not null as has_actor,
       data, group_key, group_count, occurred_at, read_at
     from public.notifications`,
    `select n.id, n.recipient_id, n.type, c.account_id as actor_account_id,
       n.actor_credit_id is not null as has_actor,
       n.data, n.group_key, n.group_count, n.occurred_at, n.read_at
     from app.notifications n
     left join app.credits c on c.id = n.actor_credit_id`,
  );

  await audit.compare(
    "vote_notice_states",
    ["author_id", "variation_id", "type"],
    `select author_id, guide_id as variation_id, type, total, notified_total,
       started_at, feedback
     from public.notification_vote_tallies`,
  );

  await audit.compare(
    "vote_notice_voters",
    ["author_id", "variation_id", "type", "voter_id"],
    `select author_id, guide_id as variation_id, type, voter_id
     from public.notification_voters`,
  );

  // An exact copy can still name a missing draft or another person's draft.
  await audit.compare(
    "boards",
    ["id"],
    `select id, owner_id, name, board, version, updated_at,
       true as drafts_belong_to_owner
     from api.boards`,
    `select b.*, not exists (
       select from jsonb_array_elements(b.board -> 'nodes') as item(node)
       where item.node -> 'accountDraftId' is not null and not exists (
         select from app.guide_drafts d
         where d.owner_id = b.owner_id
           and d.id::text = lower(item.node ->> 'accountDraftId')
       )
     ) as drafts_belong_to_owner
     from app.boards b`,
  );

  // The source has no sharing, so an import must leave every map private.
  await audit.compare("board_share_links", ["board_id"], "select null::uuid as board_id where false");
  await audit.compare("board_invites", ["id"], "select null::uuid as id where false");

  await audit.compare(
    "saved_places",
    ["id"],
    expectedPlaces(false),
    actualPlaces("saved_places"),
  );

  await audit.compare(
    "reading_history",
    ["id"],
    expectedPlaces(true),
    actualPlaces("reading_history"),
  );

  // Consent for the example catalogue is not consent for the real one. The
  // higher epoch refuses a late visit from an old tab.
  await audit.compare(
    "reading_preferences",
    ["account_id"],
    `select user_id as account_id, enabled, epoch + 1 as epoch, version
     from api.reading_preferences
     where catalogue = 'live'`,
  );
}
