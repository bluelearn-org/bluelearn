import { randomUUID } from "node:crypto";
import { open, readFile, realpath, rename, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { openDatabase, openStorage, Refusal } from "../target";

const usage = `Usage: bun tools/import/media.ts <plan|copy|verify> --manifest <absolute path>
  [--max-storage-bytes <n>]

plan    Read every byte and report. Write nothing.
copy    Copy missing inline images, read every byte, write the manifest.
verify  Compare every byte with an existing manifest. Write nothing.

Environment: PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE, STORAGE_URL, STORAGE_KEY.`;

const format = "bluelearn.media/1";
const buckets = ["media", "drafts", "protected"];
const extensions: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
// The Next editor and API refuse a longer data URL.
const maxInlineLength = 700 * 1024;

type State =
  "planned" | "verified" | "missing" | "unreadable" | "changed" | "invalid";

type Stored = {
  id: string;
  bucket: string;
  name: string;
  version: string | null;
  size: number | null;
  mime: string | null;
  etag: string | null;
};

type Evidence = {
  bucket: string;
  object_key: string;
  object_id: string | null;
  version: string | null;
  state: State;
  size: number | null;
  sha256: string | null;
  mime_type: string | null;
};

type Expected = { size: number; sha256: string };

type Use = {
  asset: string | null;
  revision: string;
  linked: boolean;
  purged: boolean;
  public: boolean;
  mature: boolean;
};

type Parent = {
  relation: "api.draft_details" | "api.community_editions";
  id: string;
  scope: string | null;
  copyable: boolean;
  images: unknown;
};

type Planned = Expected & {
  relation: Parent["relation"];
  id: string;
  placeholder: string;
  bucket: string;
  object_key: string;
  mime_type: string;
};

type Problem = { policy: string; relation: string; key: object };

type Manifest = {
  format: string;
  snapshot: string;
  assets: (Evidence & {
    id: string;
    uses: Pick<Use, "revision" | "linked">[];
  })[];
  inline: (Evidence & Pick<Planned, "relation" | "id" | "placeholder">)[];
  orphans: Evidence[];
  exceptions: Problem[];
  totals: object;
};

function sniff(head: Uint8Array) {
  const text = Buffer.from(head.buffer, head.byteOffset, head.byteLength)
    .subarray(0, 12)
    .toString("latin1");

  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (text.startsWith("RIFF") && text.startsWith("WEBP", 8))
    return "image/webp";

  return null;
}

function decode(value: unknown) {
  if (typeof value !== "string" || value.length > maxInlineLength) return null;

  const prefix = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(value);

  if (!prefix) return null;

  const payload = value.slice(prefix[0].length);
  const bytes = Buffer.from(payload, "base64");

  // The old row is rebuilt from these bytes, so the encoding must be canonical.
  if (bytes.toString("base64") !== payload || sniff(bytes) !== prefix[1])
    return null;

  return { bytes, mime: prefix[1]! };
}

const address = (bucket: string, name: string) => `${bucket}/${name}`;

// The bucket ID and each path segment are data. The separators are not.
const encoded = (path: string) =>
  path.split("/").map(encodeURIComponent).join("/");

function isCopy(object: Stored) {
  const segments = object.name.split("/");

  return (
    buckets.includes(object.bucket) &&
    segments[object.bucket === "drafts" ? 1 : 0] === "import"
  );
}

/** Give each image its own object, except the same image in two editions of one guide. */
function plan(parent: Parent) {
  const planned: (Planned & { bytes: Buffer<ArrayBuffer> })[] = [];
  const invalid: string[] = [];
  const seen = new Map<string, number>();
  const draft = parent.relation === "api.draft_details";
  const bucket = draft ? "drafts" : "protected";
  const folder = draft
    ? `${parent.scope}/import/${parent.id}`
    : `import/${parent.scope}`;

  for (const [placeholder, value] of Object.entries(
    parent.images as object,
  ).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const image = /^image-\d{1,10}-\d{1,10}$/.test(placeholder)
      ? decode(value)
      : null;

    if (!image) {
      invalid.push(placeholder);
      continue;
    }

    const sha256 = Bun.SHA256.hash(image.bytes, "hex");
    // Two placeholders in one text need two assets, so repeats get a number.
    const repeat = seen.get(sha256) ?? 0;
    seen.set(sha256, repeat + 1);

    planned.push({
      relation: parent.relation,
      id: parent.id,
      placeholder,
      bucket,
      object_key: `${folder}/${sha256}-${repeat}.${extensions[image.mime]}`,
      mime_type: image.mime,
      size: image.bytes.length,
      sha256,
      bytes: image.bytes,
    });
  }

  return { planned, invalid };
}

async function* inlineParents(db: Bun.SQL): AsyncGenerator<Parent> {
  const [{ present }] = await db`
    select to_regnamespace('api') is not null as present`;

  // A source without the Next line has no inline images.
  if (!present) return;

  const parents: Omit<Parent, "images">[] = await db`
    select 'api.draft_details' as relation, d.revision_id::text as id, r.author_id::text as scope,
      r.status = 'draft' and not r.is_purged and r.author_id is not null as copyable
    from api.draft_details d join public.guide_revisions r on r.id = d.revision_id
    where d.details ? 'images'
    union all
    select 'api.community_editions', e.id::text, e.guide_id::text, true
    from api.community_editions e
    order by 1, 2`;

  // One row holds up to 11 MB of images, so never load all of them together.
  for (const parent of parents) {
    if (!parent.copyable) {
      yield { ...parent, images: null };
      continue;
    }

    const [row] =
      parent.relation === "api.draft_details"
        ? await db`select details->'images' as images from api.draft_details where revision_id = ${parent.id}::uuid`
        : await db`select images from api.community_editions where id = ${parent.id}::uuid`;

    yield { ...parent, images: row.images };
  }
}

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readStored(db: Bun.SQL): Promise<Stored[]> {
  return db`
    select id::text as id, bucket_id as bucket, name, version, (metadata->>'size')::float8 as size,
      metadata->>'mimetype' as mime, metadata->>'eTag' as etag
    from storage.objects order by bucket_id, name`;
}

// The same rules decide the import in media.sql, there from the target rows.
async function readUses(db: Bun.SQL): Promise<Use[]> {
  const [{ present }] = await db`select to_regnamespace('api') is not null as present`;
  const html: Use[] = present ? await db`
    select distinct a.id::text as asset, e.id::text as revision, false as linked, false as purged,
      coalesce(g.status <> 'archived' and b.status <> 'archived', true) as public,
      exists (select from public.guide_disclaimers w join public.disclaimers d on d.id = w.disclaimer_id
          where w.guide_id = r.guide_id and d.slug = 'mature')
        or exists (select from public.guide_revision_disclaimers w join public.disclaimers d on d.id = w.disclaimer_id
          where w.guide_revision_id = r.id and d.slug = 'mature') as mature
    from api.community_editions e join api.community_guides c on c.id = e.guide_id
    left join public.guide_revisions r on r.id = c.draft_id
    left join public.guides g on g.id = r.guide_id
    left join public.guide_bases b on b.id = g.guide_base_id
    cross join lateral regexp_matches(e.html, '/(?:object|render/image)/public/media/([A-Za-z0-9/_.-]+)', 'g') as m(found)
    left join public.media_assets a on a.storage_key in (m.found[1], rtrim(m.found[1], '.'))
    order by 1 nulls last, 2` : [];
  const legacy: Use[] = await db`
    with mentions as (
      select distinct r.id as revision_id, m.found[1] as object_key
      from public.guide_revisions r cross join lateral regexp_matches(
        r.body, '/(?:object|render/image)/public/media/([A-Za-z0-9/_.-]+)', 'g'
      ) as m(found)
      where not r.is_purged
    ), uses as (
      select asset_id, revision_id, true as linked from public.revision_assets
      union all
      select distinct a.id, m.revision_id, false
      from mentions m left join public.media_assets a
        on a.storage_key in (m.object_key, rtrim(m.object_key, '.'))
      where not exists (
        select from public.revision_assets l where l.asset_id = a.id and l.revision_id = m.revision_id
      )
    )
    select u.asset_id::text as asset, u.revision_id::text as revision, u.linked, r.is_purged as purged,
      r.status = 'submitted' and r.approved_at is not null and not r.is_purged
        and g.status <> 'archived' and b.status <> 'archived' as public,
      exists (select from public.guide_disclaimers w join public.disclaimers d on d.id = w.disclaimer_id
          where w.guide_id = g.id and d.slug = 'mature')
        or exists (select from public.guide_revision_disclaimers w join public.disclaimers d on d.id = w.disclaimer_id
          where w.guide_revision_id = r.id and d.slug = 'mature') as mature
    from uses u
    join public.guide_revisions r on r.id = u.revision_id
    join public.guides g on g.id = r.guide_id
    join public.guide_bases b on b.id = g.guide_base_id
    order by 1 nulls last, 2, 3`;

  return legacy.concat(html);
}

function storageClient(base: string, key: string) {
  const headers = { authorization: `Bearer ${key}`, apikey: key };
  let downloaded = 0;

  // Storage reports a missing object as HTTP 400 with the real status in the body.
  async function failure(response: Response) {
    const body = await response.json().catch(() => null);
    return Number(body?.statusCode) || response.status;
  }

  async function read(path: string, signed: boolean) {
    const response = await fetch(`${base}/object/${path}`, {
      headers: signed
        ? { ...headers, "accept-encoding": "identity" }
        : { "accept-encoding": "identity" },
      redirect: "error",
    });

    if (!response.ok) return { status: await failure(response) };

    const sha256 = new Bun.CryptoHasher("sha256");
    const md5 = new Bun.CryptoHasher("md5");
    const head = new Uint8Array(12);
    let size = 0;

    if (response.body)
      for await (const chunk of response.body) {
        if (size < head.length)
          head.set(chunk.subarray(0, head.length - size), size);
        sha256.update(chunk);
        md5.update(chunk);
        size += chunk.length;
      }

    downloaded += size;

    return {
      status: 200,
      size,
      sha256: sha256.digest("hex"),
      md5: md5.digest("hex"),
      mime: sniff(head),
    };
  }

  return {
    downloaded: () => downloaded,
    async bucket(id: string) {
      const response = await fetch(`${base}/bucket/${id}`, {
        headers,
        redirect: "error",
      });

      if (!response.ok)
        throw new Refusal(
          `Storage refused the ${id} bucket with status ${await failure(response)}.`,
        );

      return (await response.json()) as { public: boolean; created_at: string };
    },
    readPrivate: (bucket: string, name: string) =>
      read(`authenticated/${encoded(address(bucket, name))}`, true),
    readPublic: (bucket: string, name: string) =>
      read(`public/${encoded(address(bucket, name))}`, false),
    async upload(image: Planned & { bytes: Buffer<ArrayBuffer> }) {
      const response = await fetch(
        `${base}/object/${encoded(address(image.bucket, image.object_key))}`,
        {
          method: "POST",
          headers: {
            ...headers,
            "content-type": image.mime_type,
            "x-upsert": "false",
          },
          body: image.bytes,
          redirect: "error",
        },
      );

      if (!response.ok)
        throw new Refusal(
          `Storage refused a copy with status ${await failure(response)}. Run copy again to resume.`,
        );

      await response.body?.cancel();
    },
  };
}

type Storage = ReturnType<typeof storageClient>;

async function measure(
  storage: Storage,
  bucket: string,
  name: string,
  stored: Stored | undefined,
  expected: Expected | undefined,
): Promise<Evidence> {
  const evidence: Evidence = {
    bucket,
    object_key: name,
    object_id: stored?.id ?? null,
    version: stored?.version ?? null,
    state: "missing",
    size: expected?.size ?? null,
    sha256: expected?.sha256 ?? null,
    mime_type: null,
  };
  if (!stored) return evidence;

  const found = await storage.readPrivate(bucket, name);

  if (found.status !== 200) {
    if (found.status === 401 || found.status === 403)
      throw new Refusal("Storage refused the service key.");
    if (found.status !== 400 && found.status !== 404)
      evidence.state = "unreadable";

    return evidence;
  }

  // Storage records the MD5 of a single upload. Other tags have another shape.
  const etag = /^"?([0-9a-f]{32})"?$/.exec(stored.etag ?? "")?.[1];
  const changed =
    found.size !== stored.size ||
    (etag !== undefined && etag !== found.md5) ||
    (expected !== undefined && expected.sha256 !== found.sha256);

  evidence.mime_type = found.mime ?? null;
  // Keep the first measurement, or the next run would accept the new bytes.
  evidence.size = expected?.size ?? found.size!;
  evidence.sha256 = expected?.sha256 ?? found.sha256!;
  evidence.state = changed
    ? "changed"
    : found.mime && found.mime === stored.mime
      ? "verified"
      : "invalid";

  return evidence;
}

async function readManifest(path: string): Promise<Manifest | null> {
  let text: string;

  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }

  let manifest: Manifest;

  try {
    manifest = JSON.parse(text);
  } catch {
    throw new Refusal("The manifest is not valid JSON.");
  }

  if (manifest?.format !== format)
    throw new Refusal("The manifest has another format.");

  return manifest;
}

