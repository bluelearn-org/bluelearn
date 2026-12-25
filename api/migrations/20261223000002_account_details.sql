alter table public.account_details
  add column updated_at timestamptz not null default now();

create trigger account_details_touch_updated_at
  before update on public.account_details
  for each row execute function public.touch_updated_at();
