import type { SQL } from "bun";
import type { Audit } from "./audit";

type Walk = {
  accounts: number;
  actual: Record<string, unknown>[] | null;
  foreign_board: boolean;
  foreign_draft: boolean;
};

// Reads as each actor inside the database, because a hosted one is far away and
// has hundreds of accounts. The operation lists only files that the actor owns.
export async function createWalk(db: SQL) {
  await db.unsafe(`
    create function pg_temp.walk(actors jsonb) returns setof jsonb language plpgsql as $$
    declare
      actor jsonb;
      seen jsonb;
    begin
      perform set_config('storage.operation', 'storage.object.delete_many', true);
      for actor in select value from jsonb_array_elements(actors) loop
        perform set_config('request.jwt.claim.sub', actor->>'id', true);
        perform set_config('role', 'authenticated', true);
        select jsonb_build_object(
          'accounts', count(*), 'actual', jsonb_agg(to_jsonb(r)),
          'foreign_board', exists(select from app_api.my_board((actor->>'board')::uuid)),
          'foreign_draft', exists(select from app_api.my_draft((actor->>'draft')::uuid))
        ) into seen from (
          select a.id, a.date_of_birth::text as dob, h.enabled, h.epoch::text, h.version::text,
            array(select id::text from app_api.my_drafts() order by id) as drafts,
            array(select id::text from storage.objects order by id) as attachments,
            array(select id::text from app_api.my_boards() order by id) as boards,
            array(select value->>'id' from jsonb_array_elements(app_api.shared_boards()) order by 1) as shared,
            array(select value->>'id' from jsonb_array_elements(h.saved) order by (value->>'id')::bigint) as places,
            array(select value->>'id' from jsonb_array_elements(h.history) order by (value->>'id')::bigint) as visits
          from app_api.my_account() a cross join app_api.my_shelf(false) h
        ) r;
        perform set_config('role', 'none', true);
        return next seen;
      end loop;
    end $$`);
}

// Check the sets returned to each actor. Owner SQL alone cannot detect a leaking RPC.
export async function access(audit: Audit) {
  audit.phase = "private_access";
  const db = audit.db;
  const users = await db`
    select a.id, p.date_of_birth::text as dob, coalesce(r.enabled,false) as enabled,
      coalesce(r.epoch,0)::text as epoch, coalesce(r.version,0)::text as version,
      array(select id::text from app.guide_drafts where owner_id=a.id order by id) as drafts,
      array(select o.id::text from storage.objects o where o.bucket_id in ('drafts','media')
        and o.owner_id=a.id::text order by o.id) as attachments,
      array(select id::text from app.boards where owner_id=a.id order by id) as boards,
      array(select b.id::text from app.boards b join app.accounts o on o.id=b.owner_id
        where b.owner_id<>a.id and o.status<>'suspended' and exists (
          select from app.board_invites i left join auth.users u on u.id=a.id and u.email_confirmed_at is not null
          where i.board_id=b.id and i.revoked_at is null
            and (i.invitee_account_id=a.id or i.invitee_email=lower(u.email))
        ) order by 1) as shared,
      array(select id::text from app.saved_places s where s.account_id=a.id order by s.id) as places,
      array(select id::text from app.reading_history h where h.account_id=a.id order by h.id) as visits
    from app.accounts a left join app.account_private p on p.account_id=a.id
    left join app.reading_preferences r on r.account_id=a.id order by a.id`;
  const [rights] = await db`
    select has_schema_privilege('authenticated','app_api','usage') as open,
      exists(select from pg_proc p where pronamespace='app_api'::regnamespace
        and proname not in ('profile', 'username_taken', 'community',
          'community_edition', 'community_file', 'guide_image', 'reader_guides', 'reader_guide',
          'guide', 'guide_variant', 'guide_variants', 'guide_walkthrough', 'find_edition', 'path',
          'path_contributors', 'path_revisions', 'profile_page', 'catalogue_file', 'map_edges',
          'public_image', 'shared_board')
        and has_function_privilege('anon', p.oid, 'execute')) as exposed`;
  const [surface] = await db`
    with allowed(name) as (values ('profile'), ('username_taken'),
      ('choose_username'), ('prepare_deletion'), ('delete_account'), ('my_account'), ('my_draft'), ('my_drafts'),
      ('my_board'), ('my_boards'), ('member_status'), ('my_shelf'), ('save_birth_date'),
      ('save_board'), ('delete_board'), ('save_draft'), ('save_place'), ('remove_place'),
      ('record_visit'), ('set_history_consent'), ('clear_history'), ('my_follows'),
      ('follow_subject'), ('unfollow_subject'), ('my_profile'), ('save_profile'), ('my_activity'),
      ('request_board'), ('create_request'), ('choose_answer'),
      ('my_unread_count'), ('my_notices'), ('read_notice'), ('read_notices'),
      ('my_notice_preferences'), ('set_notice_preference'),
      ('reader_guides'), ('reader_guide'), ('reader_status'), ('vote'),
      ('delete_drafts'), ('preview_draft'), ('publish_draft'), ('community'), ('community_edition'),
      ('community_file'), ('guide_image'), ('verify_edition'), ('edition_draft'),
      ('submit_draft'), ('my_submissions'), ('review_queue'), ('review_detail'),
      ('claim_review'), ('decide_review'),
      ('guide'), ('guide_variant'), ('guide_variants'), ('guide_walkthrough'), ('find_edition'), ('path'),
      ('path_contributors'), ('path_revisions'), ('profile_page'), ('catalogue_file'), ('map_edges'),
      ('public_image'), ('board_sharing'), ('change_board_link'), ('invite_board'),
      ('remove_board_invite'), ('search_people'), ('shared_boards'), ('shared_board')),
    invoked as (
      select p.proname as name from pg_proc p where pronamespace = 'app_api'::regnamespace
        and has_function_privilege('authenticated', p.oid, 'execute')
    )
    select exists ((table allowed except all table invoked) union all (table invoked except all table allowed)) as drift`;

  if (surface.drift) audit.fail("access", "unexpected_rpc");
  if (rights.exposed) audit.fail("access", "anonymous_private_rpc");
  if (!rights.open || users.length < 2) {
    audit.fail("access", "insufficient_actor_proof");
    return 0;
  }
  const withDrafts = users.filter((u: { drafts: string[] }) => u.drafts.length > 0);
  const withBoards = users.filter((u: { boards: string[] }) => u.boards.length > 0);
  const actors = users.map((actor: { id: string }) => ({
    id: actor.id,
    board: withBoards.find((u: { id: string }) => u.id !== actor.id)?.boards[0] ?? null,
    draft: withDrafts.find((u: { id: string }) => u.id !== actor.id)?.drafts[0] ?? null,
  }));
  const walk = await db`select seen from pg_temp.walk(${JSON.stringify(actors)}::text::jsonb) seen`;

  if (walk.length !== users.length) audit.fail("access", "actor_count");

  walk.forEach(({ seen }: { seen: Walk }, index: number) => {
    const actor = users[index];

    if (seen.accounts !== 1) audit.fail("access", "account_count");
    if (seen.foreign_draft) audit.fail("access", "foreign_draft");
    if (seen.foreign_board) audit.fail("access", "foreign_board");

    for (const field of ["id", "dob", "enabled", "epoch", "version", "drafts", "boards", "shared", "places", "visits", "attachments"]) {
      if (JSON.stringify(actor[field]) !== JSON.stringify(seen.actual?.[0]?.[field])) audit.fail("access", field);
    }
  });

  return users.length;
}
