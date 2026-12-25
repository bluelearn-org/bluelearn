-- Gives each account that Next created a profile on the first site. The old name
-- of a person who renamed on Next can belong to someone new by now. The new
-- person then gets a longer name, because old profiles do not change. No name
-- on Next is long enough to be the longer one.
with added as (
  insert into public.profiles (id, username, display_name, bio, created_at, updated_at)
  select a.id,
    case when taken.id is null then a.username else a.username || '-' || replace(a.id::text, '-', '') end,
    a.display_name, a.bio, a.created_at, a.updated_at
  from app.accounts a
  left join public.profiles taken on lower(taken.username) = lower(a.username)
  where not exists (select from public.profiles p where p.id = a.id)
  returning id, username
), statuses as (
  insert into public.user_statuses (user_id, status)
  select a.id, a.status::text::public.user_status
  from added join app.accounts a on a.id = added.id
)
select count(*)::int as people_added,
  count(*) filter (where added.username <> a.username)::int as people_renamed
from added join app.accounts a on a.id = added.id;
