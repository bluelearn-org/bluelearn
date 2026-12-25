import { SQL } from "bun";

// Reads app.* only. The caller proves who the actor is; this file trusts that id.
// Run one call in one repeatable-read transaction if writers are active.

type Kind =
  | "account"
  | "board"
  | "case"
  | "draft"
  | "edition"
  | "family"
  | "notification"
  | "path"
  | "path_node"
  | "path_revision"
  | "request"
  | "subject"
  | "variation";

type Target = {
  kind: Kind;
  id: string;
  family_id?: string;
  variation_id?: string;
  edition_id?: string;
  path_id?: string;
  revision_id?: string;
  gate?: "mature";
};

type Found = {
  disposition?: "choices";
  target: Target;
  // What the link stays with when new work is published.
  follows?: "default" | "teacher" | "pinned" | "current_username";
  via?: "alias";
  choices?: Target[];
  choice_basis?: "approved" | "community";
  view?: string;
  state?: "open" | "chosen" | "official";
};

type Notes = {
  // Records named by query parameters or the fragment, by parameter name.
  context: Record<string, Target | Target[]>;
  // Known parameters the destination must carry over from the original address.
  keep: string[];
  // Known parameters that name a record this reader cannot open.
  missing: string[];
};

export type Link = Partial<Omit<Found, "disposition">> &
  Partial<Notes> & {
    disposition:
      | "resolved"
      | "choices"
      | "page"
      | "device"
      | "sign_in"
      | "unavailable"
      | "unknown_route"
      | "invalid";
    route?: string;
    page?: string;
    section?: string;
    destination?: Link;
    callback?: true;
  };

type Visit = {
  sql: SQL;
  actor: string | null;
  params: URLSearchParams;
  fragment: string;
};

type Namespace = "family" | "variation" | "edition" | "path" | "path_revision" | "subject" | "community";
export type AliasTarget = Exclude<Namespace, "community">;

const aliasTargets: AliasTarget[] = ["family", "variation", "edition", "path", "path_revision", "subject"];
const hosts = new Set(["app.bluelearn.org", "beta.bluelearn.org", "localhost", "127.0.0.1", "[::1]"]);
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

const uuid = (value: string | null | undefined) =>
  value && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value) ? value.toLowerCase() : null;

const unavailable = (route: string): Link => ({ disposition: "unavailable", route });

// A private address gives a signed-out visitor one answer, whether or not the
// record exists. A signed-in visitor without access gets the missing answer.
const refuse = (visit: Visit, route: string): Link => ({
  disposition: visit.actor ? "unavailable" : "sign_in",
  route,
});

function notes(visit: Visit, keep: string[] = []): Notes {
  return { context: {}, keep: keep.filter((name) => visit.params.has(name)), missing: [] };
}

function found(route: string, record: Found, extra?: Notes): Link {
  return { disposition: "resolved", route, ...record, ...extra };
}

function page(route: string, name: string, extra: Partial<Link> = {}): Link {
  return { disposition: "page", route, page: name, ...extra };
}

// ---- Locators ----

async function alias(sql: SQL, namespace: Namespace, locator: string, kind: AliasTarget) {
  const [row] = await sql`
    select target_id from app.link_aliases
    where namespace = ${namespace}::text::app.link_namespace
      and locator = ${locator}
      and target_kind = ${kind}::text::app.link_target`;

  return row ? (row.target_id as string) : null;
}

const live = {
  family: (sql: SQL, slug: string) =>
    sql`select id, state = 'draft' as draft from app.guide_families where slug = ${slug}`,
  path: (sql: SQL, slug: string) =>
    sql`select id, state = 'draft' as draft from app.paths where slug = ${slug}`,
  subject: (sql: SQL, slug: string) =>
    sql`select id, status = 'draft' as draft from app.subjects where slug = ${slug}`,
};

type Located = { id: string; via?: "alias" };

// A live slug wins, even when its target is withdrawn. A private draft that
// holds an old public slug must neither break nor reveal itself on that link.
async function locate(sql: SQL, kind: keyof typeof live, slug: string): Promise<Located | null> {
  const [row] = await live[kind](sql, slug);

  if (row && !row.draft) return { id: row.id };

  const id = await alias(sql, kind, slug, kind);

  if (id) return { id, via: "alias" };

  return row ? { id: row.id } : null;
}

async function locateVariation(sql: SQL, slug: string, variant: string): Promise<Located | null> {
  const [row] = await sql`
    select v.id, (f.state = 'draft' or v.state = 'draft') as draft
    from app.guide_families f
    join app.guide_variations v on v.family_id = f.id
    where f.slug = ${slug} and v.slug = ${variant}`;

  if (row && !row.draft) return { id: row.id };

  const id = await alias(sql, "variation", `${slug}/${variant}`, "variation");

  if (id) return { id, via: "alias" };
  if (row) return { id: row.id };

  const family = await locate(sql, "family", slug);

  if (family?.via !== "alias") return null;

  const [moved] = await sql`
    select id from app.guide_variations
    where family_id = ${family.id}::uuid and slug = ${variant}`;

  return moved ? { id: moved.id, via: "alias" } : null;
}

// An existing revision never moves, so a withdrawn one cannot redirect.
async function locateEdition(sql: SQL, id: string): Promise<Located | null> {
  const [row] = await sql`select id from app.guide_editions where id = ${id}::uuid`;

  if (row) return { id };

  const moved = await alias(sql, "edition", id, "edition");

  return moved ? { id: moved, via: "alias" } : null;
}

