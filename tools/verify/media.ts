import { openStorage, Refusal } from "../target";
import { type Audit, requireCheck } from "./audit";

// Each data URL is decoded from the source row. Nothing here reads the importer's manifest.
const images = `
  select found.kind || ':' || found.parent_id || ':' || found.placeholder as ref,
    found.kind, found.parent_id, found.placeholder, found.author_id, found.created_at,
    case found.kind when 'draft' then 'drafts' else 'protected' end as bucket,
    split_part(substr(found.url, 6), ';', 1) as mime_type,
    octet_length(decoded.bytes)::bigint as byte_size,
    encode(sha256(decoded.bytes), 'hex') as sha256
  from (
    select 'edition' as kind, e.id as parent_id, i.key as placeholder, i.value as url,
      g.author_id, e.published_at as created_at
    from api.community_editions e
    join api.community_guides g on g.id = e.guide_id
    cross join lateral jsonb_each_text(e.images) i
    union all
    select 'draft', r.id, i.key, i.value, r.author_id, r.created_at
    from api.draft_details d
    join public.guide_revisions r on r.id = d.revision_id
    cross join lateral jsonb_each_text(d.details -> 'images') i
  ) found
  cross join lateral (select decode(split_part(found.url, ';base64,', 2), 'base64') as bytes) decoded`;

interface Content {
  sha256: string;
  size: string;
  type: string | null;
  served: string;
}

