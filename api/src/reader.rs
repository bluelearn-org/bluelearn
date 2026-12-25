use axum::{
    Json, Router,
    extract::{Path, Query, State, rejection::JsonRejection},
    routing::{get, put},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, types::Json as DbJson};
use uuid::Uuid;

use crate::{AppState, bouncer::AccountCaller, drafts::Object, error::ApiError};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/reader/guides", get(guides))
        .route("/reader", get(read))
        .route("/reader/{guide}/{revision}", get(status).post(confirm))
        .route("/reader/{guide}/{revision}/vote", put(vote).delete(retract))
}

#[derive(Serialize, sqlx::FromRow)]
struct Listing {
    slug: String,
    variant: String,
    title: String,
    author: String,
    mature: bool,
    is_canonical: bool,
}

#[derive(Serialize, sqlx::FromRow)]
struct CatalogueEntry {
    #[serde(flatten)]
    #[sqlx(flatten)]
    listing: Listing,
    tags: DbJson<Vec<Tag>>,
}

async fn guides(State(state): State<AppState>) -> Result<Json<Vec<CatalogueEntry>>, ApiError> {
    let rows = sqlx::query_as(
        "select e.slug, e.variant, e.title, e.author, 'mature' = any(e.disclaimers) as mature,
                e.is_canonical,
                coalesce(jsonb_agg(jsonb_build_object('slug', s.slug, 'name', s.name) order by s.name)
                         filter (where s.slug is not null), '[]'::jsonb) as tags
           from api.reader_editions e
           left join public.guide_revision_subjects t on t.guide_revision_id = e.revision_id
           left join public.subjects s on s.id = t.subject_id and s.status = 'published'
          group by e.guide_id, e.created_at, e.slug, e.variant, e.title, e.author,
                   e.disclaimers, e.is_canonical
          order by e.created_at desc, e.guide_id",
    )
    .fetch_all(&state.db)
    .await?;

    Ok(Json(rows))
}

#[derive(Deserialize)]
struct Selection {
    slug: String,
    variant: Option<String>,
    guide_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize)]
struct Tag {
    slug: String,
    name: String,
}

