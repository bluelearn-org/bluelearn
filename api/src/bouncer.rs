//! Authenticate the session and bind account requests to the identity the
//! browser displayed. Each resource then checks permissions in its queries.

use axum::{
    extract::{FromRequestParts, Request},
    http::{
        HeaderMap, HeaderValue,
        header::{CACHE_CONTROL, COOKIE},
        request::Parts,
    },
    middleware::Next,
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, SecondsFormat, Utc};
use sha2::{Digest, Sha256};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{
    AppState,
    drafts::{Draft, DraftSummary},
    error::ApiError,
};

pub const SESSION_COOKIE: &str = "bl_session";
const SESSION_TTL_SECS: i64 = 14 * 24 * 60 * 60;

pub async fn private_request(request: Request, next: Next) -> Response {
    let mut response = if !request.method().is_safe()
        && single_header(request.headers(), "x-bluelearn") != Some("1")
    {
        ApiError::MissingWriteHeader.into_response()
    } else {
        next.run(request).await
    };
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn single_header<'a>(headers: &'a HeaderMap, name: &'static str) -> Option<&'a str> {
    let mut values = headers.get_all(name).into_iter();
    let value = values.next()?.to_str().ok()?;

    values.next().is_none().then_some(value)
}

/// A signed-in, unsuspended user, with the roles they hold right now.
pub struct Caller {
    pub user_id: Uuid,
    pub roles: Vec<String>,
}

impl Caller {
    pub fn has_role(&self, role: &str) -> bool {
        self.roles.iter().any(|r| r == role)
    }
}

/// Session, account and suspension state in one read. `user_statuses` is the
/// only source of suspension. Every account gets its row at sign-up
/// (`public.handle_new_user`), so a missing row is an anomaly and counts as
/// suspended: the check fails closed.
const CALLER_SQL: &str = "
select s.user_id,
       coalesce(st.status <> 'active', true) as suspended,
       array(select r.role::text from public.user_roles r
              where r.user_id = s.user_id order by r.role::text) as roles
  from api.sessions s
  join auth.users u on u.id = s.user_id
  left join public.user_statuses st on st.user_id = s.user_id
 where s.token_hash = $1
   and s.revoked_at is null
   and s.expires_at > now()
   and u.deleted_at is null
   and u.email_confirmed_at is not null
   and (u.banned_until is null or u.banned_until <= now())";

impl FromRequestParts<AppState> for Caller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let hash = session_hash(&parts.headers).ok_or(ApiError::Unauthorized)?;
        let row: Option<(Uuid, bool, Vec<String>)> = sqlx::query_as(CALLER_SQL)
            .bind(&hash[..])
            .fetch_optional(&state.db)
            .await?;
        match row {
            None => Err(ApiError::Unauthorized),
            Some((_, true, _)) => Err(ApiError::Suspended),
            Some((user_id, false, roles)) => Ok(Caller { user_id, roles }),
        }
    }
}

/// Another tab can change the session cookie while this tab is editing.
pub struct AccountCaller(pub Caller);

impl FromRequestParts<AppState> for AccountCaller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let caller = Caller::from_request_parts(parts, state).await?;
        let expected = single_header(&parts.headers, "x-bluelearn-user")
            .and_then(|value| value.parse::<Uuid>().ok());

        if expected != Some(caller.user_id) {
            return Err(ApiError::Unauthorized);
        }

        Ok(Self(caller))
    }
}

/// Checks email and password against `auth.users` and opens a session.
/// Returns the raw token for the cookie; only its hash is stored.
pub async fn sign_in(state: &AppState, email: &str, password: &str) -> Result<String, ApiError> {
    let row: Option<(Uuid, Option<String>, bool)> = sqlx::query_as(
        "select id, encrypted_password,
                email_confirmed_at is not null and deleted_at is null
                and (banned_until is null or banned_until <= now())
           from auth.users
          where email = lower($1) and is_sso_user = false",
    )
    .bind(email)
    .fetch_optional(&state.db)
    .await?;

    // Unknown emails still pay for one bcrypt check, so timing does not
    // tell them apart from a wrong password.
    let (hash, account) = match row {
        Some((id, Some(hash), allowed)) if !hash.is_empty() => (hash, Some((id, allowed))),
        _ => (state.dummy_hash.to_string(), None),
    };
    let password = password.to_owned();
    let (matches, hash) = tokio::task::spawn_blocking(move || {
        let matches = password.len() <= 72 && bcrypt::verify(password, &hash).unwrap_or(false);

        (matches, hash)
    })
    .await
    .map_err(|_| ApiError::Internal)?;
    let user_id = match account {
        Some((id, true)) if matches => id,
        _ => return Err(ApiError::BadCredentials),
    };

    let mut token = [0u8; 32];
    getrandom::fill(&mut token).map_err(|_| ApiError::Internal)?;
    // Serialize with credential changes. A password checked before a reset must
    // not open a fresh session after the reset has revoked the previous ones.
    let mut tx = state.db.begin().await?;
    let active: Option<bool> = sqlx::query_scalar(
        "select st.status = 'active'
           from auth.users u join public.user_statuses st on st.user_id = u.id
          where u.id = $1 and u.email = lower($2) and u.encrypted_password = $3
            and u.email_confirmed_at is not null and u.deleted_at is null
            and (u.banned_until is null or u.banned_until <= now())
          for share of u, st",
    )
    .bind(user_id)
    .bind(email)
    .bind(hash)
    .fetch_optional(&mut *tx)
    .await?;

    match active {
        None => return Err(ApiError::BadCredentials),
        Some(false) => return Err(ApiError::Suspended),
        Some(true) => {}
    }

    sqlx::query(
        "insert into api.sessions (token_hash, user_id, expires_at)
         values ($1, $2, now() + make_interval(secs => $3))",
    )
    .bind(&Sha256::digest(token)[..])
    .bind(user_id)
    .bind(SESSION_TTL_SECS as f64)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(URL_SAFE_NO_PAD.encode(token))
}