function imageType(bytes: Buffer) {
  if (bytes.toString("hex", 0, 8) === "89504e470d0a1a0a") return "image/png";
  if (bytes.toString("hex", 0, 3) === "ffd8ff") return "image/jpeg";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

const mediaType = (value: string | null) => (value ?? "").split(";")[0].trim().toLowerCase();

function connect() {
  const { base, key: token } = openStorage();

  const get = (access: "authenticated" | "public", bucket: string, key: string) => {
    const segments = [bucket, ...key.split("/")];

    // URL parsing would resolve these to a different object.
    requireCheck(!segments.some(s => s === "." || s === ".."), "unsafe_object_key");

    const headers = new Headers();

    if (access === "authenticated") {
      headers.set("authorization", `Bearer ${token}`);
      headers.set("apikey", token);
    }

    return fetch([base, "object", access, ...segments.map(s => encodeURIComponent(s))].join("/"), {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
  };

  // Network errors can quote the address, so only a fixed code leaves this function.
  const guarded = async <T>(work: () => Promise<T>) => {
    try {
      return await work();
    } catch (error) {
      throw error instanceof Refusal ? error : new Refusal("storage_unreachable");
    }
  };

  return {
    async identify(audit: Audit) {
      const buckets = await audit.rows<{ id: string; public: boolean; created: number }>(`
        select id, public, (extract(epoch from created_at) * 1000)::float8 as created
        from storage.buckets order by id`);
      requireCheck(buckets.some(b => b.id === "media"), "missing_source_bucket");
      for (const bucket of buckets) {
        requireCheck(["media", "drafts", "protected"].includes(bucket.id), "unknown_bucket");
        const response = await fetch(`${base}/bucket/${bucket.id}`, {
          headers: { apikey: token, authorization: `Bearer ${token}` },
          redirect: "error", signal: AbortSignal.timeout(10_000),
        });
        requireCheck(response.ok, "storage_identity_unreadable");
        const served = await response.json();
        requireCheck(served.public === bucket.public && Math.abs(Date.parse(served.created_at) - bucket.created) <= 1,
          "storage_identity_mismatch");
      }
    },
    read: (bucket: string, key: string) => guarded(async (): Promise<Content | undefined> => {
      const response = await get("authenticated", bucket, key);

      if (response.status !== 200) {
        const problem = await response.json();

        requireCheck(problem?.statusCode === "404" && problem.error === "not_found", "storage_unreadable");

        return undefined;
      }

      const bytes = Buffer.from(await response.arrayBuffer());

      return {
        sha256: Bun.SHA256.hash(bytes, "hex"),
        size: String(bytes.length),
        type: imageType(bytes),
        served: mediaType(response.headers.get("content-type")),
      };
    }),
    isPublic: (bucket: string, key: string) => guarded(async () => {
      const response = await get("public", bucket, key);
      await response.body?.cancel();

      requireCheck([200, 400, 401, 403, 404].includes(response.status), "storage_unreadable");

      return response.status === 200;
    }),
  };
}

// Run before any copy. A legacy asset with no object has no entry.
export async function captureMedia(audit: Audit): Promise<Record<string, string>> {
  const storage = connect();
  await storage.identify(audit);
  // Seal the whole source inventory. An unregistered object must be classified before a copy.
  const unregistered = await audit.rows<{ id: string; bucket: string }>(`
    select o.id::text as id, o.bucket_id as bucket from storage.objects o where o.bucket_id <> 'media'
      or not exists (select from public.media_assets a where a.storage_key = o.name)
    order by o.id`);

  if (unregistered.length)
    console.error(JSON.stringify({ unregistered: unregistered.length, objects: unregistered.slice(0, 50) }));

  requireCheck(!unregistered.length, "unregistered_source_object");
  const hashes: Record<string, string> = {};
  const assets = await audit.rows<{ id: string; key: string; stored: boolean }>(`
    select a.id::text as id, a.storage_key as key, o.id is not null as stored
    from public.media_assets a
    left join storage.objects o on o.bucket_id = 'media' and o.name = a.storage_key
    order by a.id`);

  for (const asset of assets) {
    const content = await storage.read("media", asset.key);

    requireCheck(asset.stored === Boolean(content), "stale_storage");

    if (content) hashes[asset.id] = content.sha256;
  }

  return hashes;
}

async function verifyAccess(audit: Audit) {
  const [buckets] = await audit.rows<{ n: number }>(`
    select count(*)::int as n from storage.buckets b
    full join (values ('media', true, null::bigint), ('drafts', false, 537600), ('protected', false, 52428800))
      as wanted(id, is_public, size) on wanted.id = b.id
    where b.id is null or wanted.id is null or b.public is distinct from wanted.is_public
      or (not wanted.is_public and (b.file_size_limit is distinct from wanted.size
        or not coalesce(b.allowed_mime_types <@ array['image/jpeg', 'image/png', 'image/webp'], false)))`);
  audit.fail("media_assets", "bucket_access", buckets.n);

  // access.ts checks the objects each authenticated account can actually read.
  // An anonymous read must not expose the private buckets or a listing of the inventory.
  await audit.db`set local role anon`;
  const [listed] = await audit.db`select exists(select from storage.objects) as visible`;
  await audit.db`reset role`;
  if (listed.visible) audit.fail("media_assets", "anonymous_listing");

  const [open] = await audit.rows<{ n: number }>(`
    select count(*)::int as n from pg_catalog.pg_class c
    where c.oid = 'storage.objects'::regclass and not c.relrowsecurity`);
  audit.fail("media_assets", "object_security", open.n);

  // The first path segment and any recorded uploader must be the draft's owner.
  const [drafts] = await audit.rows<{ n: number }>(`
    select count(*)::int as n from app.draft_assets d
    join app.media_assets m on m.id = d.asset_id and m.bucket = 'drafts'
    join public.guide_revisions r on r.id = d.draft_id
    left join storage.objects o on o.bucket_id = m.bucket and o.name = m.object_key
    where split_part(m.object_key, '/', 1) is distinct from r.author_id::text
      or o.owner_id is distinct from r.author_id::text`);
  audit.fail("draft_assets", "object_owner", drafts.n);
}

async function verifyObjects(audit: Audit, storage: ReturnType<typeof connect>) {
  const fail = (code: string) => audit.fail("media_assets", code);
  const media = new Map<string, Content>();
  const objects = await audit.rows<{
    bucket: string; key: string; stored: boolean; stored_size: string | null; stored_type: string | null;
    recorded: boolean; mime_type: string | null; byte_size: string | null; sha256: string | null;
  }>(`
    select coalesce(o.bucket_id, m.bucket) as bucket, coalesce(o.name, m.object_key) as key,
      o.id is not null as stored, o.metadata ->> 'size' as stored_size, o.metadata ->> 'mimetype' as stored_type,
      m.id is not null as recorded, m.mime_type, m.byte_size::text as byte_size, encode(m.sha256, 'hex') as sha256
    from storage.objects o
    full join app.media_assets m on m.bucket = o.bucket_id and m.object_key = o.name`);

  for (const object of objects) {
    const content = await storage.read(object.bucket, object.key);

    if (object.stored !== Boolean(content)) fail("stale_storage");
    if (!content) {
      // A record without a digest never had a file. verifyLegacy compares it with the capture.
      if (!object.stored && object.sha256 !== null) fail("missing_object");
      continue;
    }

    if (object.bucket === "media") media.set(object.key, content);

    if (!object.recorded) fail("extra_object");
    else if (object.sha256 !== content.sha256 || object.byte_size !== content.size || object.mime_type !== content.type)
      fail("object_mismatch");

    if (object.stored && (object.stored_size !== content.size || mediaType(object.stored_type) !== content.served))
      fail("stale_storage");
    if (!content.type || content.type !== content.served) fail("object_type");

    const isPublic = await storage.isPublic(object.bucket, object.key);

    if (isPublic !== (object.bucket === "media")) fail("object_visibility");
  }

  return media;
}

async function verifyLegacy(audit: Audit, media: Map<string, Content>) {
  const fail = (code: string) => audit.fail("media_assets", code);
  const assets = await audit.rows<{ id: string; key: string }>(
    "select a.id::text as id, a.storage_key as key from public.media_assets a");
  const ids = new Map(assets.map(a => [a.key, a.id]));

  // A use is a recorded link or an object address in the Markdown. Purged text is never read.
  const uses = await audit.rows<{ asset: string | null; address: string | null; purged: boolean; mature: boolean }>(`
    with mature as (
      select w.guide_id as id from public.guide_disclaimers w
      join public.disclaimers d on d.id = w.disclaimer_id and d.slug = 'mature'
      union
      select w.guide_revision_id from public.guide_revision_disclaimers w
      join public.disclaimers d on d.id = w.disclaimer_id and d.slug = 'mature'
    ), revisions as (
      select r.id, case when not r.is_purged then r.body end as body, r.is_purged as purged,
        exists (select from mature m where m.id in (r.id, r.guide_id)) as mature
      from public.guide_revisions r
      union all
      select e.id, e.html, false, exists (select from mature m where m.id in (c.draft_id, r.guide_id))
      from api.community_editions e join api.community_guides c on c.id = e.guide_id
      left join public.guide_revisions r on r.id = c.draft_id
    )
    select l.asset_id::text as asset, null::text as address, r.purged, r.mature
    from revisions r join public.revision_assets l on l.revision_id = r.id
    union all
    select null, found.parts[1], r.purged, r.mature
    from revisions r cross join lateral regexp_matches(
      r.body, '/(?:object|render/image)/public/media/([^][:space:]()<>"''?#]+)', 'g') as found(parts)`);
  // An image is as public as before. Only a gate or a purge asks for more.
  const purged = new Set<string>();
  const kept = new Set<string>();
  const mature = new Set<string>();

  for (const use of uses) {
    const key = objectKey(use.address ?? "");
    // A bare address in a sentence can end with punctuation.
    const id = use.asset ?? ids.get(key) ?? ids.get(key.replace(/[.,;:!*_]+$/, ""));

    if (!id) {
      fail("dangling_reference");
      continue;
    }

    (use.purged ? purged : kept).add(id);
    if (use.mature) mature.add(id);
  }

  const known = new Set(ids.values());

  for (const id of audit.beforeMedia.keys()) if (!known.has(id)) fail("unmatched_evidence");

  const proven: { id: string; sha256: string; byte_size?: string; mime_type?: string | null }[] = [];

  for (const { id, key } of assets) {
    const before = audit.beforeMedia.get(id);
    const now = media.get(key);

    if (now && (mature.has(id) || (purged.has(id) && !kept.has(id)))) fail("restricted_public_object");

    // An upload already missing before the copy is reported by the object check.
    if (before === undefined && !now) continue;
    if (!before || !/^[0-9a-f]{64}$/.test(before)) {
      fail("unmatched_evidence");
      continue;
    }

    if (now?.sha256 === before) {
      proven.push({ id, sha256: before, byte_size: now.size, mime_type: now.type });
    } else {
      fail(now ? "changed_object" : "lost_object");
      proven.push({ id, sha256: before });
    }
  }

  // Only UUIDs, checked digests, sizes and three fixed types can enter this literal.
  return JSON.stringify(proven);
}

function objectKey(address: string) {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}

export async function verify(audit: Audit) {
  const storage = connect();
  audit.phase = "storage";
  await storage.identify(audit);
  await verifyAccess(audit);
  const proven = await verifyLegacy(audit, await verifyObjects(audit, storage));

  // Editions may share one stored copy. The target link only says which source images share it.
  // Images with different bytes, type, bucket or author stay in separate rows and fail.
  await audit.compare("media_assets", ["asset"], `
    with images as (${images})
    select 'legacy:' || a.id as asset, 'media' as bucket, a.storage_key as object_key,
      c.id as uploader_credit_id, p.mime_type, p.byte_size, p.sha256, a.created_at
    from public.media_assets a
    left join app.credits c on c.account_id = a.uploaded_by
    left join jsonb_to_recordset('${proven}'::jsonb)
      as p(id uuid, sha256 text, byte_size bigint, mime_type text) on p.id = a.id
    union all
    select string_agg(i.ref, ' ' order by i.ref collate "C"), i.bucket, null,
      c.id, i.mime_type, i.byte_size, i.sha256, min(i.created_at)
    from images i
    left join app.credits c on c.account_id = i.author_id
    left join app.edition_assets e
      on i.kind = 'edition' and e.edition_id = i.parent_id and e.placeholder = i.placeholder
    left join app.draft_assets d
      on i.kind = 'draft' and d.draft_id = i.parent_id and d.placeholder = i.placeholder
    group by coalesce(e.asset_id::text, d.asset_id::text, i.ref),
      i.bucket, c.id, i.mime_type, i.byte_size, i.sha256`, `
    select case when a.id is not null then 'legacy:' || a.id
        else coalesce(links.refs, 'unreferenced:' || m.id) end as asset,
      m.bucket, case when a.id is not null then m.object_key end as object_key,
      m.uploader_credit_id, m.mime_type, m.byte_size, encode(m.sha256, 'hex') as sha256, m.created_at
    from app.media_assets m
    left join public.media_assets a on a.id = m.id
    left join lateral (
      select string_agg(l.ref, ' ' order by l.ref collate "C") as refs
      from (
        select 'edition:' || e.edition_id || ':' || e.placeholder as ref
        from app.edition_assets e where e.asset_id = m.id
        union all
        select 'draft:' || d.draft_id || ':' || d.placeholder
        from app.draft_assets d where d.asset_id = m.id
      ) l
    ) links on true`);

  for (const [kind, status] of [["edition", "submitted"], ["draft", "draft"]]) {
    await audit.compare(`${kind}_assets`, [`${kind}_id`, "asset"], `
      with images as (${images})
      select l.revision_id as ${kind}_id, 'legacy:' || l.asset_id as asset,
        null::text as placeholder, null::text as sha256
      from public.revision_assets l
      join public.guide_revisions r on r.id = l.revision_id
      where r.status = '${status}' and (r.status <> 'draft' or r.author_id is not null)
      union all
      select i.parent_id, 'inline:' || i.placeholder, i.placeholder, i.sha256
      from images i where i.kind = '${kind}'`, `
      select l.${kind}_id,
        case when a.id is not null then 'legacy:' || a.id
          else coalesce('inline:' || l.placeholder, 'unnamed:' || l.asset_id) end as asset,
        l.placeholder, case when a.id is null then encode(m.sha256, 'hex') end as sha256
      from app.${kind}_assets l
      join app.media_assets m on m.id = l.asset_id
      left join public.media_assets a on a.id = l.asset_id`);
  }
}
