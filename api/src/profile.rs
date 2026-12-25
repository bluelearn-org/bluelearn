use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Query, State, rejection::JsonRejection},
    routing::get,
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use uuid::Uuid;

use crate::{AppState, bouncer::AccountCaller, drafts::Object, error::ApiError};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/profile", get(read_profile).patch(update_profile))
        .route("/profile/activity", get(activity))
        .route(
            "/profile/date-of-birth",
            get(read_birth_date).patch(update_birth_date),
        )
        .layer(DefaultBodyLimit::max(8192))
}

pub fn valid_username(name: &str) -> bool {
    (3..=30).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

#[derive(Serialize, sqlx::FromRow)]
struct Profile {
    username: String,
    display_name: Option<String>,
    bio: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Serialize)]
struct AccountProfile {
    profile: Profile,
    roles: Vec<String>,
    stats: Stats,
}

#[derive(Serialize, sqlx::FromRow)]
struct Stats {
    community_guides: i64,
    contributions: i64,
    verifications: i64,
    upvotes: i64,
    downvotes: i64,
}

async fn read_profile(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
) -> Result<Json<AccountProfile>, ApiError> {
    let profile = sqlx::query_as(
        "select username, display_name, bio, created_at, updated_at
           from public.profiles where id = $1",
    )
    .bind(caller.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(ApiError::NotFound)?;

    let stats = sqlx::query_as(
        "select publications.community_guides,
                publications.editions
                  + (select count(*) from public.guide_revisions
                      where author_id = $1 and approved_at is not null and not is_purged)
                  + (select count(*) from public.objective_revisions
                      where author_id = $1 and status = 'published') as contributions,
                (select count(*) from api.community_editions where verified_by = $1) as verifications,
                votes.upvotes, votes.downvotes
           from (
             select count(distinct e.guide_id) as community_guides, count(*) as editions
               from api.community_editions e join api.community_guides g on g.id = e.guide_id
              where g.author_id = $1
           ) publications cross join (
             select count(*) filter (where v.direction = 'up') as upvotes,
                    count(*) filter (where v.direction = 'down') as downvotes
               from public.votes v join public.guides g on g.id = v.guide_id
              where g.author_id = $1
           ) votes",
    )
    .bind(caller.user_id)
    .fetch_one(&state.db)
    .await?;

    Ok(Json(AccountProfile {
        profile,
        roles: caller.roles,
        stats,
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProfileEdit {
    expected_updated_at: DateTime<Utc>,
    #[serde(default, deserialize_with = "provided")]
    username: Option<String>,
    #[serde(default, deserialize_with = "provided")]
    display_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "provided")]
    bio: Option<Option<String>>,
}

// An omitted field stays unchanged. Explicit null clears a nullable field.
fn provided<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
    input: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(input).map(Some)
}

fn valid_text(value: Option<&str>, limit: usize) -> bool {
    value.is_none_or(|s| !s.contains('\0') && s.encode_utf16().count() <= limit)
}

async fn update_profile(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    body: Result<Json<Object<ProfileEdit>>, JsonRejection>,
) -> Result<Json<Profile>, ApiError> {
    let Json(Object(edit)) = body?;
    let name = edit.display_name.as_ref().and_then(|s| s.as_deref());
    let bio = edit.bio.as_ref().and_then(|s| s.as_deref());

    if (edit.username.is_none() && edit.display_name.is_none() && edit.bio.is_none())
        || edit.username.as_deref().is_some_and(|s| !valid_username(s))
        || !valid_text(name, 50)
        || !valid_text(bio, 500)
    {
        return Err(ApiError::InvalidInput);
    }

    let profile = sqlx::query_as(
        "update public.profiles
            set username = coalesce($3, username),
                display_name = case when $4 then nullif($5, '') else display_name end,
                bio = case when $6 then nullif($7, '') else bio end
          where id = $1 and updated_at = $2 and now() > updated_at
          returning username, display_name, bio, created_at, updated_at",
    )
    .bind(caller.user_id)
    .bind(edit.expected_updated_at)
    .bind(edit.username)
    .bind(edit.display_name.is_some())
    .bind(name)
    .bind(edit.bio.is_some())
    .bind(bio)
    .fetch_optional(&state.db)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(db) if db.is_unique_violation() => ApiError::Conflict,
        _ => error.into(),
    })?
    .ok_or(ApiError::Stale)?;

    Ok(Json(profile))
}

// Keep the private date out of profile and activity responses, even for the owner.
#[derive(Default, Serialize, sqlx::FromRow)]
struct BirthDate {
    date_of_birth: Option<NaiveDate>,
    updated_at: Option<DateTime<Utc>>,
}

