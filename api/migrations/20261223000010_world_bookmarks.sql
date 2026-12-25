-- A path has one resume point. The world can hold several places at once.
-- A selected guide follows its identity even if its planet changes.
alter table api.shelf_items alter column work_key set expression as (
  array[
    work->>'kind', work->>'slug',
    case when work->>'kind' = 'guide' then work->>'variant' end,
    work->>'local', work->>'edition'
  ] || case when work->>'kind' = 'map' and work->>'slug' = 'world' then
    array[
      work->>'route', work->>'node', work->>'variant',
      case when work->>'node' is null then work->>'planet' end,
      case when work->>'node' is null then work->>'island' end
    ]
  else array[]::text[] end
);
