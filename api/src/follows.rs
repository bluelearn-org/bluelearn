use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, put},
};
use serde::Serialize;
use uuid::Uuid;

use crate::{AppState, bouncer::AccountCaller, error::ApiError};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/follows", get(list))
        .route("/follows/{slug}", put(follow).delete(unfollow))
}

#[derive(Serialize, sqlx::FromRow)]
struct Subject {
    slug: String,
    name: String,
    following: bool,
}

// The public catalogue and the account database can have different subjects.
async fn list(
    State(state): State<AppState>,
    AccountCaller(caller): AccountCaller,
) -> Result<Json<Vec<Subject>>, ApiError> {
    let subjects = sqlx::query_as(
        "select s.slug, s.name, f.user_id is not null as following
           from public.subjects s
           left join public.subject_follows f on f.subject_id = s.id and f.user_id = $1
          where s.status = 'published' and s.slug is not null
          order by lower(s.name), s.slug",
    )
    .bind(caller.user_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(subjects))
}

async fn follow(
    State(state): State<AppState>,
    AccountCaller(caller): AccountCaller,
    Path(slug): Path<String>,
) -> Result<StatusCode, ApiError> {
    set_follow(&state, caller.user_id, &slug, true).await
}

async fn unfollow(
    State(state): State<AppState>,
    AccountCaller(caller): AccountCaller,
    Path(slug): Path<String>,
) -> Result<StatusCode, ApiError> {
    set_follow(&state, caller.user_id, &slug, false).await
}

async fn set_follow(
    state: &AppState,
    user_id: Uuid,
    slug: &str,
    following: bool,
) -> Result<StatusCode, ApiError> {
    let mut tx = state.db.begin().await?;
    let subject_id: Uuid = sqlx::query_scalar(
        "select id from public.subjects where slug = $1 and status = 'published' for share",
    )
    .bind(slug)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError::NotFound)?;

    let query = if following {
        "insert into public.subject_follows (user_id, subject_id)
         values ($1, $2) on conflict (user_id, subject_id) do nothing"
    } else {
        "delete from public.subject_follows where user_id = $1 and subject_id = $2"
    };
    sqlx::query(query)
        .bind(user_id)
        .bind(subject_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}
