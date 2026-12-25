use axum::{
    Json, Router,
    extract::{Path, Query, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post, put},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::{AppState, bouncer::AccountCaller, drafts::Object, error::ApiError};

// The shared database also contains notifications for retired workflows.
const TYPES: &[&str] = &[
    "guide_upvotes",
    "guide_downvotes",
    "variant_created",
    "variant_edited",
];
const PAGE_SIZE: usize = 20;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/notices", get(list))
        .route("/notices/unread-count", get(unread_count))
        .route("/notices/{id}/read", post(mark_read))
        .route("/notices/read-all", post(mark_all))
        .route("/notices/preferences", get(preferences))
        .route("/notices/preferences/{kind}", put(set_preference))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "lowercase")]
enum Filter {
    #[default]
    All,
    Unread,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct View {
    #[serde(default)]
    filter: Filter,
    category: Option<String>,
    before: Option<DateTime<Utc>>,
    before_id: Option<Uuid>,
}

#[derive(Serialize)]
struct Page {
    notifications: Vec<Notice>,
    has_more: bool,
    unread: i64,
}

#[derive(Serialize, FromRow)]
struct Notice {
    id: Uuid,
    #[serde(rename = "type")]
    kind: String,
    occurred_at: DateTime<Utc>,
    read_at: Option<DateTime<Utc>>,
    actor: Option<String>,
    count: i32,
    title: Option<String>,
    base_slug: Option<String>,
    variant_slug: Option<String>,
    feedback: Option<sqlx::types::Json<Vec<Feedback>>>,
}

#[derive(Serialize, Deserialize)]
struct Feedback {
    reason: Option<String>,
    note: Option<String>,
}

fn category(value: Option<&str>) -> Result<Option<&str>, ApiError> {
    match value {
        None | Some("guide_statuses" | "variant_statuses" | "community_engagement") => Ok(value),
        _ => Err(ApiError::InvalidInput),
    }
}

async fn list(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Query(view): Query<View>,
) -> Result<Json<Page>, ApiError> {
    let category = category(view.category.as_deref())?;

    if view.before.is_some() != view.before_id.is_some() {
        return Err(ApiError::InvalidInput);
    }

    // Resolve only the published guide that produced the event. A stored title
    // can be absent, purged, or no longer visible to the recipient.
    let mut notifications: Vec<Notice> = sqlx::query_as(
        "select n.id, n.type as kind, n.occurred_at, n.read_at, p.username as actor,
                coalesce((n.data->>'total')::int, n.group_count) as count,
                r.title, case when r.id is not null then b.slug end as base_slug,
                case when r.id is not null then g.slug end as variant_slug,
                case when n.type = 'guide_downvotes' then n.data->'feedback' end as feedback
           from (
             select n.* from public.notifications n
               join public.notification_types t on t.type = n.type
              where n.recipient_id = $1 and n.type = any($2)
                and ($3::text is null or t.category::text = $3)
                and (not $4 or n.read_at is null)
                and ($5::timestamptz is null or (n.occurred_at, n.id) < ($5, $6))
              order by n.occurred_at desc, n.id desc limit $7
           ) n
           left join public.profiles p on p.id = n.actor_id and n.type <> 'guide_downvotes'
           left join public.guides g on g.id = case
                when pg_input_is_valid(n.data->>'guide_id', 'uuid') then (n.data->>'guide_id')::uuid end
                and g.status = 'published'
           left join public.guide_bases b on b.id = g.guide_base_id and b.status = 'published'
           left join public.guide_revisions r on r.id = g.current_revision_id and b.id is not null
                and r.guide_id = g.id and r.status = 'submitted' and not r.is_purged
                and (r.author_id = $1 or public.can_read_mature_revision(g.id, r.id)
                     or exists (select from public.account_details a where a.user_id = $1
                                and extract(year from age((now() at time zone 'UTC')::date, a.date_of_birth)) >= 18))
          order by n.occurred_at desc, n.id desc",
    )
    .bind(caller.user_id)
    .bind(TYPES)
    .bind(category)
    .bind(matches!(view.filter, Filter::Unread))
    .bind(view.before)
    .bind(view.before_id)
    .bind(PAGE_SIZE as i64 + 1)
    .fetch_all(&state.db)
    .await?;
    let has_more = notifications.len() > PAGE_SIZE;
    notifications.truncate(PAGE_SIZE);

    Ok(Json(Page {
        notifications,
        has_more,
        unread: count(&state.db, caller.user_id, category).await?,
    }))
}

async fn count(db: &PgPool, user_id: Uuid, category: Option<&str>) -> Result<i64, ApiError> {
    Ok(sqlx::query_scalar(
        "select count(*) from public.notifications n
           join public.notification_types t on t.type = n.type
          where n.recipient_id = $1 and n.type = any($2) and n.read_at is null
            and ($3::text is null or t.category::text = $3)",
    )
    .bind(user_id)
    .bind(TYPES)
    .bind(category)
    .fetch_one(db)
    .await?)
}

#[derive(Serialize)]
struct Unread {
    count: i64,
}

async fn unread_count(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
) -> Result<Json<Unread>, ApiError> {
    Ok(Json(Unread {
        count: count(&state.db, caller.user_id, None).await?,
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    occurred_at: DateTime<Utc>,
}

async fn mark_read(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    input: Result<Json<Object<Read>>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let Json(Object(input)) = input?;
    // A new vote can reopen a group with the same id. Never acknowledge the
    // replacement from a stale tab or overwrite the first read time.
    let updated = sqlx::query(
        "update public.notifications set read_at = now()
          where recipient_id = $1 and type = any($2) and id = $3
            and occurred_at = $4 and read_at is null",
    )
    .bind(caller.user_id)
    .bind(TYPES)
    .bind(id)
    .bind(input.occurred_at)
    .execute(&state.db)
    .await?;

    if updated.rows_affected() == 0 {
        let occurred_at: DateTime<Utc> = sqlx::query_scalar(
            "select occurred_at from public.notifications
              where recipient_id = $1 and type = any($2) and id = $3",
        )
        .bind(caller.user_id)
        .bind(TYPES)
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(ApiError::NotFound)?;

        if occurred_at != input.occurred_at {
            return Err(ApiError::Conflict);
        }
    }

    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadAll {
    category: Option<String>,
    through: DateTime<Utc>,
}

async fn mark_all(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    input: Result<Json<Object<ReadAll>>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let Json(Object(input)) = input?;
    let category = category(input.category.as_deref())?;

    sqlx::query(
        "update public.notifications n set read_at = now()
           from public.notification_types t
          where n.recipient_id = $1 and n.type = any($2) and n.read_at is null
            and n.type = t.type and ($3::text is null or t.category::text = $3)
            and n.occurred_at <= $4",
    )
    .bind(caller.user_id)
    .bind(TYPES)
    .bind(category)
    .bind(input.through)
    .execute(&state.db)
    .await?;

    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, FromRow)]
struct Preference {
    #[serde(rename = "type")]
    kind: String,
    enabled: bool,
}

async fn preferences(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
) -> Result<Json<Vec<Preference>>, ApiError> {
    let rows = sqlx::query_as(
        "select t.type as kind, coalesce(p.enabled, t.default_enabled) as enabled
           from public.notification_types t
           left join public.notification_preferences p
             on p.user_id = $1 and p.type = t.type and p.channel = 'in_app'
          where t.type = any($2) order by array_position($2, t.type)",
    )
    .bind(caller.user_id)
    .bind(TYPES)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(rows))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PreferenceInput {
    enabled: bool,
}

async fn set_preference(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(kind): Path<String>,
    input: Result<Json<Object<PreferenceInput>>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let Json(Object(input)) = input?;

    if !TYPES.contains(&kind.as_str()) {
        return Err(ApiError::InvalidInput);
    }

    sqlx::query(
        "insert into public.notification_preferences (user_id, type, channel, enabled)
         values ($1, $2, 'in_app', $3)
         on conflict (user_id, type, channel) do update set enabled = excluded.enabled",
    )
    .bind(caller.user_id)
    .bind(kind)
    .bind(input.enabled)
    .execute(&state.db)
    .await?;

    Ok(StatusCode::NO_CONTENT)
}
