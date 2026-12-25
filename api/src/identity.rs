//! GoTrue confirms email ownership and changes credentials. Its temporary
//! grants never become browser sessions; only /session signs a user in.

use std::{
    env,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    time::Duration,
};

use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{DefaultBodyLimit, FromRequestParts, State, rejection::JsonRejection},
    http::{HeaderMap, Method, Request, StatusCode, header, request::Parts},
    response::IntoResponse,
    routing::{get, post},
};
use hyper::client::conn::http1;
use hyper_util::rt::TokioIo;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{Postgres, Transaction};
use tokio::{net::TcpStream, time::timeout};
use url::Url;
use uuid::Uuid;

use crate::{
    AppState,
    bouncer::{self, AccountCaller},
    error::ApiError,
    profile::valid_username,
};

type Input<T> = Result<Json<T>, JsonRejection>;
type Lock = Transaction<'static, Postgres>;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/identity/signup", post(signup))
        .route("/identity/resend", post(resend))
        .route("/identity/verify", post(verify))
        .route("/identity/recover", post(recover))
        .route("/identity/reset", post(reset))
        .route("/identity/security", get(security))
        .route("/identity/email", post(change_email))
        .route("/identity/confirm-email", post(confirm_email))
        .route("/identity/password", post(change_password))
        .route("/identity/delete", post(delete_account))
        .layer(DefaultBodyLimit::max(8192))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Signup {
    email: String,
    username: String,
    password: String,
    accepted_policies: bool,
}

