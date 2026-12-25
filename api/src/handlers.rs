use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode, header::SET_COOKIE},
    response::IntoResponse,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    AppState,
    bouncer::{self, AccountCaller, Caller},
    drafts::{Draft, DraftInput, DraftSummary, Object},
    error::ApiError,
};

#[derive(Deserialize)]
pub struct SignIn {
    email: String,
    password: String,
}

pub async fn sign_in(
    State(state): State<AppState>,
    input: Result<Json<SignIn>, JsonRejection>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input?;
    let token = bouncer::sign_in(&state, &input.email, &input.password).await?;
    Ok((
        StatusCode::NO_CONTENT,
        [(
            SET_COOKIE,
            bouncer::session_cookie(&token, state.cookie_secure),
        )],
    ))
}

pub async fn sign_out(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    bouncer::sign_out(&state, &headers).await?;
    Ok((
        StatusCode::NO_CONTENT,
        [(SET_COOKIE, bouncer::cleared_cookie(state.cookie_secure))],
    ))
}

#[derive(Serialize)]
pub struct Me {
    id: Uuid,
    username: String,
    display_name: Option<String>,
    email_confirmed: bool,
    roles: Vec<String>,
}

pub async fn me(caller: Caller, State(state): State<AppState>) -> Result<Json<Me>, ApiError> {
    let (username, display_name, email_confirmed): (String, Option<String>, bool) = sqlx::query_as(
        "select p.username, p.display_name, u.email_confirmed_at is not null
               from public.profiles p join auth.users u on u.id = p.id
              where p.id = $1",
    )
    .bind(caller.user_id)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(Me {
        id: caller.user_id,
        username,
        display_name,
        email_confirmed,
        roles: caller.roles,
    }))
}

pub async fn list_drafts(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
) -> Result<Json<Vec<DraftSummary>>, ApiError> {
    let mut conn = state.db.acquire().await?;
    Ok(Json(bouncer::own_drafts(&mut conn, &caller).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DraftSelection {
    id: Uuid,
    updated_at: chrono::DateTime<chrono::Utc>,
}

pub async fn delete_drafts(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    input: Result<Json<Vec<Object<DraftSelection>>>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let Json(selection) = input?;

    if !(1..=100).contains(&selection.len()) {
        return Err(ApiError::InvalidInput);
    }

    let (ids, versions): (Vec<_>, Vec<_>) = selection
        .into_iter()
        .map(|Object(item)| (item.id, item.updated_at))
        .unzip();
    let mut tx = state.db.begin().await?;

    bouncer::delete_drafts(&mut tx, &caller, &ids, &versions).await?;
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}

/// Creates a guide base, its first guide and a draft revision, the same three
/// rows the `public.create_guide` database function writes.
pub async fn create_draft(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    input: Result<Json<Object<DraftInput>>, JsonRejection>,
) -> Result<(StatusCode, Json<Draft>), ApiError> {
    let Json(Object(input)) = input?;
    input.validate()?;

    if input.expected_updated_at.is_some() {
        return Err(ApiError::InvalidDraft);
    }

    let mut tx = state.db.begin().await?;
    let (base_id,): (Uuid,) = sqlx::query_as(
        "insert into public.guide_bases (knowledge_type, status, is_official)
         values ('theoretical', 'draft', $1) returning id",
    )
    .bind(caller.has_role("official"))
    .fetch_one(&mut *tx)
    .await?;
    let (guide_id,): (Uuid,) = sqlx::query_as(
        "insert into public.guides (guide_base_id, author_id, status)
         values ($1, $2, 'draft') returning id",
    )
    .bind(base_id)
    .bind(caller.user_id)
    .fetch_one(&mut *tx)
    .await?;
    let (id,): (Uuid,) = sqlx::query_as(
        "insert into public.guide_revisions (guide_id, title, summary, body, author_id, status)
         values ($1, nullif($2, ''), nullif($3, ''), nullif($4, ''), $5, 'draft') returning id",
    )
    .bind(guide_id)
    .bind(input.title)
    .bind(input.summary)
    .bind(input.body)
    .bind(caller.user_id)
    .fetch_one(&mut *tx)
    .await?;

    if let Some(Object(details)) = input.details {
        details.save(&mut tx, id).await?;
    }

    let draft = bouncer::draft(&mut tx, &caller, id).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(draft)))
}

pub async fn read_draft(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Draft>, ApiError> {
    let mut conn = state.db.acquire().await?;
    Ok(Json(bouncer::draft(&mut conn, &caller, id).await?))
}

pub async fn update_draft(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    input: Result<Json<Object<DraftInput>>, JsonRejection>,
) -> Result<Json<Draft>, ApiError> {
    let Json(Object(input)) = input?;
    input.validate()?;
    let mut tx = state.db.begin().await?;
    bouncer::lock_draft(&mut tx, &caller, id, input.expected_updated_at.as_deref()).await?;
    sqlx::query(
        "update public.guide_revisions
            set title   = case when $2 then nullif($3, '') else title end,
                summary = case when $4 then nullif($5, '') else summary end,
                body    = case when $6 then nullif($7, '') else body end
          where id = $1",
    )
    .bind(id)
    .bind(input.title.is_some())
    .bind(input.title)
    .bind(input.summary.is_some())
    .bind(input.summary)
    .bind(input.body.is_some())
    .bind(input.body)
    .execute(&mut *tx)
    .await?;

    if let Some(Object(details)) = input.details {
        details.save(&mut tx, id).await?;
    }

    let draft = bouncer::draft(&mut tx, &caller, id).await?;
    tx.commit().await?;
    Ok(Json(draft))
}
