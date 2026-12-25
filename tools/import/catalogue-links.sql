-- Run this after the requests exist. Only a local- id names a request of this
-- database. An id without that prefix belongs to another catalogue and stays in
-- the label, and so does the id of a request that the source no longer has.
update app.guide_drafts d
set answers_request_id = r.id
from api.draft_details s
join app.requests r on s.details #>> '{source,id}' = 'local-' || r.id::text
where s.revision_id = d.id and s.details #>> '{source,kind}' = 'request';
