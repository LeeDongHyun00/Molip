pub mod auth;
pub mod config;
pub mod error;
pub mod idempotency;
pub mod projects;
pub mod reports;
pub mod security;
pub mod tasks;
pub mod timers;

use std::sync::Arc;

use axum::{
    extract::State,
    http::{header, HeaderName, HeaderValue, Method, StatusCode},
    middleware,
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use sqlx::PgPool;
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer},
    trace::TraceLayer,
};

use auth::{Authenticator, LocalPasswordAuthenticator};
use config::Config;
use error::ApiError;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub config: Arc<Config>,
    pub authenticator: Arc<dyn Authenticator>,
}

impl AppState {
    pub async fn new(pool: PgPool, config: Config) -> Result<Self, ApiError> {
        if config.auth_provider != "local-password" {
            return Err(ApiError::configuration(
                "AUTH_PROVIDER must be local-password until a verified provider adapter is installed",
            ));
        }
        let authenticator = LocalPasswordAuthenticator::new().await?;
        Ok(Self {
            pool,
            config: Arc::new(config),
            authenticator: Arc::new(authenticator),
        })
    }
}

pub fn app(state: AppState) -> Result<Router, ApiError> {
    let origins = state
        .config
        .frontend_origins
        .iter()
        .map(|origin| {
            HeaderValue::from_str(origin)
                .map_err(|_| ApiError::configuration("FRONTEND_ORIGIN contains an invalid origin"))
        })
        .collect::<Result<Vec<_>, _>>()?;

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_credentials(true)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::ACCEPT,
            header::CONTENT_TYPE,
            HeaderName::from_static("x-csrf-token"),
            HeaderName::from_static("idempotency-key"),
        ]);

    let api = Router::new()
        .route("/auth/register", post(auth::register))
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/me", get(auth::me).patch(auth::update_me))
        .route("/projects", get(projects::list).post(projects::create))
        .route(
            "/projects/:id",
            get(projects::get_one)
                .put(projects::update)
                .patch(projects::update)
                .delete(projects::delete_one),
        )
        .route("/tasks", get(tasks::list).post(tasks::create))
        .route(
            "/tasks/:id",
            get(tasks::get_one)
                .put(tasks::update)
                .patch(tasks::update)
                .delete(tasks::delete_one),
        )
        .route("/tasks/:id/completion", post(tasks::completion))
        .route("/timers/current", get(timers::current))
        .route("/timers/start", post(timers::start))
        .route("/timers/pause", post(timers::pause))
        .route("/timers/resume", post(timers::resume))
        .route("/timers/stop", post(timers::stop))
        .route("/reports/daily", get(reports::daily))
        .route("/reports/weekly", get(reports::weekly))
        .method_not_allowed_fallback(method_not_allowed)
        .layer(middleware::from_fn_with_state(
            state.clone(),
            security::enforce_write_origin,
        ));

    let request_id = HeaderName::from_static("x-request-id");
    Ok(Router::new()
        .route("/healthz", get(health))
        .nest("/api/v1", api)
        .fallback(not_found)
        .with_state(state)
        .layer(middleware::from_fn(security::normalize_error_responses))
        .layer(cors)
        .layer(middleware::from_fn(security::no_store))
        .layer(PropagateRequestIdLayer::new(request_id.clone()))
        .layer(SetRequestIdLayer::new(request_id, MakeRequestUuid))
        .layer(TraceLayer::new_for_http()))
}

async fn health(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.pool)
        .await
        .map_err(ApiError::from_db)?;
    Ok(Json(json!({ "status": "ok" })))
}

async fn not_found() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "not_found", "Route not found")
}

async fn method_not_allowed() -> ApiError {
    ApiError::new(
        StatusCode::METHOD_NOT_ALLOWED,
        "method_not_allowed",
        "Method not allowed",
    )
}
