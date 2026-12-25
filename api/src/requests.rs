use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Transaction, types::Json as DbJson};
use uuid::Uuid;

use crate::{AppState, bouncer::AccountCaller, drafts::Object, error::ApiError};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/requests", get(list).post(create))
        .route("/requests/{id}/resolve", post(resolve))
        .layer(DefaultBodyLimit::max(8192))
}

#[derive(Serialize, sqlx::FromRow)]
struct Request {
    id: Uuid,
    title: String,
    summary: String,
    created_at: DateTime<Utc>,
    username: Option<String>,
    mine: bool,
    resolved_edition_id: Option<Uuid>,
    guide_title: Option<String>,
    objective_title: Option<String>,
    subjects: DbJson<Vec<String>>,
    claim_count: i64,
    answers: DbJson<Vec<Answer>>,
}

#[derive(Deserialize, Serialize)]
struct Answer {
    edition_id: Uuid,
    number: i32,
    title: String,
    username: Option<String>,
    mine: bool,
    published_at: DateTime<Utc>,
}

async fn list(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
) -> Result<Json<Vec<Request>>, ApiError> {
    let requests = sqlx::query_as(
        "select r.id, r.title, r.summary, r.created_at, r.resolved_edition_id,
                r.guide_title, r.objective_title, p.username, coalesce(r.author_id = $1, false) as mine,
                (select count(*) from public.request_claims c where c.todo_id = r.id) as claim_count,
                coalesce((select jsonb_agg(s.name order by s.name) from public.subjects s
                           where s.status = 'published' and s.id in (
                               select subject_id from public.guide_revision_subjects
                                where guide_revision_id = r.guide_revision_id
                               union
                               select subject_id from public.objective_revision_subjects
                                where objective_revision_id = r.objective_revision_id
                           )), '[]') as subjects,
                coalesce((select jsonb_agg(jsonb_build_object(
                                    'edition_id', e.id, 'number', e.number, 'title', e.title,
                                    'username', writer.username, 'mine', coalesce(g.author_id = $1, false),
                                    'published_at', e.published_at
                                ) order by e.published_at desc, e.id)
                            from api.request_answers a
                            join api.community_editions e on e.id = a.edition_id
                            join api.community_guides g on g.id = e.guide_id
                            left join public.profiles writer on writer.id = g.author_id
                           where a.request_id = r.id), '[]') as answers
           from api.request_board r
           left join public.profiles p on p.id = r.author_id
          order by r.created_at desc, r.id",
    )
    .bind(caller.user_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(requests))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewRequest {
    title: String,
    summary: String,
}

#[derive(Serialize)]
struct Created {
    id: Uuid,
}

async fn create(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    input: Result<Json<Object<NewRequest>>, JsonRejection>,
) -> Result<(StatusCode, Json<Created>), ApiError> {
    let Json(Object(input)) = input?;
    let title = input.title.trim();
    let summary = input.summary.trim();

    if title.is_empty()
        || title.chars().count() > 50
        || summary.chars().count() > 500
        || title.contains(['\0', '\n', '\r'])
        || summary.contains('\0')
    {
        return Err(ApiError::InvalidInput);
    }

    let id = sqlx::query_scalar(
        "with new_request as (
             insert into public.requests (title, summary) values ($1, $2) returning id
         )
         insert into api.request_authors (request_id, author_id)
         select id, $3 from new_request returning request_id",
    )
    .bind(title)
    .bind(summary)
    .bind(caller.user_id)
    .fetch_one(&state.db)
    .await?;

    Ok((StatusCode::CREATED, Json(Created { id })))
}

/// Only an explicitly local source can appear in a publication preview. A bare
/// UUID refers to the anonymous catalogue even when the same UUID exists here.
pub async fn answer_target(
    tx: &mut Transaction<'_, Postgres>,
    author_id: Uuid,
    draft_id: Uuid,
) -> Result<Option<(Uuid, String)>, ApiError> {
    let source: Option<String> = sqlx::query_scalar(
        "select d.details #>> '{source,id}' from api.draft_details d
           join public.guide_revisions rev on rev.id = d.revision_id
          where d.revision_id = $1 and rev.author_id = $2 and rev.status = 'draft'
            and d.details #>> '{source,kind}' = 'request'",
    )
    .bind(draft_id)
    .bind(author_id)
    .fetch_optional(&mut **tx)
    .await?;

    let Some(raw) = source
        .as_deref()
        .and_then(|value| value.strip_prefix("local-"))
    else {
        return Ok(None);
    };
    let Ok(id) = Uuid::parse_str(raw) else {
        return Ok(None);
    };

    if !raw.eq(id.hyphenated().encode_lower(&mut Uuid::encode_buffer())) {
        return Ok(None);
    }

    // Resolve takes the same row lock. Read the selection in a fresh snapshot
    // after any concurrent resolution has committed.
    sqlx::query("select id from public.requests where id = $1 for update")
        .bind(id)
        .execute(&mut **tx)
        .await?;

    Ok(sqlx::query_as(
        "select id, title from api.request_board where id = $1 and resolved_edition_id is null",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?)
}

/// Called only for a confirmed answer, in the transaction that publishes it.
/// Pin the edition now: the author can later change or remove the source draft.
pub async fn answer(
    tx: &mut Transaction<'_, Postgres>,
    author_id: Uuid,
    edition_id: Uuid,
) -> Result<(), ApiError> {
    let inserted = sqlx::query(
        "insert into api.request_answers (request_id, edition_id)
         select r.id, e.id from api.community_editions e
           join api.community_guides g on g.id = e.guide_id
           join api.draft_details d on d.revision_id = g.draft_id
           join api.request_board r on 'local-' || r.id::text = d.details #>> '{source,id}'
          where e.id = $1 and g.author_id = $2 and d.details #>> '{source,kind}' = 'request'
            and r.resolved_edition_id is null",
    )
    .bind(edition_id)
    .bind(author_id)
    .execute(&mut **tx)
    .await?;

    if inserted.rows_affected() != 1 {
        return Err(ApiError::Conflict);
    }

    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    edition_id: Uuid,
}

async fn resolve(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    input: Result<Json<Object<Selection>>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let Json(Object(selection)) = input?;
    let mut tx = state.db.begin().await?;

    sqlx::query(
        "select r.id from public.requests r
           join api.request_authors a on a.request_id = r.id
          where r.id = $1 and a.author_id = $2 for update of r",
    )
    .bind(id)
    .bind(caller.user_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError::NotFound)?;

    let updated = sqlx::query(
        "update api.request_authors a set resolved_edition_id = $3
          where a.request_id = $1 and a.author_id = $2 and a.resolved_edition_id is null
            and exists (select from api.request_board r where r.id = a.request_id)
            and exists (select from api.request_answers ans
                         where ans.request_id = a.request_id and ans.edition_id = $3)",
    )
    .bind(id)
    .bind(caller.user_id)
    .bind(selection.edition_id)
    .execute(&mut *tx)
    .await?;

    if updated.rows_affected() != 1 {
        return Err(ApiError::Conflict);
    }

    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
