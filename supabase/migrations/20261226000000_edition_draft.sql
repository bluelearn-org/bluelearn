-- Only the author can continue the latest Community edition. Never include a
-- private draft ID in the public article or guess the draft from its title.
create function app_api.edition_draft(p_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select d.id
  from app.open_editions e
  join app.guide_editions published on published.id = e.id
  join app.guide_drafts d on d.id = published.source_draft_id and d.variation_id = e.variation_id
  join app.credits c on c.id = e.credit_id and c.account_id = d.owner_id
  where e.id = p_id and e.is_latest and d.owner_id = (select app.active_reader())
    -- Match the publication restrictions, including the approved edition.
    and not exists (select from app.draft_disclaimers w where w.draft_id = d.id)
    and not exists (select from app.variation_disclaimers w where w.variation_id = e.variation_id)
    and not exists (
      select from app.edition_disclaimers w
      where w.edition_id in (d.base_edition_id, e.id, e.approved_edition_id)
    );
$$;

revoke all on function app_api.edition_draft(uuid) from public, anon, authenticated, service_role;
grant execute on function app_api.edition_draft(uuid) to authenticated;