async function locatePathRevision(sql: SQL, id: string): Promise<Located | null> {
  const [row] = await sql`select id from app.path_revisions where id = ${id}::uuid`;

  if (row) return { id };

  const moved = await alias(sql, "path_revision", id, "path_revision");

  return moved ? { id: moved, via: "alias" } : null;
}

// The community namespace names a guide, not an edition. An answer of kind
// "variation" follows that teacher and says so.
async function openCommunityAlias(sql: SQL, id: string, actor: string | null): Promise<Found | null> {
  const edition = await alias(sql, "community", id, "edition");

  if (edition) return openEdition(sql, { id: edition, via: "alias" }, actor);

  const variation = await alias(sql, "community", id, "variation");

  return variation ? openVariation(sql, { id: variation, via: "alias" }) : null;
}

// ---- Records and access ----

async function hasRole(sql: SQL, actor: string, roles: string[]) {
  const [row] = await sql`
    select exists (
      select from app.account_roles r
      join app.accounts a on a.id = r.account_id
      where a.id = ${actor}::uuid and a.status = 'active'
        and r.role::text = any(string_to_array(${roles.join(",")}::text, ','))
    ) as allowed`;

  return row.allowed as boolean;
}

async function matureEditions(sql: SQL, ids: string[]) {
  if (!ids.length) return new Set<string>();

  const rows = await sql`
    select e.id from app.guide_editions e
    where e.id = any(string_to_array(${ids.join(",")}::text, ',')::uuid[])
      and exists (
        select from app.disclaimers d
        where d.slug = 'mature' and (
          exists (
            select from app.edition_disclaimers x
            where x.edition_id = e.id and x.disclaimer_id = d.id
          ) or exists (
            select from app.variation_disclaimers x
            where x.variation_id = e.variation_id and x.disclaimer_id = d.id
          )
        )
      )`;

  return new Set<string>(rows.map((row: { id: string }) => row.id));
}

// The gate tells the reader route to run its age check. It never says that
// this actor passed the check.
async function gated(sql: SQL, target: Target, edition: string | null | undefined): Promise<Target> {
  if (!edition || !(await matureEditions(sql, [edition])).has(edition)) return target;

  return { ...target, gate: "mature" };
}

async function openFamily(sql: SQL, at: Located): Promise<Found | null> {
  const rows: { id: string; is_default: boolean; approved: string | null; community: string | null }[] = await sql`
    select v.id, coalesce(v.id = f.canonical_variation_id, false) as is_default,
      a.id as approved, c.id as community
    from app.guide_families f
    join app.guide_variations v on v.family_id = f.id
    left join app.guide_editions a on a.id = v.approved_edition_id and a.access = 'available'
    left join app.guide_editions c on c.id = v.community_edition_id and c.access = 'available'
    where f.id = ${at.id}::uuid and f.state = 'published' and v.state = 'published'
      and (a.id is not null or c.id is not null)
    order by v.id`;

  if (!rows.length) return null;

  const chosen = rows.find((row) => row.is_default && row.approved);

  if (chosen)
    return {
      target: await gated(
        sql,
        { kind: "family", id: at.id, variation_id: chosen.id, edition_id: chosen.approved! },
        chosen.approved,
      ),
      follows: "default",
      via: at.via,
    };

  const approved = rows.filter((row) => row.approved);
  const basis = approved.length ? "approved" : "community";
  const choices = (approved.length ? approved : rows).map((row) => ({
    id: row.id,
    edition: row[basis]!,
  }));
  const mature = await matureEditions(sql, choices.map((choice) => choice.edition));

  // Id order is stable, not a ranking. The topic page owns the display order.
  return {
    disposition: "choices",
    target: { kind: "family", id: at.id },
    follows: "default",
    via: at.via,
    choice_basis: basis,
    choices: choices.map(({ id, edition }) => ({
      kind: "variation",
      id,
      edition_id: edition,
      gate: mature.has(edition) ? "mature" : undefined,
    })),
  };
}

async function openVariation(sql: SQL, at: Located): Promise<Found | null> {
  const [row] = await sql`
    select v.id, v.family_id, e.id as edition_id
    from app.guide_variations v
    join app.guide_families f on f.id = v.family_id
    join app.guide_editions e on e.id = v.community_edition_id
    where v.id = ${at.id}::uuid and v.state = 'published' and f.state = 'published'
      and e.access = 'available'`;

  if (!row) return null;

  return {
    target: await gated(
      sql,
      { kind: "variation", id: row.id, family_id: row.family_id, edition_id: row.edition_id },
      row.edition_id,
    ),
    follows: "teacher",
    via: at.via,
  };
}

type CaseRow = {
  id: string;
  edition_id: string | null;
  view: "review" | "assignment" | null;
};