async fn read_birth_date(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
) -> Result<Json<BirthDate>, ApiError> {
    let date = sqlx::query_as::<_, BirthDate>(
        "select date_of_birth, updated_at from public.account_details where user_id = $1",
    )
    .bind(caller.user_id)
    .fetch_optional(&state.db)
    .await?
    .unwrap_or_default();

    Ok(Json(date))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BirthDateEdit {
    #[serde(deserialize_with = "Option::deserialize")]
    date_of_birth: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    expected_updated_at: Option<DateTime<Utc>>,
}

fn parse_date(value: &str) -> Result<NaiveDate, ApiError> {
    if value.len() != 10 || value.starts_with("0000") {
        return Err(ApiError::InvalidInput);
    }

    if !value.bytes().enumerate().all(|(i, byte)| match i {
        4 | 7 => byte == b'-',
        _ => byte.is_ascii_digit(),
    }) {
        return Err(ApiError::InvalidInput);
    }

    NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| ApiError::InvalidInput)
}

async fn update_birth_date(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    body: Result<Json<Object<BirthDateEdit>>, JsonRejection>,
) -> Result<Json<BirthDate>, ApiError> {
    let Json(Object(edit)) = body?;
    let birth = edit.date_of_birth.as_deref().map(parse_date).transpose()?;
    let result = match edit.expected_updated_at {
        None => {
            sqlx::query_as(
                "insert into public.account_details (user_id, date_of_birth) values ($1, $2)
             on conflict (user_id) do nothing returning date_of_birth, updated_at",
            )
            .bind(caller.user_id)
            .bind(birth)
            .fetch_optional(&state.db)
            .await
        }
        Some(expected) => {
            sqlx::query_as(
                "update public.account_details set date_of_birth = $2
              where user_id = $1 and updated_at = $3 and now() > updated_at
              returning date_of_birth, updated_at",
            )
            .bind(caller.user_id)
            .bind(birth)
            .bind(expected)
            .fetch_optional(&state.db)
            .await
        }
    };

    let date = result
        .map_err(|error| match &error {
            sqlx::Error::Database(db) if db.constraint() == Some("date_of_birth_not_future") => {
                ApiError::InvalidInput
            }
            _ => error.into(),
        })?
        .ok_or(ApiError::Stale)?;

    Ok(Json(date))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Cursor {
    before: Option<DateTime<Utc>>,
    id: Option<Uuid>,
    kind: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Activity {
    at: DateTime<Utc>,
    id: Uuid,
    kind: String,
    title: Option<String>,
    status: String,
    base_slug: Option<String>,
    variant: Option<String>,
}

#[derive(Serialize)]
struct ActivityPage {
    items: Vec<Activity>,
    more: bool,
}

async fn activity(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Query(cursor): Query<Cursor>,
) -> Result<Json<ActivityPage>, ApiError> {
    if cursor.before.is_some() != cursor.id.is_some()
        || cursor.before.is_some() != cursor.kind.is_some()
    {
        return Err(ApiError::InvalidInput);
    }

    let mut items = sqlx::query_as(
        "select * from (
            select coalesce(r.approved_at, r.updated_at) as at, r.id, 'guide' as kind, r.title,
                   case when r.approved_at is not null then 'published' else r.status::text end as status,
                   case when g.current_revision_id = r.id and g.status = 'published'
                             and b.status = 'published' then b.slug end as base_slug,
                   g.slug as variant
              from public.guide_revisions r
              join public.guides g on g.id = r.guide_id
              join public.guide_bases b on b.id = g.guide_base_id
             where r.author_id = $1 and not r.is_purged
            union all
            select coalesce(published_at, updated_at), id, 'objective', title, status::text, null, null
              from public.objective_revisions where author_id = $1
            union all
            select updated_at, id, 'map', name, 'private', null, null
              from api.boards where owner_id = $1
            union all
            select e.published_at, e.id, 'edition', e.title,
                   case when e.verified_at is null then 'published' else 'verified' end, null, null
              from api.community_editions e join api.community_guides g on g.id = e.guide_id
             where g.author_id = $1
            union all
            select verified_at, id, 'verification', title, 'verified', null, null
              from api.community_editions where verified_by = $1 and verified_at is not null
        ) as activity
        where $2::timestamptz is null or (at, id, kind) < ($2, $3, $4)
        order by at desc, id desc, kind desc limit 21",
    )
    .bind(caller.user_id)
    .bind(cursor.before)
    .bind(cursor.id)
    .bind(cursor.kind)
    .fetch_all(&state.db)
    .await?;

    let more = items.len() > 20;
    items.truncate(20);

    Ok(Json(ActivityPage { items, more }))
}