async fn signup(
    auth: Auth,
    State(state): State<AppState>,
    input: Input<Signup>,
) -> Result<StatusCode, ApiError> {
    let Json(input) = input?;
    let email = address(&input.email)?;
    password_policy(&input.password)?;

    if !input.accepted_policies || !valid_username(&input.username) {
        return Err(ApiError::InvalidInput);
    }

    let taken = || {
        sqlx::query_scalar::<_, bool>(
            "select exists(select 1 from public.profiles where lower(username) = lower($1))",
        )
        .bind(&input.username)
        .fetch_one(&state.db)
    };

    if taken().await? {
        return Err(ApiError::Conflict);
    }

    let data = json!({"email": email, "password": input.password,
        "data": {"username": input.username, "accepted_policies": true}});
    let result = auth.post("/signup", data).await;

    if matches!(result, Err(ApiError::Internal)) && taken().await? {
        return Err(ApiError::Conflict);
    }
    result?;

    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Email {
    email: String,
}

async fn resend(auth: Auth, input: Input<Email>) -> Result<StatusCode, ApiError> {
    let Json(input) = input?;
    auth.post(
        "/resend",
        json!({"email": address(&input.email)?, "type": "signup"}),
    )
    .await?;

    Ok(StatusCode::NO_CONTENT)
}

async fn recover(auth: Auth, input: Input<Email>) -> Result<StatusCode, ApiError> {
    let Json(input) = input?;
    auth.post("/recover", json!({"email": address(&input.email)?}))
        .await?;

    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reset {
    email: String,
    link: String,
    password: String,
}

// Someone else can sign up with a person's address first. The link proves who
// holds the mailbox, and that person sets the password.
async fn verify(
    auth: Auth,
    State(state): State<AppState>,
    input: Input<Reset>,
) -> Result<StatusCode, ApiError> {
    let Json(input) = input?;
    password_policy(&input.password)?;
    let (_lock, grant) = auth
        .verify(&state, &input.email, &input.link, "signup")
        .await?;

    // Auth refuses a password that is already the right one.
    match auth
        .update(&grant, json!({"password": input.password}), true)
        .await
    {
        Ok(()) | Err(ApiError::Conflict) => Ok(StatusCode::NO_CONTENT),
        Err(error) => Err(error),
    }
}

async fn reset(
    auth: Auth,
    State(state): State<AppState>,
    input: Input<Reset>,
) -> Result<StatusCode, ApiError> {
    let Json(input) = input?;
    password_policy(&input.password)?;
    let (_lock, grant) = auth
        .verify(&state, &input.email, &input.link, "recovery")
        .await?;
    auth.update(&grant, json!({"password": input.password}), true)
        .await?;

    Ok(StatusCode::NO_CONTENT)
}

#[derive(sqlx::FromRow, Serialize)]
struct Security {
    email: String,
    pending_email: Option<String>,
}

async fn security(
    _: Auth,
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
) -> Result<Json<Security>, ApiError> {
    Ok(Json(sqlx::query_as(
        "select email, case when email_change_sent_at is not null then nullif(email_change, '') end as pending_email
           from auth.users where id = $1",
    ).bind(caller.user_id).fetch_optional(&state.db).await?.ok_or(ApiError::Unauthorized)?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ChangeEmail {
    current_password: String,
    email: String,
}

async fn change_email(
    auth: Auth,
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    headers: HeaderMap,
    input: Input<ChangeEmail>,
) -> Result<StatusCode, ApiError> {
    let Json(input) = input?;
    let email = address(&input.email)?;
    let (_lock, current) = lock_current(&state, &headers, caller.user_id).await?;

    if current.eq_ignore_ascii_case(email) {
        return Err(ApiError::InvalidInput);
    }

    let grant = auth
        .reauthenticate(&current, &input.current_password, caller.user_id)
        .await?;
    auth.update(&grant, json!({"email": email}), false).await?;

    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ConfirmEmail {
    link: String,
}

async fn confirm_email(
    auth: Auth,
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    headers: HeaderMap,
    input: Input<ConfirmEmail>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input?;
    let hash = auth.mail_hash(&input.link, "email_change")?;
    let (mut lock, _) = lock_current(&state, &headers, caller.user_id).await?;
    let own_link: bool = sqlx::query_scalar(
        "select exists(select 1 from auth.users where id = $1
            and $2 in (email_change_token_current, email_change_token_new))",
    )
    .bind(caller.user_id)
    .bind(&hash)
    .fetch_one(&mut *lock)
    .await?;

    if !own_link {
        return Err(ApiError::InvalidInput);
    }

    let response = auth
        .post(
            "/verify",
            json!({"token_hash": hash, "type": "email_change"}),
        )
        .await?;

    // Secure email change accepts one link from each address, in either order.
    if response.get("access_token").is_none() && response.get("msg").is_some() {
        return Ok(Json(json!({"confirmed": false})).into_response());
    }

    auth.logout(grant_token(&response, caller.user_id)?, true)
        .await;

    Ok((
        [(
            header::SET_COOKIE,
            bouncer::cleared_cookie(state.cookie_secure),
        )],
        Json(json!({"confirmed": true})),
    )
        .into_response())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ChangePassword {
    current_password: String,
    password: String,
}

async fn change_password(
    auth: Auth,
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    headers: HeaderMap,
    input: Input<ChangePassword>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input?;
    password_policy(&input.password)?;
    let (_lock, email) = lock_current(&state, &headers, caller.user_id).await?;
    let grant = auth
        .reauthenticate(&email, &input.current_password, caller.user_id)
        .await?;
    auth.update(
        &grant,
        json!({"password": input.password, "current_password": input.current_password}),
        true,
    )
    .await?;

    Ok(signed_out(state.cookie_secure))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteAccount {
    current_password: String,
    confirmation: String,
}

async fn delete_account(
    auth: Auth,
    AccountCaller(caller): AccountCaller,
    State(state): State<AppState>,
    headers: HeaderMap,
    input: Input<DeleteAccount>,
) -> Result<impl IntoResponse, ApiError> {
    let Json(input) = input?;

    if input.confirmation != "DELETE" {
        return Err(ApiError::InvalidInput);
    }

    let (mut tx, email) = lock_current(&state, &headers, caller.user_id).await?;
    let grant = auth
        .reauthenticate(&email, &input.current_password, caller.user_id)
        .await?;
    auth.logout(&grant, false).await;

    // Deleting the profile nulls public author keys. Remove private drafts
    // first; a history constraint must roll back the entire deletion.
    for query in [
        "delete from public.guide_revisions r where author_id = $1 and status = 'draft'
          and not exists (select 1 from public.guides where current_revision_id = r.id)",
        "delete from public.objective_revisions r where author_id = $1 and status = 'draft'
          and not exists (select 1 from public.objectives where current_revision_id = r.id)",
        "delete from public.profiles where id = $1",
        "delete from public.user_statuses where user_id = $1",
        "delete from auth.users where id = $1",
    ] {
        let result = sqlx::query(query)
            .bind(caller.user_id)
            .execute(&mut *tx)
            .await;

        if let Err(error) = result {
            if error
                .as_database_error()
                .is_some_and(|e| e.is_foreign_key_violation())
            {
                return Err(ApiError::Conflict);
            }
            return Err(error.into());
        }
    }
    tx.commit().await?;

    Ok(signed_out(state.cookie_secure))
}

fn signed_out(secure: bool) -> impl IntoResponse {
    (
        StatusCode::NO_CONTENT,
        [(header::SET_COOKIE, bouncer::cleared_cookie(secure))],
    )
}

fn address(input: &str) -> Result<&str, ApiError> {
    let email = input.trim();

    if email.len() > 254
        || email.contains(char::is_whitespace)
        || !email.split_once('@').is_some_and(|(name, domain)| {
            !name.is_empty() && !domain.is_empty() && !domain.contains('@')
        })
    {
        return Err(ApiError::InvalidInput);
    }

    Ok(email)
}

fn password_policy(password: &str) -> Result<(), ApiError> {
    // bcrypt only authenticates the first 72 bytes.
    if password.len() > 72 || password.chars().count() < 8 || password.contains('\0') {
        return Err(ApiError::InvalidInput);
    }

    Ok(())
}

// Do not lock auth.users across HTTP: GoTrue updates that row in its own
// transaction. Serialize only competing Bluelearn credential operations.
async fn lock_user(state: &AppState, user_id: Uuid) -> Result<Lock, ApiError> {
    let mut tx = state.db.begin().await?;
    let acquired: bool =
        sqlx::query_scalar("select pg_try_advisory_xact_lock(hashtextextended($1::uuid::text, 0))")
            .bind(user_id)
            .fetch_one(&mut *tx)
            .await?;

    if !acquired {
        return Err(ApiError::RateLimited);
    }

    Ok(tx)
}

async fn lock_current(
    state: &AppState,
    headers: &HeaderMap,
    user_id: Uuid,
) -> Result<(Lock, String), ApiError> {
    let mut tx = lock_user(state, user_id).await?;
    let hash = bouncer::session_hash(headers).ok_or(ApiError::Unauthorized)?;
    let email = sqlx::query_scalar(
        "select u.email from auth.users u join api.sessions s on s.user_id = u.id
           join public.user_statuses st on st.user_id = u.id
          where u.id = $1 and s.token_hash = $2 and st.status = 'active'
            and s.revoked_at is null and s.expires_at > now()
            and u.deleted_at is null and u.email_confirmed_at is not null
            and (u.banned_until is null or u.banned_until <= now())",
    )
    .bind(user_id)
    .bind(&hash[..])
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(ApiError::Unauthorized)?;

    Ok((tx, email))
}

struct Auth {
    address: SocketAddr,
    base: Url,
}

fn loopback(host: &str) -> Option<IpAddr> {
    match host {
        "localhost" => Some(Ipv4Addr::LOCALHOST.into()),
        _ => host
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .ok()
            .filter(IpAddr::is_loopback),
    }
}

impl FromRequestParts<AppState> for Auth {
    type Rejection = StatusCode;

    async fn from_request_parts(_: &mut Parts, state: &AppState) -> Result<Self, StatusCode> {
        let unavailable = StatusCode::SERVICE_UNAVAILABLE;
        let url = env::var("BLUELEARN_AUTH_URL").map_err(|_| unavailable)?;
        let base = Url::parse(&url).map_err(|_| unavailable)?;
        let ip = base.host_str().and_then(loopback).ok_or(unavailable)?;

        // This transport is for the local GoTrue + Mailpit stack only.
        if loopback(state.db.connect_options().get_host()).is_none()
            || base.scheme() != "http"
            || !base.username().is_empty()
            || base.password().is_some()
            || base.query().is_some()
            || base.fragment().is_some()
        {
            return Err(unavailable);
        }

        Ok(Self {
            address: SocketAddr::new(ip, base.port_or_known_default().ok_or(unavailable)?),
            base,
        })
    }
}

impl Auth {
    // The email contains GoTrue's standard verification URL. Never follow it:
    // a redirect would put provider credentials in the browser's URL fragment.
    fn mail_hash(&self, link: &str, expected: &str) -> Result<String, ApiError> {
        let url = Url::parse(link.trim()).map_err(|_| ApiError::InvalidInput)?;

        if url.scheme() != self.base.scheme()
            || url.host_str().and_then(loopback).is_none()
            || url.port_or_known_default() != Some(self.address.port())
            || url.path() != format!("{}/verify", self.base.path().trim_end_matches('/'))
            || !url.query_pairs().any(|(k, v)| k == "type" && v == expected)
        {
            return Err(ApiError::InvalidInput);
        }

        url.query_pairs()
            .find(|(k, v)| k == "token" && !v.is_empty())
            .map(|(_, v)| v.into_owned())
            .ok_or(ApiError::InvalidInput)
    }

    async fn verify(
        &self,
        state: &AppState,
        email: &str,
        link: &str,
        purpose: &str,
    ) -> Result<(Lock, String), ApiError> {
        let hash = self.mail_hash(link, purpose)?;
        let user_id: Uuid = sqlx::query_scalar(
            "select u.id from auth.users u join public.user_statuses st on st.user_id = u.id
              where u.email = lower($1) and st.status = 'active' and u.deleted_at is null
                and (u.banned_until is null or u.banned_until <= now())
                and (($2 = 'signup' and u.confirmation_token = $3 and u.email_confirmed_at is null)
                  or ($2 = 'recovery' and u.recovery_token = $3 and u.email_confirmed_at is not null))",
        ).bind(address(email)?).bind(purpose).bind(&hash).fetch_optional(&state.db).await?.ok_or(ApiError::InvalidInput)?;
        let lock = lock_user(state, user_id).await?;
        let response = self
            .post("/verify", json!({"type": purpose, "token_hash": hash}))
            .await?;

        Ok((lock, grant_token(&response, user_id)?.to_owned()))
    }

    async fn reauthenticate(
        &self,
        email: &str,
        password: &str,
        user_id: Uuid,
    ) -> Result<String, ApiError> {
        if password.is_empty() || password.len() > 72 {
            return Err(ApiError::InvalidInput);
        }

        let response = self
            .post(
                "/token?grant_type=password",
                json!({"email": email, "password": password}),
            )
            .await?;

        Ok(grant_token(&response, user_id)?.to_owned())
    }

    async fn update(&self, token: &str, body: Value, revoke_all: bool) -> Result<(), ApiError> {
        let result = self.send(Method::PUT, "/user", body, Some(token)).await;
        self.logout(token, result.is_ok() && revoke_all).await;
        result?;

        Ok(())
    }

    async fn logout(&self, token: &str, global: bool) {
        let path = if global {
            "/logout?scope=global"
        } else {
            "/logout?scope=local"
        };

        // Never turn a committed change into a reported failure. Bluelearn's
        // sessions are revoked transactionally, independent of this grant.
        if self
            .send(Method::POST, path, Value::Null, Some(token))
            .await
            .is_err()
        {
            eprintln!("GoTrue grant cleanup failed");
        }
    }

    async fn post(&self, path: &str, data: Value) -> Result<Value, ApiError> {
        self.send(Method::POST, path, data, None).await
    }

    async fn send(
        &self,
        method: Method,
        path: &str,
        data: Value,
        grant: Option<&str>,
    ) -> Result<Value, ApiError> {
        let mut request = Request::builder()
            .method(method)
            .uri(format!("{}{path}", self.base.path().trim_end_matches('/')))
            .header(header::HOST, self.base.authority())
            .header(header::CONTENT_TYPE, "application/json");

        if let Some(token) = grant {
            request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }

        let request = request
            .body(Body::from(data.to_string()))
            .map_err(|_| ApiError::Internal)?;
        let (status, bytes) = timeout(Duration::from_secs(10), async {
            let socket = TcpStream::connect(self.address)
                .await
                .map_err(|_| ApiError::Internal)?;
            let (mut sender, connection) = http1::handshake(TokioIo::new(socket))
                .await
                .map_err(|_| ApiError::Internal)?;
            tokio::spawn(connection);
            let response = sender
                .send_request(request)
                .await
                .map_err(|_| ApiError::Internal)?;
            let status = response.status();
            let bytes = to_bytes(Body::new(response.into_body()), 65536)
                .await
                .map_err(|_| ApiError::Internal)?;

            Ok::<_, ApiError>((status, bytes))
        })
        .await
        .map_err(|_| ApiError::Internal)??;

        if status == StatusCode::TOO_MANY_REQUESTS {
            return Err(ApiError::RateLimited);
        }
        if status.is_client_error() {
            let body: Value = serde_json::from_slice(&bytes).map_err(|_| ApiError::Internal)?;
            return match body["error_code"].as_str() {
                Some("email_exists" | "same_password") => Err(ApiError::Conflict),
                _ => Err(ApiError::InvalidInput),
            };
        }
        if !status.is_success() {
            return Err(ApiError::Internal);
        }
        if bytes.is_empty() {
            return Ok(Value::Null);
        }

        serde_json::from_slice(&bytes).map_err(|_| ApiError::Internal)
    }
}

fn grant_token(response: &Value, user_id: Uuid) -> Result<&str, ApiError> {
    if response["user"]["id"]
        .as_str()
        .and_then(|id| id.parse().ok())
        != Some(user_id)
    {
        return Err(ApiError::Unauthorized);
    }

    response["access_token"].as_str().ok_or(ApiError::Internal)
}