// A closed case is public. An open one belongs to its submitter and its
// assigned group; lead verifiers and admins see the assignment only.
async function readCases(
  sql: SQL,
  by: { id?: string; edition?: string; pathRevision?: string },
  actor: string | null,
): Promise<CaseRow[]> {
  return await sql`
    select c.id,
      case when e.access = 'available' and v.state <> 'withdrawn' and f.state <> 'withdrawn'
        then e.id end as edition_id,
      case
        when c.status in ('approved', 'rejected')
          or opener.account_id = ${actor}::uuid
          or author.account_id = ${actor}::uuid
          or exists (
            select from app.review_panels p
            join app.review_seats s on s.panel_id = p.id
            join app.credits m on m.id = s.member_credit_id
            join app.accounts reviewer on reviewer.id = m.account_id
            where p.case_id = c.id and p.closed_at is null
              and s.status in ('assigned', 'completed')
              and reviewer.id = ${actor}::uuid and reviewer.status = 'active'
          ) then 'review'
        when exists (
          select from app.account_roles r
          join app.accounts a on a.id = r.account_id
          where a.id = ${actor}::uuid and a.status = 'active'
            and r.role in ('admin', 'lead-verifier')
        ) then 'assignment'
      end as view
    from app.review_cases c
    left join app.credits opener on opener.id = c.opened_by_credit_id
    left join app.guide_editions e on e.id = c.edition_id
    left join app.guide_variations v on v.id = e.variation_id
    left join app.guide_families f on f.id = v.family_id
    left join app.credits author on author.id = e.credit_id
    where c.id = ${by.id ?? null}::uuid
      or c.edition_id = ${by.edition ?? null}::uuid
      or exists (
        select from app.graph_proposals g
        where g.case_id = c.id and g.path_revision_id = ${by.pathRevision ?? null}::uuid
      )
    order by c.id`;
}

async function openCase(sql: SQL, id: string, actor: string | null): Promise<Found | null> {
  const [row] = await readCases(sql, { id }, actor);

  if (!row?.view) return null;
  if (row.view === "assignment") return { target: { kind: "case", id }, view: "assignment" };

  return {
    target: await gated(sql, { kind: "case", id, edition_id: row.edition_id ?? undefined }, row.edition_id),
    view: "review",
  };
}

async function openEdition(
  sql: SQL,
  at: Located,
  actor: string | null,
  variation?: string,
): Promise<Found | null> {
  const [row] = await sql`
    select e.id, e.variation_id, v.family_id, e.published_at is not null as published,
      f.state = 'published' and v.state = 'published' as listed,
      f.state = 'withdrawn' or v.state = 'withdrawn' as withdrawn,
      coalesce(c.account_id = ${actor}::uuid, false) as own
    from app.guide_editions e
    join app.guide_variations v on v.id = e.variation_id
    join app.guide_families f on f.id = v.family_id
    left join app.credits c on c.id = e.credit_id
    where e.id = ${at.id}::uuid and e.access = 'available'`;

  if (!row || (variation && row.variation_id !== variation)) return null;

  // An unnumbered submission was never in the catalogue. Its review decides
  // who can open it.
  const readable = row.published
    ? row.listed
    : !row.withdrawn &&
      (row.own || (await readCases(sql, { edition: row.id }, actor)).some(({ view }) => view === "review"));

  if (!readable) return null;

  return {
    target: await gated(
      sql,
      { kind: "edition", id: row.id, family_id: row.family_id, variation_id: row.variation_id },
      row.id,
    ),
    follows: "pinned",
    via: at.via,
  };
}

async function openDraft(
  sql: SQL,
  id: string | null,
  actor: string | null,
  variation?: string,
): Promise<Found | null> {
  if (!id || !actor) return null;

  const [row] = await sql`
    select id, variation_id from app.guide_drafts
    where id = ${id}::uuid and owner_id = ${actor}::uuid`;

  if (!row || (variation && row.variation_id !== variation)) return null;

  return { target: { kind: "draft", id: row.id, variation_id: row.variation_id } };
}

async function openPath(sql: SQL, slug: string): Promise<Found | null> {
  const at = await locate(sql, "path", slug);

  if (!at) return null;

  const [row] = await sql`
    select id, current_revision_id from app.paths
    where id = ${at.id}::uuid and state = 'published' and current_revision_id is not null`;

  return row
    ? { target: { kind: "path", id: row.id, revision_id: row.current_revision_id }, via: at.via }
    : null;
}

async function openPathRevision(
  sql: SQL,
  at: Located,
  actor: string | null,
  path?: string,
): Promise<(Found & { draft: boolean; own: boolean }) | null> {
  const [row] = await sql`
    select r.id, r.path_id, r.status::text as status, p.state::text as state,
      coalesce(c.account_id = ${actor}::uuid, false) as own
    from app.path_revisions r
    join app.paths p on p.id = r.path_id
    left join app.credits c on c.id = r.credit_id
    where r.id = ${at.id}::uuid`;

  if (!row || row.state === "withdrawn" || (path && row.path_id !== path)) return null;

  const readable =
    row.status === "published"
      ? row.state === "published"
      : row.own ||
        (row.status !== "draft" &&
          (await readCases(sql, { pathRevision: row.id }, actor)).some(({ view }) => view === "review"));

  if (!readable) return null;

  return {
    target: { kind: "path_revision", id: row.id, path_id: row.path_id },
    follows: "pinned",
    via: at.via,
    draft: row.status === "draft",
    own: row.own,
  };
}

async function openSubject(sql: SQL, slug: string, actor: string | null): Promise<Found | null> {
  const at = await locate(sql, "subject", slug);

  if (!at) return null;

  const [row] = await sql`
    select s.id, s.status = 'published' or coalesce(c.account_id = ${actor}::uuid, false) as readable
    from app.subjects s
    left join app.credits c on c.id = s.creator_credit_id
    where s.id = ${at.id}::uuid`;

  if (!row) return null;
  if (!row.readable && !(actor && (await hasRole(sql, actor, ["moderator", "lead-verifier", "admin"]))))
    return null;

  return { target: { kind: "subject", id: row.id }, via: at.via };
}

