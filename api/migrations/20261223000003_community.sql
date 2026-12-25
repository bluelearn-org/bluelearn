-- A private working copy can disappear without breaking links to its editions.
create table api.community_guides (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid unique references public.guide_revisions (id) on delete set null,
  author_id uuid references public.profiles (id) on delete set null
);
create index community_author on api.community_guides (author_id);

create table api.community_editions (
  id uuid primary key default gen_random_uuid(),
  guide_id uuid not null references api.community_guides (id),
  number integer not null check (number > 0),
  source_updated_at timestamptz not null,
  title text not null,
  summary text not null,
  subjects text[] not null,
  html text not null,
  images jsonb not null,
  published_at timestamptz not null default now(),
  verified_at timestamptz,
  verified_by uuid references public.profiles (id) on delete set null,
  check (verified_at is not null or verified_by is null),
  unique (guide_id, number),
  unique (guide_id, source_updated_at)
);
create index community_verifier on api.community_editions (verified_by) where verified_by is not null;

-- One live confirmation per draft. No manuscript or attachment is staged here.
create table api.community_previews (
  draft_id uuid primary key references public.guide_revisions (id) on delete cascade,
  confirmation uuid not null default gen_random_uuid(),
  source_updated_at timestamptz not null,
  author_id uuid not null references public.profiles (id) on delete cascade,
  username text not null,
  request_id uuid,
  request_title text,
  expires_at timestamptz not null default now() + interval '30 minutes'
);
