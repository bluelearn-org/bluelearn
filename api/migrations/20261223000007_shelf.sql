-- A public catalogue slug is not an identifier in the account database.
-- Keep only the reference and its display credit, never the guide body.
create table api.shelf_items (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  catalogue text not null check (catalogue in ('live', 'seeded')),
  recent boolean not null,
  work jsonb not null,
  recorded_at timestamptz not null default clock_timestamp(),
  work_key text[] generated always as (array[
    work->>'kind', work->>'slug',
    case when work->>'kind' = 'guide' then work->>'variant' end,
    work->>'local', work->>'edition'
  ]) stored,
  unique (user_id, catalogue, recent, work_key)
);

create index shelf_order on api.shelf_items (user_id, catalogue, recent, recorded_at desc, id desc);

-- Only an explicit opt-in creates this row. The epoch rejects outstanding
-- visits after a pause or removal. The version protects a clear on a stale tab.
create table api.reading_preferences (
  user_id uuid not null references auth.users (id) on delete cascade,
  catalogue text not null check (catalogue in ('live', 'seeded')),
  enabled boolean not null,
  epoch bigint not null,
  version bigint not null default 0,
  primary key (user_id, catalogue)
);