// An old name opens the person who holds it now. It proves nothing about the
// person the link was made for, so it never joins a name to older work.
async function openAccount(sql: SQL, name: string, actor: string | null): Promise<Found | null> {
  const [row] = await sql`
    select id from app.accounts
    where lower(username) = lower(${name}::text)
      and (status <> 'suspended' or id = ${actor}::uuid)`;

  return row ? { target: { kind: "account", id: row.id }, follows: "current_username" } : null;
}

// A request that hangs on unpublished or withdrawn work stays private.
async function openRequests(sql: SQL, ids: string[], actor: string | null): Promise<Found[]> {
  if (!ids.length) return [];

  const rows = await sql`
    select r.id, v.approved_edition_id as subject_edition,
      case when r.official_family_id is not null then 'official'
        when r.chosen_edition_id is not null then 'chosen' else 'open' end as state
    from app.requests r
    left join app.guide_families f on f.id = r.dependent_family_id
    left join app.guide_variations v on v.id = f.canonical_variation_id
    left join app.paths p on p.id = r.path_id
    left join app.credits c on c.id = r.requester_credit_id
    where r.id = any(string_to_array(${ids.join(",")}::text, ',')::uuid[])
      and (
        ((r.dependent_family_id is null or f.state = 'published')
          and (r.path_id is null or p.state = 'published'))
        or c.account_id = ${actor}::uuid
      )
    order by r.id`;
  const editions = rows.flatMap((row: { subject_edition: string | null }) => row.subject_edition ?? []);
  const mature = await matureEditions(sql, editions);

  return rows.map((row: { id: string; subject_edition: string | null; state: Found["state"] }) => ({
    target: {
      kind: "request",
      id: row.id,
      gate: row.subject_edition && mature.has(row.subject_edition) ? "mature" : undefined,
    },
    state: row.state,
  }));
}

async function openBoard(sql: SQL, id: string | null, actor: string | null): Promise<Found | null> {
  if (!id || !actor) return null;

  const [row] = await sql`
    select id from app.boards where id = ${id}::uuid and owner_id = ${actor}::uuid`;

  return row ? { target: { kind: "board", id: row.id } } : null;
}

const caseNotices = new Set([
  "guide_review_decision",
  "variant_review_decision",
  "review_assignment",
  "review_deadline",
]);

async function openNotification(visit: Visit, route: string, id: string | null): Promise<Link> {
  const { sql, actor } = visit;

  if (!id || !actor) return refuse(visit, route);

  const [row] = await sql`
    select id, type, data ->> 'case_id' as case_id, data ->> 'guide_id' as guide_id,
      data ->> 'base_slug' as base_slug, data ->> 'variant_slug' as variant_slug
    from app.notifications
    where id = ${id}::uuid and recipient_id = ${actor}::uuid`;

  if (!row) return unavailable(route);

  let destination: Link;

  if (caseNotices.has(row.type)) {
    const caseId = uuid(row.case_id);
    const record = caseId && (await openCase(sql, caseId, actor));
    destination = record ? found("/review/$caseId", record) : unavailable("/review/$caseId");
  } else {
    // The variation id is stable. When it is present, a slug never overrides it.
    const at = row.guide_id
      ? uuid(row.guide_id) && { id: uuid(row.guide_id)! }
      : row.base_slug && row.variant_slug
        ? await locateVariation(sql, row.base_slug.toLowerCase(), row.variant_slug.toLowerCase())
        : null;
    const record = at ? await openVariation(sql, at) : null;
    destination = record
      ? found("/guides/$slug/$variantSlug", record)
      : unavailable("/guides/$slug/$variantSlug");
  }

  const target: Target = { kind: "notification", id: row.id };

  return { ...found(route, { target }, notes(visit, ["filter", "category"])), destination };
}

// ---- Parameters that name records ----

async function addSubject(visit: Visit, extra: Notes, name: string) {
  const slug = visit.params.get(name);

  if (!slug) return;

  const record = await openSubject(visit.sql, slug.toLowerCase(), visit.actor);

  if (record) extra.context[name] = record.target;
  else extra.missing.push(name);
}

async function addAccount(visit: Visit, extra: Notes, name: string) {
  const username = visit.params.get(name);

  if (!username) return;

  const record = await openAccount(visit.sql, username, visit.actor);

  if (record) extra.context[name] = record.target;
  else extra.missing.push(name);
}

async function addPath(visit: Visit, extra: Notes, name: string) {
  const slug = visit.params.get(name);

  if (!slug) return null;

  const record = await openPath(visit.sql, slug.toLowerCase());

  if (record) extra.context[name] = record.target;
  else extra.missing.push(name);

  return record?.target.revision_id ?? null;
}

async function pathNode(
  sql: SQL,
  revision: string,
  by: { id?: string | null; family?: string | null },
): Promise<(Target & { family_id?: string }) | null> {
  const [row] = await sql`
    select id, family_id, variation_id from app.path_nodes
    where revision_id = ${revision}::uuid and is_included
      and (id = ${by.id ?? null}::uuid or family_id = ${by.family ?? null}::uuid)`;

  return row
    ? {
        kind: "path_node",
        id: row.id,
        family_id: row.family_id ?? undefined,
        variation_id: row.variation_id ?? undefined,
      }
    : null;
}

async function addNode(visit: Visit, extra: Notes, name: string, revision: string | null) {
  const value = visit.params.get(name);

  if (!value) return null;

  const id = uuid(value);
  const node = revision && id ? await pathNode(visit.sql, revision, { id }) : null;

  if (node) extra.context[name] = node;
  else extra.missing.push(name);

  return node;
}

