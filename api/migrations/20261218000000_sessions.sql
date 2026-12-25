-- Sessions issued by the new API. Only the SHA-256 of the token is stored;
-- the raw token lives in the browser cookie alone.
create schema if not exists api;

create table api.sessions (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index sessions_user_id_idx on api.sessions (user_id);
