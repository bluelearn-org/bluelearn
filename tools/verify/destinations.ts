import { identifier, requireCheck } from "./audit";

// Describe each source row's full destination set. A split is one disposition,
// not permission for any subset of the destinations to disappear.
const key = (field: string, value: string) => `jsonb_build_object('${field}', ${value})`;
const id = (value: string) => key("id", value);
const when = (condition: string, value: string) => `case when ${condition} then ${value} end`;
const move = (pointer: string, owner: string) => `(select jsonb_build_object('id',p.id)
  from app.pointer_events p where p.pointer='${pointer}' and p.${owner}=s.id)`;
const moderation = (kind: string) => `(select jsonb_build_object('id',m.id)
  from app.moderation_events m where m.target_kind='${kind}' and m.target_id=s.id)`;
const isDraft = (field: string) => `exists(select from public.guide_revisions r where r.id=s.${field} and r.status='draft')`;
const draft = isDraft('guide_revision_id');
const excluded = "s.catalogue='seeded'";

const split: Record<string, Record<string, string>> = {
  "public.profiles": {
    accounts: id("s.id"),
    credits: "(select jsonb_build_object('id',c.id) from app.credits c where c.account_id=s.id)",
  },
  "public.guide_bases": {
    guide_families: id("s.id"), pointer_events: move("canonical", "family_id"), moderation_events: moderation("family"),
  },
  "public.guides": {
    guide_variations: id("s.id"), pointer_events: move("approved", "variation_id"), moderation_events: moderation("variation"),
  },
  "public.guide_revisions": {
    guide_editions: when("s.status='submitted'", id("s.id")),
    guide_drafts: when("s.status='draft'", id("s.id")),
    edition_contents: when("s.status='submitted' and not s.is_purged", key("edition_id", "s.id")),
    pointer_events: move("community", "to_id"), moderation_events: moderation("edition"),
  },
  "public.guide_edges": {
    graph_proposals: when("exists(select from app.graph_proposals p where p.id=s.id)", id("s.id")),
    prerequisite_edges: when("exists(select from app.prerequisite_edges e where e.id=s.id)", id("s.id")),
  },
  "public.objectives": { paths: id("s.id"), moderation_events: moderation("path") },
  "public.guide_revision_disclaimers": {
    draft_disclaimers: when(draft, "jsonb_build_object('draft_id',s.guide_revision_id,'disclaimer_id',s.disclaimer_id)"),
    edition_disclaimers: when("not " + draft, "jsonb_build_object('edition_id',s.guide_revision_id,'disclaimer_id',s.disclaimer_id)"),
  },
  "public.guide_revision_subjects": {
    draft_subjects: `(select jsonb_build_object('draft_id',d.draft_id,'position',d.position)
      from app.draft_subjects d where d.draft_id=s.guide_revision_id and d.subject_id=s.subject_id)`,
    edition_subjects: `(select jsonb_build_object('edition_id',e.edition_id,'position',e.position)
      from app.edition_subjects e where e.edition_id=s.guide_revision_id and e.subject_id=s.subject_id)`,
  },
  "public.revision_assets": {
    draft_assets: when(isDraft('revision_id'),
      "jsonb_build_object('draft_id',s.revision_id,'asset_id',s.asset_id)"),
    edition_assets: when("not " + isDraft('revision_id'),
      "jsonb_build_object('edition_id',s.revision_id,'asset_id',s.asset_id)"),
  },
  "api.community_guides": {
    guide_variations: id("coalesce((select guide_id from public.guide_revisions where id=s.draft_id),s.id)"),
    guide_families: when("s.draft_id is null", id("(select family_id from app.guide_variations where id=s.id)")),
    guide_drafts: when("exists(select from app.guide_drafts where id=s.draft_id)", id("s.draft_id")),
    guide_editions: "(select jsonb_build_object('id',e.id) from api.community_editions e where e.guide_id=s.id order by e.number desc limit 1)",
    link_aliases: "jsonb_build_object('namespace','community','locator',s.id::text)",
  },
  "api.community_editions": {
    guide_editions: id("s.id"), edition_contents: key("edition_id", "s.id"),
    edition_subjects: when("cardinality(s.subjects)>0", key("edition_id", "s.id")),
    edition_verifications: when("s.verified_at is not null", key("edition_id", "s.id")),
    pointer_events: move("community", "to_id"),
  },
  "api.draft_details": {
    guide_drafts: id("s.revision_id"),
    draft_subjects: when("exists(select from app.draft_subjects t where t.draft_id=s.revision_id and t.slug_hint is not null)", key("draft_id", "s.revision_id")),
  },
  "api.reading_preferences": {
    excluded: when(excluded, "jsonb_build_object('user_id',s.user_id,'catalogue',s.catalogue)"),
    reading_preferences: when("s.catalogue='live'", key("account_id", "s.user_id")),
  },
  "api.shelf_items": {
    excluded: when(excluded, id("s.id")),
    saved_places: when("s.catalogue='live' and not s.recent", id("s.id")),
    reading_history: when("s.catalogue='live' and s.recent", id("s.id")),
  },
};

// The first site keeps some rows of a deleted account. The copy leaves them out.
const guideDraft = (field: string) =>
  `exists(select from public.guide_revisions r where r.id=s.${field} and r.status='draft' and r.author_id is null)`;
const pathDraft = (field: string) =>
  `exists(select from public.objective_revisions r where r.id=s.${field} and r.status='draft' and r.author_id is null)`;
const ownerless: Record<string, string> = {
  "public.user_statuses": "not exists(select from public.profiles p where p.id=s.user_id)",
  "public.guide_revisions": guideDraft("id"),
  "public.guide_revision_subjects": guideDraft("guide_revision_id"),
  "public.guide_revision_disclaimers": guideDraft("guide_revision_id"),
  "public.revision_assets": guideDraft("revision_id"),
  "public.objective_revisions": pathDraft("id"),
  "public.objective_revision_nodes": pathDraft("revision_id"),
  "public.objective_revision_edges": pathDraft("revision_id"),
  "public.objective_revision_node_orders": pathDraft("revision_id"),
  "public.objective_revision_subjects": pathDraft("objective_revision_id"),
};

const rename: Record<string, string> = {
  user_id: "account_id", guide_id: "variation_id", todo_id: "request_id", guide_base_id: "family_id",
  objective_revision_id: "revision_id", case_id: "id", request_id: "id",
};

export function destinations(table: string, keys: string[], outputs: string[]) {
  const pairs = copies(table, keys, outputs);
  const left = ownerless[table];

  if (!left) return pairs;

  const row = keys.map(k => `'${k}', s.${identifier(k)}`).join(",");

  return `case when ${left} then jsonb_build_object('excluded', jsonb_build_object(${row})) else ${pairs} end`;
}

function copies(table: string, keys: string[], outputs: string[]) {
  const links = split[table];
  if (links) {
    const fields = Object.entries(links).map(([name, value]) => {
      const relation = name === "excluded" ? name : "app." + name;
      return `'${relation}', ${value}`;
    });
    return `jsonb_strip_nulls(jsonb_build_object(${fields.join(",")}))`;
  }

  requireCheck(outputs.length === 1, "undeclared_split");
  const target = table === "auth.users" ? table : "app." + outputs[0];
  const fields = keys.map(k => {
    const name = table === "public.user_statuses" ? "id" : table === "api.request_answers" ? k : rename[k] ?? k;
    return `'${name}', s.${identifier(k)}`;
  });
  return `jsonb_build_object('${target}', jsonb_build_object(${fields.join(",")}))`;
}