// The world map names a guide by slug and a path by "route". Planet and island
// come from the drawn map, not from a record, so the map must check them.
async function addWorld(visit: Visit, extra: Notes, teacher: boolean) {
  const { sql, params } = visit;
  const slug = params.get("node")?.toLowerCase();
  const variant = teacher ? params.get("variant")?.toLowerCase() : null;

  if (slug) {
    const at = variant ? await locateVariation(sql, slug, variant) : await locate(sql, "family", slug);
    const record = at && (variant ? await openVariation(sql, at) : await openFamily(sql, at));

    if (record) extra.context.node = record.target;
    else extra.missing.push("node");
  }

  await addPath(visit, extra, "route");
}

function keepFragment(visit: Visit, extra: Notes) {
  if (visit.fragment) extra.keep.push("fragment");
}

// Legacy guide pages carry "objective" and "target"; Next ones "path" and "node".
async function readingPlace(visit: Visit): Promise<Notes> {
  const extra = notes(visit, ["view", "focus"]);
  keepFragment(visit, extra);

  if (visit.params.get("path") === "world") {
    await addWorld(visit, extra, false);
    return extra;
  }

  for (const [path, node] of [["path", "node"], ["objective", "target"]] as const) {
    const revision = await addPath(visit, extra, path);
    await addNode(visit, extra, node, revision);
  }

  await addPath(visit, extra, "route");
  await addSubject(visit, extra, "subject");
  await addAccount(visit, extra, "by");

  return extra;
}

// "#guide-<slug>" marks a guide on a path page.
async function pathPlace(visit: Visit, revision: string): Promise<Notes> {
  const { sql, params, fragment } = visit;
  const extra = notes(visit, ["view", "focus"]);
  await addNode(visit, extra, "target", revision);
  const node = await addNode(visit, extra, "node", revision);
  const variant = params.get("variant")?.toLowerCase();

  if (variant) {
    const [row] = node?.family_id
      ? await sql`
          select id from app.guide_variations
          where family_id = ${node.family_id}::uuid and slug = ${variant}`
      : [];
    const record = row && (await openVariation(sql, { id: row.id }));

    if (record) extra.context.variant = record.target;
    else extra.missing.push("variant");
  }

  if (fragment.startsWith("guide-")) {
    const family = await locate(sql, "family", fragment.slice("guide-".length).toLowerCase());
    const step = family && (await pathNode(sql, revision, { family: family.id }));

    if (step) extra.context.fragment = step;
    else extra.missing.push("fragment");
  } else keepFragment(visit, extra);

  return extra;
}

// ---- Old application ----

async function oldGuide(visit: Visit, parts: string[]): Promise<Link | null> {
  const { sql, actor, params } = visit;
  const [, rawSlug, rawVariant, leaf, rawRevision] = parts;
  const slug = rawSlug.toLowerCase();
  const variant = rawVariant?.toLowerCase();

  if (parts.length === 2 || (parts.length === 3 && variant === "walkthrough")) {
    const route = variant ? "/guides/$slug/walkthrough" : "/guides/$slug";
    const at = await locate(sql, "family", slug);
    const record = at && (await openFamily(sql, at));

    if (!record) return unavailable(route);

    return found(route, variant ? { ...record, view: "walkthrough" } : record, await readingPlace(visit));
  }

  if (parts.length === 3) {
    const route = "/guides/$slug/$variantSlug";
    const at = await locateVariation(sql, slug, variant);
    const record = at && (await openVariation(sql, at));

    return record ? found(route, record, await readingPlace(visit)) : unavailable(route);
  }

  if (parts.length === 4 && leaf === "edit") {
    const route = "/guides/$slug/$variantSlug/edit";

    if (!actor) return refuse(visit, route);

    const at = await locateVariation(sql, slug, variant);

    if (!at) return unavailable(route);

    if (params.has("draft")) {
      const draft = await openDraft(sql, uuid(params.get("draft")), actor, at.id);

      return draft ? found(route, { ...draft, view: "write", via: at.via }) : unavailable(route);
    }

    // Another teacher's edit would become a new explanation, so an old edit
    // link must not start one.
    const [own] = await sql`
      select v.id from app.guide_variations v
      join app.credits c on c.id = v.credit_id
      where v.id = ${at.id}::uuid and c.account_id = ${actor}::uuid`;
    const record = own && (await openVariation(sql, at));

    return record ? found(route, { ...record, view: "write" }) : unavailable(route);
  }

  if (parts.length === 5 && leaf === "revisions") {
    const route = "/guides/$slug/$variantSlug/revisions/$revisionId";
    const id = uuid(rawRevision);
    const parent = id && (await locateVariation(sql, slug, variant));

    if (!parent) return unavailable(route);

    const at = await locateEdition(sql, id);
    const record = at
      ? await openEdition(sql, at, actor, parent.id)
      : await openDraft(sql, id, actor, parent.id);

    if (!record) return unavailable(route);

    const extra = notes(visit);
    keepFragment(visit, extra);

    return found(route, { ...record, via: record.via ?? parent.via }, extra);
  }

  return null;
}

async function oldPath(visit: Visit, parts: string[]): Promise<Link | null> {
  const { sql, actor } = visit;
  const slug = parts[1].toLowerCase();

  if (parts.length === 2) {
    const route = "/objectives/$slug";
    const record = await openPath(sql, slug);

    return record ? found(route, record, await pathPlace(visit, record.target.revision_id!)) : unavailable(route);
  }

  if (parts.length === 4 && parts[2] === "revisions") {
    const route = "/objectives/$slug/revisions/$revisionId";
    const id = uuid(parts[3]);
    const parent = id && (await locate(sql, "path", slug));

    if (!parent) return unavailable(route);

    const at = await locatePathRevision(sql, id);
    const record = at && (await openPathRevision(sql, at, actor, parent.id));

    if (!record) return unavailable(route);

    const { target, follows, via } = record;

    return found(route, { target, follows, via: via ?? parent.via }, await pathPlace(visit, target.id));
  }

  return null;
}

