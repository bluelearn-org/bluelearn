mod boards;
mod bouncer;
mod community;
mod drafts;
mod error;
mod follows;
mod handlers;
mod identity;
mod notices;
mod profile;
mod reader;
mod requests;
mod shelf;

use std::{env, str::FromStr, sync::Arc};

use axum::{
    Router,
    extract::DefaultBodyLimit,
    middleware,
    routing::{get, post},
};
use sqlx::{
    PgPool,
    postgres::{PgConnectOptions, PgPoolOptions},
};

#[derive(Clone)]
pub struct AppState {
    db: PgPool,
    cookie_secure: bool,
    /// Checked against when the email is unknown, to equalize timing.
    dummy_hash: Arc<str>,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let database_url = env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is required")?;
    let bind = env::var("BIND").unwrap_or_else(|_| "127.0.0.1:8810".to_owned());
    let cookie_secure = match env::var("COOKIE_SECURE").as_deref() {
        Err(_) | Ok("true") => true,
        Ok("false") => false,
        Ok(other) => {
            return Err(format!("COOKIE_SECURE must be true or false, not {other:?}").into());
        }
    };

    // Every query names its schema. The search path only decides where the
    // sqlx migration ledger lives: in `api`, next to the sessions.
    let options = PgConnectOptions::from_str(&database_url)?.options([("search_path", "api")]);
    let db = PgPoolOptions::new()
        .max_connections(10)
        .connect_with(options)
        .await?;
    sqlx::query("create schema if not exists api")
        .execute(&db)
        .await?;
    sqlx::migrate!().run(&db).await?;

    let state = AppState {
        db,
        cookie_secure,
        dummy_hash: bcrypt::hash("not a real password", 10)?.into(),
    };
    let app = Router::new()
        .route(
            "/drafts",
            get(handlers::list_drafts)
                .post(handlers::create_draft)
                .delete(handlers::delete_drafts),
        )
        .route(
            "/drafts/{id}",
            get(handlers::read_draft).patch(handlers::update_draft),
        )
        .layer(DefaultBodyLimit::max(12 * 1024 * 1024))
        .route(
            "/session",
            post(handlers::sign_in).delete(handlers::sign_out),
        )
        .route("/me", get(handlers::me))
        .merge(boards::routes())
        .merge(community::routes())
        .merge(follows::routes())
        .merge(identity::routes())
        .merge(notices::routes())
        .merge(profile::routes())
        .merge(reader::routes())
        .merge(requests::routes())
        .merge(shelf::routes())
        .layer(middleware::from_fn(bouncer::private_request))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(&bind).await?;
    println!("bluelearn-api listening on {bind}");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