async function writeManifest(path: string, manifest: Manifest) {
  const partial = `${path}.${randomUUID()}.partial`;

  try {
    const file = await open(partial, "wx", 0o600);

    try {
      await file.writeFile(`${JSON.stringify(manifest, null, 2)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }

    await rename(partial, path);
  } catch (error) {
    await unlink(partial).catch(() => {});
    throw error;
  }

  const folder = await open(dirname(path), "r");

  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}

/** The manifest names private objects, so it must stay out of the checkout. */
async function manifestPath(value: string | undefined) {
  if (!value || !isAbsolute(value))
    throw new Refusal("Give --manifest an absolute path.");

  const folder = await realpath(dirname(value)).catch(() => {
    throw new Refusal("The manifest folder does not exist.");
  });
  const checkout = await realpath(join(import.meta.dirname, "../.."));

  if (relative(checkout, folder).split("/")[0] !== "..")
    throw new Refusal("Keep the manifest outside the checkout.");

  return join(folder, basename(value));
}

const bytesOf = (objects: Iterable<{ size: number | null }>) => {
  let total = 0;
  for (const object of objects) total += object.size ?? 0;
  return total;
};

const policies: Partial<Record<State, string>> = {
  missing: "media_object_missing",
  unreadable: "media_object_unreadable",
  changed: "media_bytes_changed",
  invalid: "media_type_invalid",
};

async function checkBuckets(db: Bun.SQL, storage: Storage) {
  for (const id of buckets) {
    const [row] = await db`
      select public, created_at from storage.buckets where id = ${id}`;

    if (!row || row.public !== (id === "media"))
      throw new Refusal(
        `The ${id} bucket is missing or has the wrong access.`,
      );

    // Both sides must be one installation, or the evidence describes other bytes.
    const served = await storage.bucket(id);
    const drift =
      Date.parse(served.created_at) - new Date(row.created_at).getTime();

    // The two drivers can round the microseconds to different milliseconds.
    if (served.public !== row.public || !(Math.abs(drift) <= 1))
      throw new Refusal(
        "The database and Storage are different installations.",
      );
  }
}

async function readSnapshot(db: Bun.SQL, storage: Storage, prior: Manifest | null, limit: number, mode: string) {
  let uploadedBytes = 0;
  let uploadedCount = 0;

  return db.begin(async (tx) => {
    await tx`set transaction isolation level repeatable read, read only`;

    const assets: { id: string; storage_key: string }[] = await tx`
      select id::text as id, storage_key from public.media_assets order by id`;
    const uses = await readUses(tx);
    const before = new Map(
      (await readStored(tx)).map((o) => [address(o.bucket, o.name), o]),
    );
    const inline: Planned[] = [];
    const skipped: Problem[] = [];

    for await (const parent of inlineParents(tx)) {
      const key =
        parent.relation === "api.draft_details"
          ? { revision_id: parent.id }
          : { id: parent.id };
      const skip = (policy: string) =>
        skipped.push({ policy, relation: parent.relation, key });

      if (!parent.copyable) {
        skip("media_parent_missing");
        continue;
      }

      if (!isObject(parent.images)) {
        skip("media_inline_invalid");
        continue;
      }

      const { planned, invalid } = plan(parent);

      if (invalid.length) skip("media_inline_invalid");

      for (const { bytes: _, ...image } of planned) inline.push(image);
    }

    const snapshot = Bun.SHA256.hash(
      JSON.stringify([assets, uses, skipped, inline]),
      "hex",
    );

    if (prior && prior.snapshot !== snapshot)
      throw new Refusal(
        "The source changed after this manifest. Use a new manifest path.",
      );

    const pending = new Map(
      inline
        .map((image) => [address(image.bucket, image.object_key), image] as const)
        .filter(([target]) => !before.has(target)),
    );
    const beforeBytes = bytesOf(before.values());
    const peak = beforeBytes + bytesOf(pending.values());
    const pendingCount = pending.size;

    if (peak > limit)
      throw new Refusal(
        `Storage would hold ${peak} bytes. The limit is ${limit}.`,
      );

    if (mode === "copy" && pending.size) {
      const parents = new Set(
        Array.from(pending.values(), (i) => `${i.relation} ${i.id}`),
      );

      for await (const parent of inlineParents(tx)) {
        if (!parents.has(`${parent.relation} ${parent.id}`)) continue;

        for (const image of plan(parent).planned) {
          // Another edition of the same guide can already have copied it.
          if (!pending.delete(address(image.bucket, image.object_key)))
            continue;

          await storage.upload(image);
          uploadedBytes += image.size;
          uploadedCount += 1;
        }
      }
    }

    return { assets, uses, inline, snapshot, skipped, objectsBefore: before.size, beforeBytes, peak, pendingCount, uploadedCount, uploadedBytes };
  });
}

type Inventory = {
  source: Awaited<ReturnType<typeof readSnapshot>>;
  storage: Storage;
  stored: Map<string, Stored>;
  named: Set<string>;
  exceptions: Problem[];
};

async function inspectLegacy({ source, storage, stored, named, exceptions }: Inventory, prior: Manifest | null) {
  const baseline = new Map<string, Expected>();

  for (const known of [...(prior?.assets ?? []), ...(prior?.orphans ?? [])])
    if (known.sha256 !== null && known.size !== null)
      baseline.set(address(known.bucket, known.object_key), {
        size: known.size,
        sha256: known.sha256,
      });

  const usesByAsset = Map.groupBy(source.uses, (use) => use.asset);
  const assets: Manifest["assets"] = [];
  let deletedByPurge = 0;
  let alreadyMissing = 0;
  let unpublished = 0;

  for (const use of usesByAsset.get(null) ?? [])
    exceptions.push({
      policy: "media_reference_broken",
      relation: "public.guide_revisions",
      key: { id: use.revision },
    });

  for (const asset of source.assets) {
    const target = address("media", asset.storage_key);
    const evidence = await measure(
      storage,
      "media",
      asset.storage_key,
      stored.get(target),
      baseline.get(target),
    );
    const uses = usesByAsset.get(asset.id) ?? [];
    const purged = uses.length > 0 && uses.every((use) => use.purged);
    const deleted = evidence.object_id === null && purged;
    // The first site shows this image as broken already. A file that an earlier
    // manifest or the capture knows is a loss, and still stops the copy.
    const gone = evidence.state === "missing" && !purged && !baseline.has(target);
    named.add(target);

    const policy = deleted || gone
      ? undefined
      : (policies[evidence.state] ??
        (uses.some((use) => use.mature)
          ? "media_protected_public"
          : purged
            ? "media_purged_public"
            : undefined));

    if (deleted) deletedByPurge += 1;
    else if (gone) alreadyMissing += 1;
    // The first site made every upload public, and going back needs the file.
    else if (uses.length && !uses.some((use) => use.public)) unpublished += 1;
    if (policy)
      exceptions.push({
        policy,
        relation: "public.media_assets",
        key: { id: asset.id },
      });

    assets.push({
      id: asset.id,
      ...evidence,
      uses: uses.map(({ revision, linked }) => ({ revision, linked })),
    });
  }

  return { assets, deletedByPurge, alreadyMissing, unpublished, baseline };
}

async function inspectCopies({ source, storage, stored, named, exceptions }: Inventory, planning: boolean) {
  const copies = new Map<string, Evidence>();
  const inline: Manifest["inline"] = [];

  for (const image of source.inline) {
    const target = address(image.bucket, image.object_key);
    let evidence = copies.get(target);
    named.add(target);

    if (!evidence) {
      evidence = await measure(
        storage,
        image.bucket,
        image.object_key,
        stored.get(target),
        image,
      );

      if (planning && evidence.object_id === null)
        evidence.state = "planned";

      if (evidence.state === "verified") {
        const visitor = await storage.readPublic(
          image.bucket,
          image.object_key,
        );
        if (![400, 401, 403, 404].includes(visitor.status))
          throw new Refusal(
            `A signed-out reader gets the wrong answer from the ${image.bucket} bucket.`,
          );
      }

      copies.set(target, evidence);
    }

    const policy = policies[evidence.state];

    if (policy)
      exceptions.push({
        policy,
        relation: image.relation,
        key:
          image.relation === "api.draft_details"
            ? { revision_id: image.id, placeholder: image.placeholder }
            : { id: image.id, placeholder: image.placeholder },
      });

    inline.push({
      relation: image.relation,
      id: image.id,
      placeholder: image.placeholder,
      ...evidence,
    });
  }

  return { inline, copyCount: copies.size };
}

async function main() {
  let args;

  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        manifest: { type: "string" },
        "max-storage-bytes": { type: "string", default: "800000000" },
      },
    });
  } catch {
    throw new Refusal(usage);
  }

  const mode = args.positionals[0];
  const limit = Number(args.values["max-storage-bytes"]);

  if (
    args.positionals.length !== 1 ||
    !["plan", "copy", "verify"].includes(mode!) ||
    !Number.isSafeInteger(limit) ||
    limit <= 0
  )
    throw new Refusal(usage);

  const path = await manifestPath(args.values.manifest);
  const { base, key } = openStorage();
  const storage = storageClient(base, key);
  const prior = await readManifest(path);

  if (mode === "verify" && !prior)
    throw new Refusal("There is no manifest to verify.");
  const db = openDatabase(`media ${mode}`);

  try {
    await checkBuckets(db, storage);
    const source = await readSnapshot(db, storage, prior, limit, mode);
    const listed = await readStored(db);
    const stored = new Map(listed.map(o => [address(o.bucket, o.name), o]));
    const named = new Set<string>();
    const exceptions = source.skipped;
    const inventory = { source, storage, stored, named, exceptions };
    const { assets, deletedByPurge, alreadyMissing, unpublished, baseline } = await inspectLegacy(inventory, prior);
    const { inline, copyCount } = await inspectCopies(inventory, mode === "plan");
    const orphans: Evidence[] = [];
    let stalePrivate = 0;

    for (const object of listed) {
      const target = address(object.bucket, object.name);

      if (named.has(target)) continue;

      orphans.push(
        await measure(
          storage,
          object.bucket,
          object.name,
          object,
          baseline.get(target),
        ),
      );

      const stale = isCopy(object);

      // A draft edited before a refresh leaves its earlier copy. At most its
      // author can read it, so it is counted here and does not stop the import.
      if (stale && object.bucket !== "media") {
        stalePrivate += 1;
        continue;
      }

      exceptions.push({
        policy: stale ? "media_copy_stale" : "media_object_orphan",
        relation: "storage.objects",
        key: { id: object.id },
      });
    }

    // An object replaced between the listing and its download has a new version.
    if (JSON.stringify(await readStored(db)) !== JSON.stringify(listed))
      throw new Refusal(
        "Storage changed during this run. Stop its writers and run again.",
      );

    const counts: Record<string, number> = {};
    for (const { policy } of exceptions)
      counts[policy] = (counts[policy] ?? 0) + 1;

    const run = {
      objects_before: source.objectsBefore,
      bytes_before: source.beforeBytes,
      objects_to_copy: source.pendingCount,
      objects_copied: source.uploadedCount,
      bytes_uploaded: source.uploadedBytes,
      bytes_downloaded: storage.downloaded(),
      peak_memory_bytes: process.resourceUsage().maxRSS * 1024,
    };

    // The import ticket covers the manifest, so an unchanged rerun must write
    // the same text. Figures of one run stay out of the file.
    const totals = {
      objects: listed.length,
      bytes: bytesOf(listed),
      peak_storage_bytes: source.peak,
      largest_object_bytes: listed.reduce(
        (most, object) => Math.max(most, object.size ?? 0),
        0,
      ),
      media_rows: assets.length,
      media_rows_shared: assets.filter((asset) => asset.uses.length > 1).length,
      media_rows_unreferenced: assets.filter((asset) => !asset.uses.length)
        .length,
      media_rows_unpublished: unpublished,
      media_rows_deleted_by_purge: deletedByPurge,
      media_rows_already_missing: alreadyMissing,
      inline_images: inline.length,
      inline_objects: copyCount,
      inline_images_shared: inline.length - copyCount,
      orphan_objects: orphans.length - stalePrivate,
      stale_private_copies: stalePrivate,
    };

    if (mode === "copy")
      await writeManifest(path, {
        format,
        snapshot: source.snapshot,
        assets,
        inline,
        orphans,
        exceptions,
        totals,
      });

    console.log(
      JSON.stringify({ mode, run, totals, exceptions: counts }, null, 2),
    );

    if (exceptions.length) process.exitCode = 2;
  } finally {
    await db.close();
  }
}

try {
  await main();
} catch (error) {
  const code = (error as { code?: unknown } | null)?.code;
  console.error(
    error instanceof Refusal
      ? error.message
      : `The run failed (${typeof code === "string" ? code : "no code"}). Nothing was deleted. Run it again to resume.`,
  );
  process.exitCode = 1;
}
