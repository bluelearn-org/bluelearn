use std::collections::HashSet;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::get,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, types::JsonValue};
use uuid::Uuid;

use crate::{AppState, bouncer::AccountCaller, drafts::Object, error::ApiError};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/boards", get(list).post(create))
        .route("/boards/{id}", get(read).patch(update).delete(remove))
        .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
}

#[derive(Serialize, sqlx::FromRow)]
struct Summary {
    id: Uuid,
    name: String,
    count: i32,
    version: i32,
    updated_at: DateTime<Utc>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Record {
    id: Uuid,
    name: String,
    version: i32,
    board: JsonValue,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Create {
    name: String,
    board: Object<Board>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
    version: i32,
    name: Option<String>,
    board: Option<Object<Board>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Remove {
    version: i32,
}

async fn list(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
) -> Result<Json<Vec<Summary>>, ApiError> {
    Ok(Json(
        sqlx::query_as(
            "select id, name, jsonb_array_length(board->'nodes') as count, version, updated_at
           from api.boards where owner_id = $1 order by updated_at desc, id",
        )
        .bind(caller.user_id)
        .fetch_all(&state.db)
        .await?,
    ))
}

async fn read(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Record>, ApiError> {
    sqlx::query_as(
        "select id, name, version, board from api.boards where id = $1 and owner_id = $2",
    )
    .bind(id)
    .bind(caller.user_id)
    .fetch_optional(&state.db)
    .await?
    .map(Json)
    .ok_or(ApiError::NotFound)
}

async fn create(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    input: Result<Json<Object<Create>>, JsonRejection>,
) -> Result<(StatusCode, Json<Summary>), ApiError> {
    let Json(Object(input)) = input?;
    validate_name(&input.name)?;
    let mut tx = state.db.begin().await?;
    input.board.0.validate(&mut tx, caller.user_id).await?;

    let summary = sqlx::query_as(
        "insert into api.boards (owner_id, name, board) values ($1, $2, $3)
         returning id, name, jsonb_array_length(board->'nodes') as count, version, updated_at",
    )
    .bind(caller.user_id)
    .bind(input.name.trim())
    .bind(sqlx::types::Json(input.board))
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(summary)))
}

async fn lock_board(
    conn: &mut PgConnection,
    owner: Uuid,
    id: Uuid,
    version: i32,
) -> Result<(), ApiError> {
    let current: i32 = sqlx::query_scalar(
        "select version from api.boards where id = $1 and owner_id = $2 for update",
    )
    .bind(id)
    .bind(owner)
    .fetch_optional(conn)
    .await?
    .ok_or(ApiError::NotFound)?;

    if version != current {
        return Err(ApiError::Conflict);
    }

    Ok(())
}

async fn update(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    input: Result<Json<Object<Update>>, JsonRejection>,
) -> Result<Json<Summary>, ApiError> {
    let Json(Object(input)) = input?;

    if let Some(name) = &input.name {
        validate_name(name)?;
    } else if input.board.is_none() {
        return Err(ApiError::InvalidInput);
    }

    let mut tx = state.db.begin().await?;
    lock_board(&mut tx, caller.user_id, id, input.version).await?;

    if let Some(Object(board)) = &input.board {
        board.validate(&mut tx, caller.user_id).await?;
    }

    let updated = sqlx::query_as(
        "update api.boards set name = coalesce($3, name), board = coalesce($4, board),
                version = version + 1, updated_at = clock_timestamp()
          where id = $1 and owner_id = $2
          returning id, name, jsonb_array_length(board->'nodes') as count, version, updated_at",
    )
    .bind(id)
    .bind(caller.user_id)
    .bind(input.name.as_deref().map(str::trim))
    .bind(input.board.map(sqlx::types::Json))
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(updated))
}

async fn remove(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    input: Result<Json<Object<Remove>>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let Json(Object(input)) = input?;
    let mut tx = state.db.begin().await?;
    lock_board(&mut tx, caller.user_id, id, input.version).await?;
    sqlx::query("delete from api.boards where id = $1 and owner_id = $2")
        .bind(id)
        .bind(caller.user_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}

fn validate_name(name: &str) -> Result<(), ApiError> {
    if name.trim().is_empty() || !text(name, 100) {
        return Err(ApiError::InvalidInput);
    }

    Ok(())
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Board {
    nodes: Vec<JsonValue>,
    links: Vec<Object<Link>>,
    #[serde(default)]
    islands: Vec<Object<Island>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    active: Option<u64>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Island {
    id: String,
    title: String,
    hue: f64,
    x: f64,
    y: f64,
    folded: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Link {
    from: u64,
    to: u64,
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    label: Option<String>,
}

impl Board {
    async fn validate(&self, conn: &mut PgConnection, owner: Uuid) -> Result<(), ApiError> {
        if self.nodes.len() > 2000 || self.links.len() > 5000 || self.islands.len() > 1000 {
            return Err(ApiError::InvalidInput);
        }

        let mut frames = HashSet::new();
        for Object(frame) in &self.islands {
            if !identifier(&frame.id)
                || !frames.insert(frame.id.as_str())
                || !text(&frame.title, 100)
                || frame.title.trim().is_empty()
                || !coordinate(frame.x)
                || !coordinate(frame.y)
                || !frame.hue.is_finite()
            {
                return Err(ApiError::InvalidInput);
            }
        }

        let mut ids = HashSet::new();
        let mut drafts = Vec::new();
        for node in &self.nodes {
            let id = node["id"].as_u64().ok_or(ApiError::InvalidInput)?;

            if id >= 9_007_199_254_740_991
                || !ids.insert(id)
                || frames.contains(id.to_string().as_str())
                || !node["x"].as_f64().is_some_and(coordinate)
                || !node["y"].as_f64().is_some_and(coordinate)
                || !(node["hue"].is_null() || node["hue"].is_number())
                || !(node["islandId"].is_null()
                    || node["islandId"]
                        .as_str()
                        .is_some_and(|key| frames.contains(key)))
                || !valid_card(node)
            {
                return Err(ApiError::InvalidInput);
            }

            if let Some(key) = node.get("accountDraftId") {
                let key = key.as_str().and_then(|s| s.parse::<Uuid>().ok());
                drafts.push(key.ok_or(ApiError::InvalidInput)?);
            }
        }

        if self.active.is_some_and(|id| !ids.contains(&id))
            || self.links.iter().any(|Object(link)| {
                link.from == link.to
                    || !ids.contains(&link.from)
                    || !ids.contains(&link.to)
                    || !matches!(link.kind.as_str(), "order" | "related")
                    || link.label.as_deref().is_some_and(|label| !text(label, 60))
            })
        {
            return Err(ApiError::InvalidInput);
        }

        if !drafts.is_empty() {
            let owned: Vec<Uuid> = sqlx::query_scalar(
                "select id from public.guide_revisions
                  where author_id = $1 and status = 'draft' and id = any($2) for share",
            )
            .bind(owner)
            .bind(&drafts)
            .fetch_all(conn)
            .await?;

            if owned.len() != drafts.len() {
                return Err(ApiError::InvalidInput);
            }
        }

        Ok(())
    }
}

fn coordinate(n: f64) -> bool {
    n.abs() <= 10_000_000.0
}

fn text(s: &str, max: usize) -> bool {
    !s.contains('\0') && s.chars().count() <= max
}

fn identifier(s: &str) -> bool {
    (1..=256).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn web_link(s: &str) -> bool {
    let Some((scheme, tail)) = s.split_once("://") else {
        return false;
    };
    let host = tail.split(['/', '?', '#']).next().unwrap_or_default();

    (scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
        && !host.is_empty()
        && !host.contains('@')
        && !s.contains(['\\', '\0'])
        && !s.contains(char::is_whitespace)
        && s.len() <= 8192
}

// Keep the schema closed by kind. In particular a draft marker cannot carry a
// device ID, a cached title or the source text of a different draft.
fn valid_card(node: &JsonValue) -> bool {
    let Some(fields) = node.as_object() else {
        return false;
    };
    let allowed = |keys: &[&str]| {
        fields.keys().all(|key| {
            matches!(key.as_str(), "id" | "kind" | "x" | "y" | "islandId" | "hue")
                || keys.contains(&key.as_str())
        })
    };
    let string = |key: &str, max| node[key].as_str().is_some_and(|s| text(s, max));

    match node["kind"].as_str() {
        Some("note" | "question") => {
            allowed(&["text", "requestId"])
                && string("text", 100_000)
                && node["text"].as_str().is_some_and(|s| !s.trim().is_empty())
                && node
                    .get("requestId")
                    .is_none_or(|id| id.as_str().is_some_and(identifier))
        }
        Some("draft") => allowed(&["accountDraftId"]),
        Some("guide" | "map") => {
            let context = [
                "slug", "variant", "path", "node", "focus", "view", "route", "planet", "island",
                "local", "edition",
            ];
            fields.keys().all(|key| match key.as_str() {
                "id" | "kind" | "x" | "y" | "islandId" | "hue" => true,
                "title" => string(key, 1000),
                "author" => string(key, 256),
                "summary" => string(key, 10_000),
                _ => context.contains(&key.as_str()) && string(key, 256),
            }) && node["slug"].as_str().is_some_and(identifier)
                && node["title"].is_string()
        }
        Some("link" | "document" | "video") => {
            allowed(&["url", "text"])
                && node["url"].as_str().is_some_and(web_link)
                && string("text", 100_000)
        }
        _ => false,
    }
}