async function contribute(visit: Visit): Promise<Link> {
  const { sql, actor, params } = visit;
  const route = "/contribute";

  if (!actor) return refuse(visit, route);

  if (params.has("draft")) {
    const id = uuid(params.get("draft"));

    if (params.get("kind") === "objective") {
      const record = id && (await openPathRevision(sql, { id }, actor));

      return record && record.own && record.draft
        ? found(route, { target: record.target, view: "write" }, notes(visit, ["step"]))
        : unavailable(route);
    }

    const record = await openDraft(sql, id, actor);

    return record ? found(route, { ...record, view: "write" }, notes(visit, ["step"])) : unavailable(route);
  }

  const extra = notes(visit, ["kind", "contributionType", "step", "todoTitle", "todoSummary"]);
  const topic = params.get("slug")?.toLowerCase();

  if (topic) {
    const at = await locate(sql, "family", topic);
    const record = at && (await openFamily(sql, at));

    if (record) extra.context.slug = record.target;
    else extra.missing.push("slug");
  }

  await addPath(visit, extra, "edit");

  if (params.has("source")) {
    const id = uuid(params.get("source"));
    const record = id && (await openPathRevision(sql, { id }, actor));

    if (record) extra.context.source = record.target;
    else extra.missing.push("source");
  }

  if (params.get("todos")) {
    const named = new Set(params.get("todos")!.split(","));
    const ids = [...named].flatMap((id) => uuid(id) ?? []);
    const records = await openRequests(sql, ids, actor);

    if (records.length) extra.context.todos = records.map((record) => record.target);
    if (records.length < named.size) extra.missing.push("todos");
  }

  return page(route, "write", extra);
}

const staff: Record<string, string[]> = {
  assignments: ["admin", "lead-verifier"],
  members: ["admin"],
  roles: ["admin"],
  subjects: ["admin", "lead-verifier"],
};

async function dashboard(visit: Visit, section: string | undefined): Promise<Link | null> {
  const name = section ?? "members";

  if (!Object.hasOwn(staff, name)) return null;

  const route = section ? `/dashboard/${name}` : "/dashboard";

  if (!visit.actor) return refuse(visit, route);
  if (!(await hasRole(visit.sql, visit.actor, staff[name]))) return unavailable(route);

  return page(route, "dashboard", { section: name });
}

const accountSteps: Record<string, string> = {
  "forgot-password": "forgot_password",
  login: "sign_in",
  register: "register",
  "reset-password": "reset_password",
  "verify-email": "verify_email",
  welcome: "welcome",
};
const settingsSections = new Set(["account", "appearance", "notifications", "profile"]);
const callbackNames = ["access_token", "code", "error", "error_code", "token", "token_hash"];

// The address holds a one-time token. The router must leave that address
// untouched, so the answer says only that a token is there.
function callback(visit: Visit): true | undefined {
  const fragment = new URLSearchParams(visit.fragment);

  return callbackNames.some((name) => visit.params.has(name) || fragment.has(name)) || undefined;
}

function accountStep(visit: Visit, name: string): Link {
  const { params } = visit;
  let section = accountSteps[name];

  if (name === "login" && params.get("confirmAge") === "true") section = "confirm_age";
  else if (name === "login" && params.get("welcome") === "true") section = "welcome";

  return page(`/${name}`, "account", { section, callback: callback(visit) });
}

// ---- Next application ----

async function catalogue(
  visit: Visit,
  route: string,
  name: string,
  keep: string[],
  names: { subjects?: string[]; accounts?: string[]; paths?: string[] } = {},
): Promise<Link> {
  const extra = notes(visit, keep);

  for (const param of names.subjects ?? []) await addSubject(visit, extra, param);
  for (const param of names.accounts ?? []) await addAccount(visit, extra, param);
  for (const param of names.paths ?? []) await addPath(visit, extra, param);

  return page(route, name, extra);
}

async function requests(visit: Visit): Promise<Link> {
  const { sql, actor, params } = visit;
  const route = "/requests/";
  const keep = ["board", "q", "unclaimed", "filter"];

  if (!params.get("request")) return page(route, "requests", notes(visit, keep));

  const id = uuid(params.get("request")!.replace(/^local-/, ""));
  const [record] = id ? await openRequests(sql, [id], actor) : [];

  return record ? found(route, record, notes(visit, keep)) : unavailable(route);
}

async function community(visit: Visit): Promise<Link> {
  const { sql, actor, params } = visit;
  const route = "/community/";

  if (!params.has("edition")) return catalogue(visit, route, "community", ["page"], { accounts: ["author"] });

  const id = uuid(params.get("edition"));

  if (!id) return unavailable(route);

  const at = await locateEdition(sql, id);
  const record = at ? await openEdition(sql, at, actor) : await openCommunityAlias(sql, id, actor);

  if (!record) return unavailable(route);

  const extra = notes(visit);
  keepFragment(visit, extra);

  if (params.get("compare")) {
    const id = uuid(params.get("compare"));
    const { kind, id: own, variation_id: variation = own } = record.target;
    const other = id && kind === "edition" ? await locateEdition(sql, id) : null;
    const compared = other && (await openEdition(sql, other, actor, variation));

    if (compared) extra.context.compare = compared.target;
    else extra.missing.push("compare");
  }

  return found(route, record, extra);
}