#[derive(Serialize, sqlx::FromRow)]
struct Guide {
    #[sqlx(flatten)]
    #[serde(flatten)]
    listing: Listing,
    #[serde(skip)]
    base_id: Uuid,
    guide_id: Uuid,
    revision_id: Uuid,
    summary: Option<String>,
    body: Option<String>,
    created_at: DateTime<Utc>,
    duration_minutes: i32,
    is_official: bool,
    disclaimers: Vec<String>,
    tags: DbJson<Vec<Tag>>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Variant {
    slug: String,
    title: String,
    author: String,
    is_canonical: bool,
    mature: bool,
    up: i64,
    down: i64,
}

#[derive(Serialize, sqlx::FromRow)]
struct Connection {
    slug: String,
    title: String,
    prerequisite: bool,
}

#[derive(Serialize)]
struct Reader {
    guide: Guide,
    variants: Vec<Variant>,
    connections: Vec<Connection>,
}

async fn read(
    State(state): State<AppState>,
    Query(selection): Query<Selection>,
) -> Result<Json<Option<Reader>>, ApiError> {
    let mut conn = state.db.acquire().await?;
    let guide: Option<Guide> = sqlx::query_as(
        "select e.*, 'mature' = any(disclaimers) as mature,
                case when not ('mature' = any(disclaimers)) then r.summary end as summary,
                case when not ('mature' = any(disclaimers)) then r.body end as body,
                case when e.word_count > 0 then greatest(1, (e.word_count + 100) / 200) else 0 end as duration_minutes,
                coalesce((select jsonb_agg(jsonb_build_object('slug', s.slug, 'name', s.name) order by s.name)
                            from public.guide_revision_subjects t join public.subjects s on s.id = t.subject_id
                           where t.guide_revision_id = e.revision_id and s.status = 'published' and s.slug is not null),
                         '[]'::jsonb) as tags
           from api.reader_editions e join public.guide_revisions r on r.id = e.revision_id
          where e.slug = $1 and (case when $2::text is null then e.is_canonical else e.variant = $2 end)
            and ($3::uuid is null or e.guide_id = $3)",
    )
    .bind(selection.slug)
    .bind(selection.variant)
    .bind(selection.guide_id)
    .fetch_optional(&mut *conn)
    .await?;

    // An exact-match query checks whether an external edition also exists
    // here. A mismatch is normal; a missing direct local link is still 404.
    let Some(guide) = guide else {
        return if selection.guide_id.is_some() {
            Ok(Json(None))
        } else {
            Err(ApiError::NotFound)
        };
    };

    let variants = sqlx::query_as(
        "select e.variant as slug, e.title, e.author, e.is_canonical, 'mature' = any(e.disclaimers) as mature,
                coalesce(t.upvotes, 0) as up, coalesce(t.downvotes, 0) as down
           from api.reader_editions e left join public.guide_vote_tallies t on t.guide_id = e.guide_id
          where e.base_id = $1
          order by e.is_canonical desc,
                   public.wilson_lower_bound(coalesce(t.upvotes, 0), coalesce(t.downvotes, 0), 1.96) desc,
                   coalesce(t.upvotes, 0) + coalesce(t.downvotes, 0) desc, e.guide_id",
    )
    .bind(guide.base_id)
    .fetch_all(&mut *conn)
    .await?;
    let connections = sqlx::query_as(
        "select e.slug, e.title, edge.to_guide_base_id = $1 as prerequisite
           from public.guide_edges edge join api.reader_editions e
             on e.base_id = case when edge.to_guide_base_id = $1 then edge.from_guide_base_id else edge.to_guide_base_id end
          where (edge.from_guide_base_id = $1 or edge.to_guide_base_id = $1)
            and edge.edge_type = 'prerequisite' and not edge.is_suspended and e.is_canonical
          order by e.title",
    )
    .bind(guide.base_id)
    .fetch_all(&mut *conn)
    .await?;

    Ok(Json(Some(Reader {
        guide,
        variants,
        connections,
    })))
}

#[derive(Serialize, Deserialize)]
struct Feedback {
    reason: String,
    note: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Vote {
    direction: String,
    reason: Option<String>,
    note: Option<String>,
    updated_at: DateTime<Utc>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Status {
    access: String,
    body: Option<String>,
    summary: Option<String>,
    up: i64,
    down: i64,
    vote: Option<DbJson<Vote>>,
    feedback: Option<DbJson<Vec<Feedback>>>,
}

type Edition = (Uuid, Uuid);

async fn reader_status(
    conn: &mut PgConnection,
    user: Uuid,
    (guide, revision): Edition,
    confirmed: bool,
    include_body: bool,
) -> Result<Json<Status>, ApiError> {
    // Check both disclaimer sets, age, and the current revision in the same
    // snapshot as the body. A public or unconfirmed read never fetches it.
    let result = sqlx::query_as(
        "with target as materialized (
             select guide_id, author_id, revision_id,
                    api.reader_access($1, 'mature' = any(disclaimers), $4) as access
               from api.reader_editions where guide_id = $2 and revision_id = $3
         )
         select e.access,
                case when e.access = 'allowed' and $5 then r.body end as body,
                case when e.access = 'allowed' and $5 then r.summary end as summary,
                coalesce(t.upvotes, 0) as up, coalesce(t.downvotes, 0) as down,
                case when v.voter_id is not null and e.access = 'allowed' then
                  jsonb_build_object('direction', v.direction, 'reason', v.reason, 'note', v.note, 'updated_at', v.updated_at)
                end as vote,
                case when e.author_id = $1 and e.access = 'allowed' then
                  (select jsonb_agg(jsonb_build_object('reason', f.reason, 'note', f.note) order by f.updated_at desc)
                     from public.votes f where f.guide_id = e.guide_id and f.direction = 'down')
                end as feedback
           from target e join public.guide_revisions r on r.id = e.revision_id
           left join public.guide_vote_tallies t on t.guide_id = e.guide_id
           left join public.votes v on v.guide_id = e.guide_id and v.voter_id = $1",
    )
    .bind(user)
    .bind(guide)
    .bind(revision)
    .bind(confirmed)
    .bind(include_body)
    .fetch_optional(conn)
    .await?
    .ok_or(ApiError::Conflict)?;

    Ok(Json(result))
}

async fn status(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(edition): Path<Edition>,
) -> Result<Json<Status>, ApiError> {
    let mut conn = state.db.acquire().await?;
    reader_status(&mut conn, caller.user_id, edition, false, false).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Confirmation {
    confirmed: bool,
}

async fn confirm(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(edition): Path<Edition>,
    input: Result<Json<Object<Confirmation>>, JsonRejection>,
) -> Result<Json<Status>, ApiError> {
    let Json(Object(input)) = input?;

    if !input.confirmed {
        return Err(ApiError::InvalidInput);
    }

    let mut conn = state.db.acquire().await?;
    reader_status(&mut conn, caller.user_id, edition, true, true).await
}

#[derive(Deserialize, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "public.downvote_reason", rename_all = "snake_case")]
enum Reason {
    Unclear,
    FactuallyWrong,
    MissingStep,
    Outdated,
    BrokenLink,
    PrereqGap,
    WrongLevel,
    ScopeCreep,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    expected_updated_at: Option<DateTime<Utc>>,
    #[serde(default)]
    confirmed: bool,
    direction: Option<String>,
    reason: Option<Reason>,
    note: Option<String>,
}

async fn vote(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(edition): Path<Edition>,
    input: Result<Json<Object<Change>>, JsonRejection>,
) -> Result<Json<Status>, ApiError> {
    let Json(Object(mut change)) = input?;

    match change.direction.as_deref() {
        Some("up") if change.reason.is_none() && change.note.is_none() => {}
        Some("down") if change.reason.is_some() => {
            if let Some(note) = change.note.as_deref() {
                let note = note.trim();

                if note.contains('\0') || note.chars().count() > 1000 {
                    return Err(ApiError::InvalidInput);
                }

                change.note = (!note.is_empty()).then(|| note.to_owned());
            }
        }
        _ => return Err(ApiError::InvalidInput),
    }

    save_vote(state, caller.user_id, edition, change).await
}

async fn retract(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(edition): Path<Edition>,
    input: Result<Json<Object<Change>>, JsonRejection>,
) -> Result<Json<Status>, ApiError> {
    let Json(Object(change)) = input?;

    if change.direction.is_some()
        || change.reason.is_some()
        || change.note.is_some()
        || change.expected_updated_at.is_none()
    {
        return Err(ApiError::InvalidInput);
    }

    save_vote(state, caller.user_id, edition, change).await
}

async fn save_vote(
    state: AppState,
    user: Uuid,
    edition @ (guide, revision): Edition,
    change: Change,
) -> Result<Json<Status>, ApiError> {
    let mut tx = state.db.begin().await?;
    // Serialize sibling votes with canonical selection, then recheck access
    // and the caller's version after any wait for a concurrent writer.
    let base_id: Uuid = sqlx::query_scalar(
        "select b.id from public.guides g join public.guide_bases b on b.id = g.guide_base_id
          where g.id = $1 and g.current_revision_id = $2 for update of b, g",
    )
    .bind(guide)
    .bind(revision)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError::Conflict)?;
    let (allowed, current): (bool, Option<DateTime<Utc>>) = sqlx::query_as(
        "select api.reader_access($1, 'mature' = any(e.disclaimers), $4) = 'allowed', v.updated_at
           from api.reader_editions e left join public.votes v on v.guide_id = e.guide_id and v.voter_id = $1
          where e.guide_id = $2 and e.revision_id = $3",
    )
    .bind(user)
    .bind(guide)
    .bind(revision)
    .bind(change.confirmed)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError::Conflict)?;

    if !allowed {
        return Err(ApiError::Forbidden);
    }
    if current != change.expected_updated_at {
        return Err(ApiError::Conflict);
    }

    if let Some(direction) = change.direction {
        sqlx::query(
            "insert into public.votes (voter_id, guide_id, direction, reason, note)
             values ($1, $2, $3::text::public.vote_direction, $4, $5)
             on conflict (voter_id, guide_id) do update
             set direction = excluded.direction, reason = excluded.reason, note = excluded.note",
        )
        .bind(user)
        .bind(guide)
        .bind(direction)
        .bind(change.reason)
        .bind(change.note)
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query("delete from public.votes where voter_id = $1 and guide_id = $2")
            .bind(user)
            .bind(guide)
            .execute(&mut *tx)
            .await?;
    }

    sqlx::query("select public.promote_canonical_guide($1)")
        .bind(base_id)
        .execute(&mut *tx)
        .await?;
    let status = reader_status(&mut tx, user, edition, change.confirmed, false).await?;

    if status.access != "allowed" {
        return Err(ApiError::Forbidden);
    }

    tx.commit().await?;
    Ok(status)
}
