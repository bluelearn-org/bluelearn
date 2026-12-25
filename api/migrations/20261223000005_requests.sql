-- A community edition isn't a guide base. Resolving a public request with a
-- guide base also writes prerequisite edges, which only the official map owns.
create table api.request_answers (
    request_id uuid not null references public.requests(id) on delete cascade,
    edition_id uuid not null unique references api.community_editions(id) on delete cascade,
    primary key (request_id, edition_id)
);

create table api.request_authors (
    request_id uuid primary key references public.requests(id) on delete cascade,
    author_id uuid references public.profiles(id) on delete set null,
    resolved_edition_id uuid,
    foreign key (request_id, resolved_edition_id)
        references api.request_answers(request_id, edition_id) on delete set null (resolved_edition_id)
);

-- Listing and publishing must agree on which source material is public.
create view api.request_board as
select r.id, r.title, r.summary, r.created_at,
       a.author_id, a.resolved_edition_id,
       gr.id as guide_revision_id, gr.title as guide_title,
       obj.id as objective_revision_id, obj.title as objective_title
  from public.requests r
  left join api.request_authors a on a.request_id = r.id
  left join public.guide_bases b on b.id = r.dependent_guide_base_id and b.status = 'published'
  left join public.guides g on g.id = b.canonical_guide_id and g.status = 'published'
  left join public.guide_revisions gr on gr.id = g.current_revision_id
       and gr.status = 'submitted' and not gr.is_purged
       and public.can_read_mature_revision(g.id, gr.id)
  left join public.objectives o on o.id = r.objective_id and o.status = 'published'
  left join public.objective_revisions obj on obj.id = o.current_revision_id and obj.status = 'published'
 where r.status = 'open'
   and (r.dependent_guide_base_id is null or gr.id is not null)
   and (r.objective_id is null or exists (
       select from public.objective_revision_nodes n
        where n.revision_id = obj.id and n.request_id = r.id and n.is_included
   ));
