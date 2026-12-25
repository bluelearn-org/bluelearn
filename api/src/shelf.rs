use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Query, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, put},
};
use serde::{Deserialize, Serialize};
use sqlx::types::Json as Stored;
use uuid::Uuid;

use crate::{AppState, bouncer::AccountCaller, drafts::Object, error::ApiError};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/shelf", get(read).put(save).delete(unsave))
        .route("/shelf/history", put(visit).delete(forget))
        .route("/shelf/preference", put(preference))
        .layer(DefaultBodyLimit::max(16 * 1024))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Scope {
    catalogue: Catalogue,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Catalogue {
    Live,
    Seeded,
}

impl Scope {
    fn name(&self) -> &'static str {
        match self.catalogue {
            Catalogue::Live => "live",
            Catalogue::Seeded => "seeded",
        }
    }
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Guide,
    Map,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Work {
    kind: Kind,
    slug: String,
    title: String,
    author: Option<String>,
    variant: Option<String>,
    local: Option<String>,
    edition: Option<Uuid>,
    path: Option<String>,
    node: Option<String>,
    focus: Option<String>,
    view: Option<String>,
    route: Option<String>,
    planet: Option<String>,
    island: Option<String>,
}

impl Work {
    fn validate(&self) -> Result<(), ApiError> {
        let slug = |value: &str| {
            (1..=256).contains(&value.len())
                && value
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        };
        let label = |value: &str| {
            !value.trim().is_empty()
                && value.chars().count() <= 500
                && !value.chars().any(char::is_control)
        };

        if !slug(&self.slug)
            || !label(&self.title)
            || !self.author.as_deref().is_none_or(label)
            || !self.variant.as_deref().is_none_or(slug)
            || !self.path.as_deref().is_none_or(slug)
            || !self.route.as_deref().is_none_or(slug)
            || !self.planet.as_deref().is_none_or(label)
            || !self.island.as_deref().is_none_or(label)
            || (self.island.is_some() && self.planet.is_none())
            || (self.planet.is_some() && (self.kind != Kind::Map || self.slug != "world"))
            || !self.node.as_deref().is_none_or(label)
            || !matches!(self.focus.as_deref(), None | Some("1"))
            || !matches!(self.view.as_deref(), None | Some("list" | "overview"))
            || !matches!(self.local.as_deref(), None | Some("1"))
            || (self.kind == Kind::Map && self.local.is_some())
            || (self.local.is_some() && self.variant.is_none() && self.edition.is_none())
            || self.edition.is_some_and(|id| {
                self.local.is_none() || self.variant.is_some() || self.slug != id.to_string()
            })
        {
            return Err(ApiError::InvalidInput);
        }

        Ok(())
    }
}

type Body<T> = Result<Json<Object<T>>, JsonRejection>;

#[derive(Serialize)]
struct Entry {
    id: i64,
    item: Work,
    at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Shelf {
    saved: Vec<Entry>,
    history: Vec<Entry>,
    remember_history: bool,
    epoch: i64,
    version: i64,
}

async fn read(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Query(scope): Query<Scope>,
) -> Result<Json<Shelf>, ApiError> {
    // The clear token must describe exactly the history the reader sees.
    let mut tx = state.db.begin().await?;
    sqlx::query("set transaction isolation level repeatable read, read only")
        .execute(&mut *tx)
        .await?;
    let (remember_history, epoch, version) = sqlx::query_as::<_, (bool, i64, i64)>(
        "select enabled, epoch, version from api.reading_preferences
         where user_id = $1 and catalogue = $2",
    )
    .bind(caller.user_id)
    .bind(scope.name())
    .fetch_optional(&mut *tx)
    .await?
    .unwrap_or_default();
    let rows = sqlx::query_as::<_, (bool, i64, Stored<Work>, i64)>(
        "select recent, id, work, floor(extract(epoch from recorded_at) * 1000)::bigint
         from api.shelf_items where user_id = $1 and catalogue = $2
         order by recent, recorded_at desc, id desc",
    )
    .bind(caller.user_id)
    .bind(scope.name())
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;

    let mut shelf = Shelf {
        saved: Vec::new(),
        history: Vec::new(),
        remember_history,
        epoch,
        version,
    };
    for (recent, id, Stored(item), at) in rows {
        let entries = if recent {
            &mut shelf.history
        } else {
            &mut shelf.saved
        };
        entries.push(Entry { id, item, at });
    }

    Ok(Json(shelf))
}

async fn save(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Query(scope): Query<Scope>,
    input: Body<Work>,
) -> Result<Json<i64>, ApiError> {
    let Json(Object(work)) = input?;
    work.validate()?;

    let id = sqlx::query_scalar::<_, i64>(
        "insert into api.shelf_items (user_id, catalogue, recent, work)
         values ($1, $2, false, $3) on conflict do nothing returning id",
    )
    .bind(caller.user_id)
    .bind(scope.name())
    .bind(Stored(work))
    .fetch_optional(&state.db)
    .await?
    .ok_or(ApiError::Conflict)?;

    Ok(Json(id))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Bookmark {
    id: i64,
}

async fn unsave(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Query(scope): Query<Scope>,
    input: Body<Bookmark>,
) -> Result<StatusCode, ApiError> {
    let Json(Object(bookmark)) = input?;
    let result = sqlx::query(
        "delete from api.shelf_items where user_id = $1 and catalogue = $2 and not recent and id = $3",
    )
    .bind(caller.user_id)
    .bind(scope.name())
    .bind(bookmark.id)
    .execute(&state.db)
    .await?;

    if result.rows_affected() != 1 {
        return Err(ApiError::Conflict);
    }

    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Preference {
    enabled: bool,
    epoch: i64,
}

async fn preference(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Query(scope): Query<Scope>,
    input: Body<Preference>,
) -> Result<Json<i64>, ApiError> {
    let Json(Object(change)) = input?;
    let updated = sqlx::query_scalar::<_, i64>(
        "insert into api.reading_preferences as p (user_id, catalogue, enabled, epoch)
         select $1, $2, $3, 1 where $4::bigint = 0 or exists (
           select 1 from api.reading_preferences where user_id = $1 and catalogue = $2
         )
         on conflict (user_id, catalogue) do update
           set enabled = excluded.enabled, epoch = p.epoch + 1
           where p.epoch = $4
         returning epoch",
    )
    .bind(caller.user_id)
    .bind(scope.name())
    .bind(change.enabled)
    .bind(change.epoch)
    .fetch_optional(&state.db)
    .await?
    .ok_or(ApiError::Conflict)?;

    Ok(Json(updated))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Visit {
    epoch: i64,
    item: Object<Work>,
}

async fn visit(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Query(scope): Query<Scope>,
    input: Body<Visit>,
) -> Result<StatusCode, ApiError> {
    let Json(Object(Visit {
        epoch,
        item: Object(item),
    })) = input?;

    if item.kind != Kind::Guide {
        return Err(ApiError::InvalidInput);
    }

    item.validate()?;

    let mut tx = state.db.begin().await?;
    let updated = sqlx::query(
        "update api.reading_preferences set version = version + 1
         where user_id = $1 and catalogue = $2 and enabled and epoch = $3",
    )
    .bind(caller.user_id)
    .bind(scope.name())
    .bind(epoch)
    .execute(&mut *tx)
    .await?;

    if updated.rows_affected() != 1 {
        return Err(ApiError::Conflict);
    }

    sqlx::query(
        "insert into api.shelf_items (user_id, catalogue, recent, work)
         values ($1, $2, true, $3)
         on conflict (user_id, catalogue, recent, work_key) do update
         set recorded_at = excluded.recorded_at, work = excluded.work",
    )
    .bind(caller.user_id)
    .bind(scope.name())
    .bind(Stored(item))
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "delete from api.shelf_items where id in (
           select id from api.shelf_items where user_id = $1 and catalogue = $2 and recent
           order by recorded_at desc, id desc offset 100
         )",
    )
    .bind(caller.user_id)
    .bind(scope.name())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
enum Forget {
    Clear { version: i64 },
    Remove { version: i64, id: i64 },
}

async fn forget(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Query(scope): Query<Scope>,
    input: Body<Forget>,
) -> Result<Json<(i64, i64)>, ApiError> {
    let Json(Object(change)) = input?;
    let (version, id) = match change {
        Forget::Clear { version } => (version, None),
        Forget::Remove { version, id } => (version, Some(id)),
    };
    let mut tx = state.db.begin().await?;
    let next = sqlx::query_as::<_, (i64, i64)>(
        "update api.reading_preferences set version = version + 1, epoch = epoch + 1
         where user_id = $1 and catalogue = $2 and version = $3 returning version, epoch",
    )
    .bind(caller.user_id)
    .bind(scope.name())
    .bind(version)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError::Conflict)?;
    let result = sqlx::query(
        "delete from api.shelf_items where user_id = $1 and catalogue = $2 and recent
         and ($3::bigint is null or id = $3)",
    )
    .bind(caller.user_id)
    .bind(scope.name())
    .bind(id)
    .execute(&mut *tx)
    .await?;

    if result.rows_affected() == 0 {
        return Err(ApiError::Conflict);
    }

    tx.commit().await?;

    Ok(Json(next))
}