async function write(visit: Visit): Promise<Link> {
  const { sql, actor, params } = visit;
  const route = "/write/";

  if (params.has("account")) {
    const record = await openDraft(sql, uuid(params.get("account")), actor);

    return record ? found(route, { ...record, view: "write" }) : refuse(visit, route);
  }

  if (params.get("id")) return { disposition: "device", route, page: "write", keep: ["id"] };

  const extra = notes(visit);
  const source = params.get("source")?.toLowerCase();

  if (params.get("request")) {
    const request = params.get("request")!;
    const id = request.startsWith("local-") ? uuid(request.slice(6)) : null;
    const [record] = id ? await openRequests(sql, [id], actor) : [];

    if (record) extra.context.request = record.target;
    else extra.missing.push("request");
  }

  if (source) {
    const variant = params.get("variant")?.toLowerCase();
    const at = variant ? await locateVariation(sql, source, variant) : await locate(sql, "family", source);
    const record = at && (variant ? await openVariation(sql, at) : await openFamily(sql, at));

    if (record) extra.context.source = record.target;
    else extra.missing.push("source");
  }

  return page(route, "write", extra);
}

// The "local" flag chose between two catalogues in the preview. Both are app.*
// now, so it changes nothing here and never falls back to another source.
async function nextPage(visit: Visit, name: string): Promise<Link | null> {
  const { sql, actor, params } = visit;
  const route = `/${name}/`;
  const id = params.get("id") ?? "";

  switch (name) {
    case "guide": {
      const slug = id.toLowerCase();
      const variant = params.get("variant")?.toLowerCase();
      const at = variant ? await locateVariation(sql, slug, variant) : await locate(sql, "family", slug);
      const record = at && (variant ? await openVariation(sql, at) : await openFamily(sql, at));

      return record ? found(route, record, await readingPlace(visit)) : unavailable(route);
    }
    case "map": {
      if (!id || id === "world") {
        const extra = notes(visit, ["planet", "island", "view", "dir"]);
        await addWorld(visit, extra, true);

        return page(route, "world", extra);
      }

      const record = await openPath(sql, id.toLowerCase());

      return record ? found(route, record, await pathPlace(visit, record.target.revision_id!)) : unavailable(route);
    }
    case "teacher": {
      const record = id ? await openAccount(sql, id, actor) : null;

      return record ? found(route, record) : unavailable(route);
    }
    case "maps": {
      if (params.has("account")) {
        const record = id ? null : await openBoard(sql, uuid(params.get("account")), actor);

        return record ? found(route, record, notes(visit, ["card"])) : refuse(visit, route);
      }

      if (id) return { disposition: "device", route, page: "maps", ...notes(visit, ["id", "card"]) };

      return page(route, "maps", notes(visit, ["scope"]));
    }
    case "community":
      return community(visit);
    case "requests":
      return requests(visit);
    case "write":
      return write(visit);
    case "explore":
      return catalogue(
        visit,
        route,
        "explore",
        ["type", "q", "knowledge_type", "sort", "view", "p", "local"],
        { subjects: ["subject", "preview"], accounts: ["author"], paths: ["path"] },
      );
    case "teams":
      return catalogue(visit, route, "teams", ["q"], { subjects: ["subject"] });
    case "teachers":
      return page(route, "teachers", notes(visit, ["q"]));
    case "library":
    case "history":
    case "drafts":
    case "check":
      return page(route, name, notes(visit, ["scope"]));
    default:
      return null;
  }
}

const sharedPages = new Set(["notifications", "settings", "subjects"]);
const nextPages = new Set([
  "guide",
  "map",
  "teacher",
  "maps",
  "community",
  "requests",
  "write",
  "explore",
  "teams",
  "teachers",
  "library",
  "history",
  "drafts",
  "check",
]);

// The first preview kept every address in the root fragment: "#page/id?query".
async function home(visit: Visit): Promise<Link> {
  const { fragment } = visit;

  if (callback(visit)) return page("/", "home", { callback: true });
  if (!fragment) return page("/", "home", notes(visit, ["scope", "q", "type", "knowledge_type"]));

  const [address, query] = fragment.split("?");
  const [name, rawId] = address.split("/");

  if (name === "home") return page("/#home", "home");
  if (!nextPages.has(name) && !sharedPages.has(name)) return page("/", "home", { missing: ["fragment"] });

  const id = rawId && decodeURIComponent(rawId);
  const params = new URLSearchParams(id ? { id } : {});

  for (const [key, value] of new URLSearchParams(query)) if (value) params.set(key, value);

  const link = (await follow({ ...visit, params, fragment: "" }, [name]))!;

  return { ...link, route: `/#${name}` };
}

