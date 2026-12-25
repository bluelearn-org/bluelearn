-- The CDN of a hosted project asks Storage for the details of an image before it
-- serves the image. A policy that names only the download answers "not found",
-- and a local project has no CDN that would show it. The details belong to one
-- named object, so the inventory stays closed.
alter policy "Authors can read their own images" on storage.objects
using (
  bucket_id in ('drafts', 'media') and owner_id = (select auth.uid())::text
  and storage.allow_any_operation(array[
    'object.get_authenticated', 'object.get_authenticated_info', 'object.head_authenticated_info',
    'object.upload', 'object.delete_many'
  ])
  and (select app.has_open_session())
);

alter policy "Readers can open the images of published guides" on storage.objects
using (
  storage.allow_any_operation(array[
    'object.get_authenticated', 'object.get_authenticated_info', 'object.head_authenticated_info'
  ])
  and app.can_open_image(bucket_id, name)
);