/// Revokes the session named by the cookie, if any. Suspended users may
/// always sign out, so this does not go through [`Caller`].
pub async fn sign_out(state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
    if let Some(hash) = session_hash(headers) {
        sqlx::query(
            "update api.sessions set revoked_at = now()
              where token_hash = $1 and revoked_at is null",
        )
        .bind(&hash[..])
        .execute(&state.db)
        .await?;
    }
    Ok(())
}

pub fn session_cookie(token: &str, secure: bool) -> String {
    cookie(token, SESSION_TTL_SECS, secure)
}

pub fn cleared_cookie(secure: bool) -> String {
    cookie("", 0, secure)
}

fn cookie(value: &str, max_age: i64, secure: bool) -> String {
    let secure = if secure { "; Secure" } else { "" };
    format!("{SESSION_COOKIE}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure}")
}

/// SHA-256 of the session token in the request cookie. A value that does not
/// decode to exactly 32 bytes cannot be one of ours.
pub(crate) fn session_hash(headers: &HeaderMap) -> Option<[u8; 32]> {
    let value = headers
        .get_all(COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|h| h.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find_map(|(name, value)| (name == SESSION_COOKIE).then_some(value))?;
    let token: [u8; 32] = URL_SAFE_NO_PAD.decode(value).ok()?.try_into().ok()?;
    Some(Sha256::digest(token).into())
}

pub async fn own_drafts(
    conn: &mut PgConnection,
    caller: &Caller,
) -> Result<Vec<DraftSummary>, ApiError> {
    Ok(sqlx::query_as(
        "select id, title, updated_at from public.guide_revisions
          where author_id = $1 and status = 'draft'
          order by updated_at desc, id",
    )
    .bind(caller.user_id)
    .fetch_all(conn)
    .await?)
}

/// A stale selection cancels the entire batch. Never cascade from a guide
/// or a base: they can hold published work and other authors’ explanations.
pub async fn delete_drafts(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    caller: &Caller,
    ids: &[Uuid],
    versions: &[DateTime<Utc>],
) -> Result<(), ApiError> {
    let deleted = sqlx::query(
        "delete from public.guide_revisions r
         using unnest($1::uuid[], $2::timestamptz[]) as picked(id, version)
         where r.id = picked.id and r.author_id = $3
           and r.status = 'draft' and r.updated_at = picked.version",
    )
    .bind(ids)
    .bind(versions)
    .bind(caller.user_id)
    .execute(&mut **tx)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(db) if db.is_foreign_key_violation() => ApiError::Conflict,
        _ => error.into(),
    })?;

    if deleted.rows_affected() != ids.len() as u64 {
        return Err(ApiError::StaleDraft);
    }

    Ok(())
}

pub async fn draft(conn: &mut PgConnection, caller: &Caller, id: Uuid) -> Result<Draft, ApiError> {
    sqlx::query_as(
        "select r.id, r.guide_id, g.guide_base_id, r.title, r.summary, r.body,
                r.status::text as status, r.created_at, r.updated_at,
                coalesce(d.details, '{}'::jsonb) as details
           from public.guide_revisions r
           join public.guides g on g.id = r.guide_id
           left join api.draft_details d on d.revision_id = r.id
          where r.id = $1 and r.author_id = $2 and r.status = 'draft'",
    )
    .bind(id)
    .bind(caller.user_id)
    .fetch_optional(conn)
    .await?
    .ok_or(ApiError::NotFound)
}

/// Hold the revision lock through both writes. The touch_updated_at trigger
/// uses transaction time, so a successful edit must also advance that clock.
pub async fn lock_draft(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    caller: &Caller,
    id: Uuid,
    expected: Option<&str>,
) -> Result<(), ApiError> {
    let (is_draft, updated_at, advances): (bool, DateTime<Utc>, bool) = sqlx::query_as(
        "select status = 'draft', updated_at, now() > updated_at
           from public.guide_revisions
          where id = $1 and author_id = $2 for update",
    )
    .bind(id)
    .bind(caller.user_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ApiError::NotFound)?;

    if !is_draft {
        return Err(ApiError::NotDraft);
    }
    if !advances
        || expected
            != Some(
                updated_at
                    .to_rfc3339_opts(SecondsFormat::AutoSi, true)
                    .as_str(),
            )
    {
        return Err(ApiError::StaleDraft);
    }

    Ok(())
}
