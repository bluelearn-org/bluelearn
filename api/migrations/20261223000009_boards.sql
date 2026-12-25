create table api.boards (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  board jsonb not null check (jsonb_typeof(board) = 'object'),
  version integer not null default 1 check (version > 0),
  updated_at timestamptz not null default now()
);

create index boards_by_owner on api.boards (owner_id, updated_at desc, id);
