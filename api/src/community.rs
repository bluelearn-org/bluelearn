use std::collections::{BTreeMap, BTreeSet};

use axum::{
    Json, Router,
    extract::{Path, Query, State, rejection::JsonRejection},
    http::{StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use pulldown_cmark::{BrokenLink, CowStr, Event, LinkType, Options, Parser, Tag, TagEnd, html};
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Transaction, types::Json as DbJson};
use uuid::Uuid;

use crate::{
    AppState,
    bouncer::{self, AccountCaller, Caller},
    drafts::Object,
    error::ApiError,
    requests,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/community", get(list))
        .route("/community/{edition}", get(read))
        .route("/community/{edition}/verify", post(verify))
        .route("/community/drafts/{id}/preview", post(preview))
        .route("/community/drafts/{id}/publish", post(publish))
}

#[derive(Deserialize)]
struct Filter {
    author: Option<String>,
    page: Option<u32>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Summary {
    id: Uuid,
    number: i32,
    title: String,
    author: Option<String>,
    summary: String,
    subjects: Vec<String>,
    published_at: DateTime<Utc>,
    verified_at: Option<DateTime<Utc>>,
}

#[derive(Serialize)]
struct Page {
    guides: Vec<Summary>,
    more: bool,
}

async fn list(
    State(state): State<AppState>,
    Query(filter): Query<Filter>,
) -> Result<Json<Page>, ApiError> {
    const PAGE: usize = 24;
    let offset = i64::from(filter.page.unwrap_or(1).saturating_sub(1)) * PAGE as i64;
    let mut guides = sqlx::query_as::<_, Summary>(
        "select e.id, e.number, e.title, p.username as author, e.summary, e.subjects,
                e.published_at, e.verified_at
           from api.community_guides g
           left join public.profiles p on p.id = g.author_id
           cross join lateral (
              select id, number, title, summary, subjects, published_at, verified_at
                from api.community_editions where guide_id = g.id order by number desc limit 1
           ) e
          where $1::text is null or lower(p.username) = lower($1)
          order by e.published_at desc, e.id limit $2 offset $3",
    )
    .bind(filter.author)
    .bind(PAGE as i64 + 1)
    .bind(offset)
    .fetch_all(&state.db)
    .await?;
    let more = guides.len() > PAGE;
    guides.truncate(PAGE);

    Ok(Json(Page { guides, more }))
}

type Images = BTreeMap<String, String>;

#[derive(Serialize, sqlx::FromRow)]
struct Article {
    title: String,
    author: Option<String>,
    summary: String,
    subjects: Vec<String>,
    html: String,
    images: DbJson<Images>,
}

#[derive(Serialize, Deserialize)]
struct Edition {
    id: Uuid,
    number: i32,
    published_at: DateTime<Utc>,
    verified_at: Option<DateTime<Utc>>,
}

#[derive(Serialize, sqlx::FromRow)]
struct Reader {
    #[sqlx(flatten)]
    article: Article,
    history: DbJson<Vec<Edition>>,
}

async fn read(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Reader>, ApiError> {
    let reader = sqlx::query_as(
        "select e.title, p.username as author, e.summary, e.subjects, e.html, e.images,
                (select jsonb_agg(jsonb_build_object('id', h.id, 'number', h.number,
                         'published_at', h.published_at, 'verified_at', h.verified_at)
                         order by h.number desc)
                   from api.community_editions h where h.guide_id = g.id) as history
           from api.community_editions e
           join api.community_guides g on g.id = e.guide_id
           left join public.profiles p on p.id = g.author_id
          where e.id = $1",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(ApiError::NotFound)?;

    Ok(Json(reader))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Check {
    expected_updated_at: String,
}

#[derive(Serialize)]
struct AlreadyPublished {
    published: Uuid,
}

#[derive(Serialize)]
struct Preview {
    article: Article,
    number: i32,
    previous_edition: Option<Uuid>,
    request: Option<(Uuid, String)>,
    confirmation: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Publish {
    expected_updated_at: String,
    confirmation: Uuid,
    public_for_all: bool,
}

#[derive(Serialize)]
struct Published {
    id: Uuid,
}

struct Selection {
    article: Article,
    request: Option<(Uuid, String)>,
    updated_at: DateTime<Utc>,
    guide: Option<Uuid>,
    number: i32,
    previous_edition: Option<Uuid>,
    published: Option<Uuid>,
}

async fn preview(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    input: Result<Json<Object<Check>>, JsonRejection>,
) -> Result<Response, ApiError> {
    let Json(Object(input)) = input?;
    let mut tx = state.db.begin().await?;
    let selection = select(&mut tx, &caller, id, &input.expected_updated_at).await?;

    if let Some(published) = selection.published {
        return Ok(Json(AlreadyPublished { published }).into_response());
    }

    let confirmation = sqlx::query_scalar(
        "insert into api.community_previews
            (draft_id, source_updated_at, author_id, username, request_id, request_title)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (draft_id) do update set
            confirmation = excluded.confirmation, expires_at = excluded.expires_at,
            source_updated_at = excluded.source_updated_at, author_id = excluded.author_id,
            username = excluded.username, request_id = excluded.request_id,
            request_title = excluded.request_title
         returning confirmation",
    )
    .bind(id)
    .bind(selection.updated_at)
    .bind(caller.user_id)
    .bind(&selection.article.author)
    .bind(selection.request.as_ref().map(|r| r.0))
    .bind(selection.request.as_ref().map(|r| &r.1))
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(Preview {
        article: selection.article,
        number: selection.number,
        previous_edition: selection.previous_edition,
        request: selection.request,
        confirmation,
    })
    .into_response())
}

async fn publish(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    input: Result<Json<Object<Publish>>, JsonRejection>,
) -> Result<Json<Published>, ApiError> {
    let Json(Object(input)) = input?;

    if !input.public_for_all {
        return Err(ApiError::InvalidInput);
    }

    let mut tx = state.db.begin().await?;
    let selection = select(&mut tx, &caller, id, &input.expected_updated_at).await?;

    if let Some(id) = selection.published {
        return Ok(Json(Published { id }));
    }

    let article = selection.article;
    let consumed = sqlx::query(
        "delete from api.community_previews where draft_id = $1 and confirmation = $2
            and source_updated_at = $3 and author_id = $4 and username = $5
            and request_id is not distinct from $6 and request_title is not distinct from $7
            and expires_at > now()",
    )
    .bind(id)
    .bind(input.confirmation)
    .bind(selection.updated_at)
    .bind(caller.user_id)
    .bind(&article.author)
    .bind(selection.request.as_ref().map(|r| r.0))
    .bind(selection.request.as_ref().map(|r| &r.1))
    .execute(&mut *tx)
    .await?;

    if consumed.rows_affected() == 0 {
        return Err(ApiError::Conflict);
    }

    let guide = match selection.guide {
        Some(guide) => guide,
        None => sqlx::query_scalar(
            "insert into api.community_guides (draft_id, author_id) values ($1, $2) returning id",
        )
        .bind(id)
        .bind(caller.user_id)
        .fetch_one(&mut *tx)
        .await?,
    };
    let edition = sqlx::query_scalar(
        "insert into api.community_editions
            (guide_id, number, source_updated_at, title, summary, subjects, html, images)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning id",
    )
    .bind(guide)
    .bind(selection.number)
    .bind(selection.updated_at)
    .bind(article.title)
    .bind(article.summary)
    .bind(article.subjects)
    .bind(article.html)
    .bind(article.images)
    .fetch_one(&mut *tx)
    .await?;

    if selection.request.is_some() {
        requests::answer(&mut tx, caller.user_id, edition).await?;
    }

    tx.commit().await?;

    Ok(Json(Published { id: edition }))
}

#[derive(sqlx::FromRow)]
struct Manuscript {
    title: String,
    summary: String,
    body: String,
    subjects: Vec<String>,
    images: DbJson<Images>,
    username: String,
    updated_at: DateTime<Utc>,
    guide: Option<Uuid>,
    number: i32,
    previous_edition: Option<Uuid>,
    published: Option<Uuid>,
}

// All draft and detail edits take this same lock and advance updated_at. Never
// project source, placement, or a whole details document into a publication.
async fn select(
    tx: &mut Transaction<'_, Postgres>,
    caller: &Caller,
    id: Uuid,
    expected: &str,
) -> Result<Selection, ApiError> {
    bouncer::lock_draft(tx, caller, id, Some(expected)).await?;
    let draft = sqlx::query_as::<_, Manuscript>(
        "select coalesce(r.title, '') as title, coalesce(r.summary, '') as summary,
                coalesce(r.body, '') as body, r.updated_at, p.username,
                array(select t->>'name' from jsonb_array_elements(d.details->'tags') t) as subjects,
                coalesce(d.details->'images', '{}'::jsonb) as images, g.id as guide,
                coalesce(e.number, 0) + 1 as number, e.id as previous_edition,
                case when e.source_updated_at = r.updated_at then e.id end as published
           from public.guide_revisions r join public.profiles p on p.id = r.author_id
           left join api.draft_details d on d.revision_id = r.id
           left join api.community_guides g on g.draft_id = r.id
           left join lateral (
               select id, number, source_updated_at from api.community_editions
                where guide_id = g.id order by number desc limit 1
           ) e on true
          where r.id = $1 and not r.is_purged and (g.id is null or g.author_id = r.author_id)
            and not exists (select 1 from public.guide_revision_disclaimers where guide_revision_id = r.id)
          for share of p",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ApiError::InvalidInput)?;

    if draft.title.trim().is_empty() || draft.body.trim().is_empty() {
        return Err(ApiError::InvalidInput);
    }

    let (html, images, references) = render(&draft.body, draft.images.0)?;

    if !references.is_empty() {
        let found: i64 =
            sqlx::query_scalar("select count(*) from api.community_editions where id = any($1)")
                .bind(&references)
                .fetch_one(&mut **tx)
                .await?;

        if found != references.len() as i64 {
            return Err(ApiError::InvalidInput);
        }
    }

    let request = requests::answer_target(tx, caller.user_id, id).await?;

    Ok(Selection {
        article: Article {
            title: draft.title,
            author: Some(draft.username),
            summary: draft.summary,
            subjects: draft.subjects,
            html,
            images: DbJson(images),
        },
        request,
        updated_at: draft.updated_at,
        guide: draft.guide,
        number: draft.number,
        previous_edition: draft.previous_edition,
        published: draft.published,
    })
}

// Render the disclosure once per request. Hidden Markdown definitions and
// attachments referenced only in code examples must never reach the reader.
fn render(body: &str, mut images: Images) -> Result<(String, Images, Vec<Uuid>), ApiError> {
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_MATH;
    let parser = Parser::new_with_broken_link_callback(body, options, Some(resolve_image));
    let mut invalid = false;
    let mut inside_image = false;
    let mut used = BTreeSet::new();
    let mut references = BTreeSet::new();
    let mut html = String::new();
    let events = parser.take_while(|event| {
        match event {
            Event::Html(_) | Event::InlineHtml(_) => invalid = true,
            Event::Start(Tag::Link { dest_url, .. }) => {
                invalid = inside_image || !public_link(dest_url, &mut references);
            }
            Event::Start(Tag::Image { dest_url, .. }) => {
                invalid = inside_image || !images.contains_key(dest_url.as_ref());
                inside_image = true;
                used.insert(dest_url.to_string());
            }
            Event::End(TagEnd::Image) => inside_image = false,
            _ => {}
        }

        !invalid
    });
    html::push_html(&mut html, events);

    if invalid || html.trim().is_empty() {
        return Err(ApiError::InvalidInput);
    }

    images.retain(|key, _| used.contains(key));

    Ok((html, images, references.into_iter().collect()))
}

fn resolve_image<'a>(link: BrokenLink<'a>) -> Option<(CowStr<'a>, CowStr<'a>)> {
    if link.reference.starts_with("image-") {
        return Some((link.reference, "".into()));
    }

    // Ordinary bracketed prose is not a missing reference. An explicit
    // [label][target] without a definition must fail the public link check.
    (link.link_type != LinkType::Shortcut).then(|| ("".into(), "".into()))
}

fn public_link(address: &str, editions: &mut BTreeSet<Uuid>) -> bool {
    if let Some(value) = address.strip_prefix("/community/?edition=") {
        let Ok(id) = Uuid::parse_str(value) else {
            return false;
        };
        editions.insert(id);

        return true;
    }
    if let Some(query) = address.strip_prefix("/guide/?id=") {
        let (slug, variant) = query
            .split_once("&variant=")
            .map_or((query, None), |(slug, variant)| (slug, Some(variant)));
        let valid = |s: &str| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        };

        return valid(slug) && variant.is_none_or(valid);
    }

    let Ok(url) = address.parse::<Uri>() else {
        return false;
    };
    let path = url.path();

    matches!(url.scheme_str(), Some("http" | "https"))
        && url.authority().is_some_and(|a| !a.as_str().contains('@'))
        && !address.contains('\\')
        && !path.split('/').any(|segment| {
            matches!(
                segment,
                "account"
                    | "drafts"
                    | "check"
                    | "write"
                    | "maps"
                    | "settings"
                    | "library"
                    | "history"
                    | "notifications"
            )
        })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Verification {
    standards_checked: bool,
}

async fn verify(
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    input: Result<Json<Object<Verification>>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let Json(Object(input)) = input?;

    if !caller.has_role("verifier") {
        return Err(ApiError::Forbidden);
    }
    if !input.standards_checked {
        return Err(ApiError::InvalidInput);
    }

    let mut tx = state.db.begin().await?;
    let (author, verified): (Option<Uuid>, bool) = sqlx::query_as(
        "select g.author_id, e.verified_at is not null
           from api.community_editions e join api.community_guides g on g.id = e.guide_id
          where e.id = $1 for update of e",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError::NotFound)?;

    if author == Some(caller.user_id) {
        return Err(ApiError::Forbidden);
    }
    if verified {
        return Err(ApiError::Conflict);
    }

    let result = sqlx::query(
        "update api.community_editions set verified_by = $2, verified_at = now()
          where id = $1 and exists (
             select 1 from public.user_roles where user_id = $2 and role = 'verifier' for share
          )",
    )
    .bind(id)
    .bind(caller.user_id)
    .execute(&mut *tx)
    .await?;

    if result.rows_affected() == 0 {
        return Err(ApiError::Forbidden);
    }

    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}
