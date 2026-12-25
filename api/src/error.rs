use axum::{
    Json,
    extract::rejection::JsonRejection,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;

/// Every refusal the API can give. Each variant maps to one status and one
/// fixed message, so a response never leaks why a lookup failed.
#[derive(Debug)]
pub enum ApiError {
    /// Unknown email, wrong password, deleted or banned account.
    BadCredentials,
    /// No session cookie, or the session is unknown, expired or revoked.
    Unauthorized,
    Suspended,
    MissingWriteHeader,
    InvalidBody(StatusCode),
    InvalidDraft,
    InvalidInput,
    Conflict,
    Stale,
    Forbidden,
    RateLimited,
    /// The record does not exist or the caller does not own it.
    NotFound,
    /// The caller owns the revision, but it is no longer a draft.
    NotDraft,
    StaleDraft,
    Internal,
}

#[derive(Serialize)]
struct ErrorBody {
    error: &'static str,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, error) = match self {
            Self::BadCredentials => (StatusCode::UNAUTHORIZED, "invalid email or password"),
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "sign in required"),
            Self::Suspended => (StatusCode::FORBIDDEN, "account suspended"),
            Self::MissingWriteHeader => (StatusCode::FORBIDDEN, "missing write header"),
            Self::InvalidBody(StatusCode::PAYLOAD_TOO_LARGE) => {
                (StatusCode::PAYLOAD_TOO_LARGE, "request too large")
            }
            Self::InvalidBody(status) => (status, "invalid request body"),
            Self::InvalidDraft => (StatusCode::UNPROCESSABLE_ENTITY, "invalid draft"),
            Self::InvalidInput => (StatusCode::UNPROCESSABLE_ENTITY, "invalid input"),
            Self::Conflict => (StatusCode::CONFLICT, "conflict"),
            Self::Stale => (StatusCode::PRECONDITION_FAILED, "record changed"),
            Self::Forbidden => (StatusCode::FORBIDDEN, "not permitted"),
            Self::RateLimited => (StatusCode::TOO_MANY_REQUESTS, "too many attempts"),
            Self::NotFound => (StatusCode::NOT_FOUND, "not found"),
            Self::NotDraft => (StatusCode::CONFLICT, "revision is no longer a draft"),
            Self::StaleDraft => (StatusCode::CONFLICT, "draft has changed"),
            Self::Internal => (StatusCode::INTERNAL_SERVER_ERROR, "internal error"),
        };
        (status, Json(ErrorBody { error })).into_response()
    }
}

// Deserialization errors can contain user input. Return only the HTTP status.
impl From<JsonRejection> for ApiError {
    fn from(err: JsonRejection) -> Self {
        Self::InvalidBody(err.status())
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(err: sqlx::Error) -> Self {
        eprintln!("database error: {err}");
        Self::Internal
    }
}