async function follow(visit: Visit, parts: string[]): Promise<Link | null> {
  const { sql, actor, fragment } = visit;
  const [head, second] = parts;

  if (!head) return home(visit);
  if (head === "guides" && second) return oldGuide(visit, parts);
  if (head === "objectives" && second) return oldPath(visit, parts);
  if (head === "dashboard" && parts.length <= 2) return dashboard(visit, second);
  if (parts.length > 2) return null;

  if (second) {
    if (head === "subjects") {
      const record = await openSubject(sql, second.toLowerCase(), actor);

      return record ? found("/subjects/$slug", record) : unavailable("/subjects/$slug");
    }

    if (head === "profile") {
      const record = await openAccount(sql, second, actor);

      return record ? found("/profile/$username", record) : unavailable("/profile/$username");
    }

    if (head === "review") {
      const id = uuid(second);
      const record = id && (await openCase(sql, id, actor));

      return record ? found("/review/$caseId", record) : refuse(visit, "/review/$caseId");
    }

    if (head === "settings" && settingsSections.has(second))
      return page(`/settings/${second}`, "settings", { section: second, callback: callback(visit) });

    return null;
  }

  if (nextPages.has(head)) return nextPage(visit, head);
  if (Object.hasOwn(accountSteps, head)) return accountStep(visit, head);

  switch (head) {
    case "browse":
    case "guides":
      return catalogue(
        visit,
        `/${head}`,
        "explore",
        ["q", "scope", "kind", "sort", "guidesPage", "objectivesPage"],
        { subjects: ["subject"] },
      );
    case "objectives":
      return page("/objectives", "paths", notes(visit, ["page"]));
    case "subjects":
      return page("/subjects", "subjects", notes(visit, ["q", "letter"]));
    case "todos":
      return catalogue(visit, "/todos", "requests", ["q", "page"], {
        subjects: ["subject"],
        paths: ["objective"],
      });
    case "contribute":
      return contribute(visit);
    case "review":
      return actor ? page("/review", "assignments") : refuse(visit, "/review");
    case "profile": {
      const [own] = actor ? await sql`select id from app.accounts where id = ${actor}::uuid` : [];

      return own ? found("/profile", { target: { kind: "account", id: own.id } }) : refuse(visit, "/profile");
    }
    case "settings":
      return page("/settings", "settings", {
        section: visit.params.get("section") === "age" ? "age" : "account",
        callback: callback(visit),
      });
    case "notifications":
      if (fragment.startsWith("notification-"))
        return openNotification(visit, "/notifications", uuid(fragment.slice("notification-".length)));

      return page("/notifications", "notifications", notes(visit, ["filter", "category"]));
    default:
      return null;
  }
}

function parse(href: string) {
  try {
    const url = new URL(href, "https://app.bluelearn.org");

    if (!/^https?:$/.test(url.protocol) || !hosts.has(url.hostname)) return null;

    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const fragment = url.hash.slice(1);
    // The root fragment is a whole address and is decoded piece by piece.
    const decoded = parts.length ? decodeURIComponent(fragment) : fragment;
    decodeURIComponent(fragment.split("?")[0]);

    // Postgres text cannot hold a null character.
    if (/\0|%00/.test(url.href + decoded + parts.join())) return null;

    return { parts, params: url.searchParams, fragment: decoded };
  } catch {
    return null;
  }
}

const empty = (value: unknown) =>
  value === undefined || (typeof value === "object" && value !== null && !Object.keys(value).length);

/**
 * Finds the record an old address names. The answer holds stable ids, fixed
 * words and known parameter names. It never repeats the address or any stored
 * text. A database failure throws; it is not an unavailable link.
 */
export async function resolveLink(sql: SQL, href: string, actorId: string | null): Promise<Link> {
  const actor = uuid(actorId);

  if (actorId !== null && !actor) throw new TypeError("actorId must be an account UUID or null.");

  const address = parse(href);

  if (!address) return { disposition: "invalid" };

  const { parts, params, fragment } = address;
  const link = await follow({ sql, actor, params, fragment }, parts);

  if (!link) return { disposition: "unknown_route" };

  return Object.fromEntries(Object.entries(link).filter(([, value]) => !empty(value))) as Link;
}

/** Lists the retired locators of one target. For the importer and its checks, not for readers. */
export async function aliasesFor(
  sql: SQL,
  kind: AliasTarget,
  id: string,
): Promise<{ namespace: Namespace; locator: string }[]> {
  const target = uuid(id);

  if (!target || !aliasTargets.includes(kind)) throw new TypeError("An alias target needs a known kind and a UUID.");

  const rows = await sql`
    select namespace::text as namespace, locator from app.link_aliases
    where target_kind = ${kind}::text::app.link_target and target_id = ${target}::uuid
    order by namespace, locator`;

  return rows.map(({ namespace, locator }: { namespace: Namespace; locator: string }) => ({ namespace, locator }));
}

const usage = `Usage, with DATABASE_URL set to a local database:
  bun tools/import/links.ts [--actor <account uuid>]   (reads one address from standard input)
  bun tools/import/links.ts --aliases <kind> <uuid>`;

async function main(args: string[]) {
  const [option, first, second] = args;
  const reverse = option === "--aliases" && args.length === 3;
  const lookup = args.length === 0 || (option === "--actor" && args.length === 2);
  const database = process.env.DATABASE_URL;

  if (!database || !URL.canParse(database) || (!reverse && !lookup)) {
    console.error(usage);
    return 1;
  }

  if (!loopback.has(new URL(database).hostname)) {
    console.error("This tool opens local databases only.");
    return 1;
  }

  const sql = new SQL(database, { max: 1 });

  try {
    const href = reverse ? "" : (await Bun.stdin.text()).trim();
    const result = await sql.begin("isolation level repeatable read read only", async (tx) =>
      reverse ? aliasesFor(tx, first as AliasTarget, second) : resolveLink(tx, href, first ?? null),
    );
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (error) {
    // A database message can quote the address, so only its code is shown.
    const { code, errno, name } = error as { code?: string; errno?: string | number; name?: string };
    console.error(`The lookup failed (${[name, code, errno].filter(Boolean).join(" ")}).`);
    return 1;
  } finally {
    await sql.close();
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
