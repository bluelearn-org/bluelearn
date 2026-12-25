create table api.draft_details (
  revision_id uuid primary key references public.guide_revisions (id) on delete cascade,
  details jsonb not null check (jsonb_typeof(details) = 'object')
);
