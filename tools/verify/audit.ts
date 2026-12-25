import type { SQL } from "bun";
import { Refusal } from "../target";
import contract from "./contract.json";

type Source = { shape: string; legacy?: string; keys?: string[]; outputs?: string[]; empty?: string };
export const sources: Record<string, Source> = contract.source;
const targets: Record<string, string> = contract.target;
export const digest = (value: string) => Bun.SHA256.hash(value, "hex");

export function requireCheck(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Refusal(code);
}

// These names come only from the pinned contract and static comparison modules.
export function identifier(name: string) {
  requireCheck(/^[a-z_][a-z0-9_]*$/.test(name), "invalid_comparison_column");
  return '"' + name + '"';
}

interface Comparison {
  expected: number;
  actual: number;
  missing: number;
  extra: number;
  duplicate: number;
  changed: number;
  fields: string[];
}

export class Audit {
  readonly comparisons: Record<string, Comparison> = {};
  readonly failures: Record<string, number> = {};
  readonly source: Record<string, { rows: number; fingerprint: string; disposition: string }> = {};
  readonly target: Record<string, { rows: number; fingerprint: string }> = {};
  next = false;
  phase = "schema";

  constructor(readonly db: SQL, readonly beforeMedia: ReadonlyMap<string, string>) {}

  fail(table: string, code: string, count = 1) {
    if (!count) return;
    const key = `${table}.${code}`;
    requireCheck(/^[a-z0-9_.-]+$/i.test(key), "unsafe_diagnostic");
    this.failures[key] = (this.failures[key] ?? 0) + count;
  }

  async rows<T>(query: string): Promise<T[]> {
    // An entirely absent preview installation has no preview records. A partial one fails inventory.
    if (!this.next) {
      query = query.replace(/\b(from|join)\s+api\.(\w+)/gi, (_, verb, name) => {
        const fields = sources[`api.${name}`]?.empty;
        requireCheck(fields, "unknown_optional_relation");
        return `${verb} (select ${fields} where false)`;
      });
    }
    return await this.db.unsafe(query);
  }

  async inventory(includeTarget: boolean) {
    type Relation = { name: string; kind: string; columns: string; readable: boolean; secure: boolean };
    const relations: Relation[] = await this.db`
      select n.nspname || '.' || c.relname as name, c.relkind::text as kind,
        string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod)
          || case when a.attnotnull then '!' else '' end, ',' order by a.attname collate "C") as columns,
        has_table_privilege(c.oid, 'select') as readable,
        c.relrowsecurity and not has_table_privilege('anon', c.oid, 'select,insert,update,delete')
          and not has_table_privilege('authenticated', c.oid, 'select,insert,update,delete') as secure
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where n.nspname in ('public','api','app','app_import') and c.relkind in ('r','p','m','v','f')
        and not (n.nspname = 'app' and c.relkind = 'v')
      group by n.nspname,c.oid order by 1`;
    this.next = relations.some(r => r.name.startsWith("api."));
    const expected = new Set(Object.keys(sources).filter(k => this.next || !k.startsWith("api.")));
    if (includeTarget) for (const k of Object.keys(targets)) expected.add(k);

    for (const r of relations) {
      const target = r.name in targets;
      if (!includeTarget && r.name.startsWith("app")) throw new Refusal("capture_after_stage");
      requireCheck(expected.delete(r.name), "unexpected_relation");
      this.phase = r.name;
      const source = sources[r.name];
      const shape = target ? targets[r.name] : (!this.next && source.legacy) || source.shape;
      requireCheck(r.readable && digest(r.columns) === shape, "unreadable_or_changed_class");
      requireCheck(r.kind === (target || source.keys ? "r" : "v"), "relation_kind");
      if (target && !r.secure) this.fail(r.name, "private_grant");
      if (r.kind === "v") {
        this.source[r.name] = { rows: 0, disposition: "derived", fingerprint: shape };
        continue;
      }
      if (!target && !source.outputs?.length) {
        const [count] = await this.rows<{ n: number }>(`select count(*)::int n from ${r.name}`);
        this.source[r.name] = { rows: count.n, disposition: "expire", fingerprint: shape };
        continue;
      }
      const report = await this.fingerprint(r.name);
      if (target) this.target[r.name] = report;
      else this.source[r.name] = { ...report, disposition: "reconcile" };
    }
    requireCheck(!expected.size, "missing_relation");
    for (const table of ["auth.users", "auth.identities"]) {
      this.source[table] = { ...await this.fingerprint(table), disposition: "in_place" };
    }
  }

  private async fingerprint(name: string) {
    const input = name === "auth.users" ? "jsonb_build_array(t.id,t.email,t.phone,t.email_confirmed_at,t.phone_confirmed_at,t.banned_until,t.deleted_at,t.role,t.is_anonymous,t.is_sso_user)"
      : name === "auth.identities" ? "jsonb_build_array(t.id,t.user_id,t.provider,t.provider_id,t.email)"
      : name === "public.guide_revisions" ? "case when t.is_purged then to_jsonb(t)-'body' else to_jsonb(t) end"
      : "to_jsonb(t)";
    const [result] = await this.rows<{ rows: number; fingerprint: string }>(`
      select count(*)::int as rows,
        encode(sha256(convert_to(coalesce(string_agg(d, '' order by d), ''), 'UTF8')), 'hex') as fingerprint
      from (select encode(sha256(convert_to((${input})::text, 'UTF8')), 'hex') d from ${name} t) entries`);
    return { rows: result.rows, fingerprint: result.fingerprint };
  }

  // Join each side on semantic identity. Equal totals must never mask an exchange of values.
  async compare(name: string, keys: string[], expected: string, actual = `select * from app.${name}`) {
    const target = `app.${name}`;
    requireCheck(target in targets && !(name in this.comparisons) && keys.length, "invalid_comparison");
    this.phase = target;
    const key = keys.map(k => 'item.' + identifier(k)).join(',');
    const project = (query: string) => `select jsonb_build_array(${key}) as identity, to_jsonb(item) as fields
      from (${query.trim().replace(/;$/, '')}) item`;
    const [result] = await this.rows<Comparison>(`
      with wanted as (${project(expected)}), observed as (${project(actual)}),
      differences as materialized (
        select w.fields as before, o.fields as after
        from wanted w full join observed o using (identity)
        where w.fields is distinct from o.fields
      )
      select (select count(*)::int from wanted) as expected,
        (select count(*)::int from observed) as actual,
        count(*) filter (where after is null)::int as missing,
        count(*) filter (where before is null)::int as extra,
        count(*) filter (where before is not null and after is not null)::int as changed,
        (select (count(*) - count(distinct identity))::int from wanted) +
        (select (count(*) - count(distinct identity))::int from observed) as duplicate,
        array(select distinct field from differences d
          cross join lateral jsonb_object_keys(d.before || d.after) as f(field)
          where d.before -> field is distinct from d.after -> field order by 1) as fields
      from differences`);
    this.comparisons[name] = result;
    if (result.actual !== this.target[target].rows) this.fail(name, "unexamined_target_rows");
    for (const issue of ["missing", "extra", "duplicate", "changed"] as const)
      this.fail(name, issue, result[issue]);
  }

  finish() {
    for (const name of Object.keys(targets)) {
      if (name.startsWith("app.") && !(name.slice(4) in this.comparisons)) this.fail(name, "omitted");
    }
    return Object.keys(this.failures).length === 0;
  }
}
