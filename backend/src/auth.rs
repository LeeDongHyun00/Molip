use std::str::FromStr;

use argon2::{
    password_hash::{
        rand_core::OsRng as PasswordOsRng, PasswordHash, PasswordHasher, PasswordVerifier,
        SaltString,
    },
    Argon2,
};
use async_trait::async_trait;
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::Utc;
use chrono_tz::Tz;
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::{FromRow, PgConnection, PgPool};
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::{error::ApiError, AppState};

#[derive(Clone, Debug, FromRow, Serialize)]
pub struct User {
    pub id: Uuid,
    pub email: String,
    pub timezone: String,
}

#[derive(Debug, FromRow)]
struct CredentialUser {
    id: Uuid,
    email: String,
    timezone: String,
    password_hash: Option<String>,
}

#[derive(Clone, Debug)]
pub struct AuthSession {
    pub user: User,
    pub raw_token: String,
}

#[derive(Debug, Deserialize)]
pub struct RegisterInput {
    email: String,
    password: String,
    #[serde(default = "default_timezone")]
    timezone: String,
}

#[derive(Debug, Deserialize)]
pub struct LoginInput {
    email: String,
    password: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateMeInput {
    timezone: String,
}

fn default_timezone() -> String {
    "UTC".to_string()
}

/// Authentication provider boundary. A deployment adapter must verify its provider's
/// signed assertion before returning a user; untrusted identity headers are never accepted.
#[async_trait]
pub trait Authenticator: Send + Sync {
    async fn register(
        &self,
        connection: &mut PgConnection,
        email: &str,
        password: &str,
        timezone: &str,
    ) -> Result<User, ApiError>;

    async fn authenticate(
        &self,
        pool: &PgPool,
        email: &str,
        password: &str,
    ) -> Result<User, ApiError>;
}

pub struct LocalPasswordAuthenticator {
    dummy_hash: String,
}

impl LocalPasswordAuthenticator {
    pub async fn new() -> Result<Self, ApiError> {
        let dummy_hash = hash_password("not-a-real-password").await?;
        Ok(Self { dummy_hash })
    }
}

#[async_trait]
impl Authenticator for LocalPasswordAuthenticator {
    async fn register(
        &self,
        connection: &mut PgConnection,
        email: &str,
        password: &str,
        timezone: &str,
    ) -> Result<User, ApiError> {
        let email = normalize_email(email)?;
        validate_password(password)?;
        validate_timezone(timezone)?;
        let password_hash = hash_password(password).await?;
        let user = sqlx::query_as::<_, User>(
            r#"INSERT INTO users (id, email, password_hash, timezone)
               VALUES ($1, $2, $3, $4)
               RETURNING id, email, timezone"#,
        )
        .bind(Uuid::new_v4())
        .bind(email)
        .bind(password_hash)
        .bind(timezone)
        .fetch_one(connection)
        .await
        .map_err(|error| {
            if ApiError::is_unique_violation(&error, "users_email_key") {
                ApiError::conflict("An account with this email already exists")
            } else {
                ApiError::from_db(error)
            }
        })?;
        Ok(user)
    }

    async fn authenticate(
        &self,
        pool: &PgPool,
        email: &str,
        password: &str,
    ) -> Result<User, ApiError> {
        let normalized =
            normalize_email(email).unwrap_or_else(|_| email.trim().to_ascii_lowercase());
        let row = sqlx::query_as::<_, CredentialUser>(
            "SELECT id, email, timezone, password_hash FROM users WHERE email = $1",
        )
        .bind(normalized)
        .fetch_optional(pool)
        .await
        .map_err(ApiError::from_db)?;

        let candidate_hash = row
            .as_ref()
            .and_then(|user| user.password_hash.as_deref())
            .unwrap_or(&self.dummy_hash)
            .to_owned();
        let password = password.to_owned();
        let verified = tokio::task::spawn_blocking(move || {
            let parsed = PasswordHash::new(&candidate_hash).ok()?;
            Some(
                Argon2::default()
                    .verify_password(password.as_bytes(), &parsed)
                    .is_ok(),
            )
        })
        .await
        .map_err(|error| {
            tracing::error!(%error, "password verification worker failed");
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal_error",
                "Authentication failed",
            )
        })?
        .unwrap_or(false);

        match (row, verified) {
            (Some(user), true) if user.password_hash.is_some() => Ok(User {
                id: user.id,
                email: user.email,
                timezone: user.timezone,
            }),
            _ => Err(ApiError::new(
                StatusCode::UNAUTHORIZED,
                "invalid_credentials",
                "Email or password is incorrect",
            )),
        }
    }
}

pub async fn register(
    State(state): State<AppState>,
    Json(input): Json<RegisterInput>,
) -> Result<Response, ApiError> {
    let mut tx = state.pool.begin().await.map_err(ApiError::from_db)?;
    let user = state
        .authenticator
        .register(&mut tx, &input.email, &input.password, &input.timezone)
        .await?;
    let (raw_token, expires_at) = new_session(&state);
    insert_session(&mut tx, user.id, &raw_token, expires_at).await?;
    tx.commit().await.map_err(ApiError::from_db)?;
    session_http_response(&state, user, raw_token, StatusCode::CREATED)
}

pub async fn login(
    State(state): State<AppState>,
    Json(input): Json<LoginInput>,
) -> Result<Response, ApiError> {
    validate_password_shape_for_login(&input.password)?;
    let user = state
        .authenticator
        .authenticate(&state.pool, &input.email, &input.password)
        .await?;
    let (raw_token, expires_at) = new_session(&state);
    sqlx::query(
        r#"INSERT INTO sessions (id, user_id, token_hash, expires_at)
           VALUES ($1, $2, $3, $4)"#,
    )
    .bind(Uuid::new_v4())
    .bind(user.id)
    .bind(token_hash(&raw_token).to_vec())
    .bind(expires_at)
    .execute(&state.pool)
    .await
    .map_err(ApiError::from_db)?;
    session_http_response(&state, user, raw_token, StatusCode::OK)
}

pub async fn me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    let auth = require_auth(&state, &headers).await?;
    Ok(Json(json!({
        "user": auth.user,
        "csrf_token": csrf_token(&auth.raw_token),
    })))
}

pub async fn update_me(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<UpdateMeInput>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let auth = require_auth_csrf(&state, &headers).await?;
    validate_timezone(&input.timezone)?;
    let user = sqlx::query_as::<_, User>(
        r#"UPDATE users SET timezone = $1, updated_at = clock_timestamp()
           WHERE id = $2 RETURNING id, email, timezone"#,
    )
    .bind(&input.timezone)
    .bind(auth.user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(ApiError::from_db)?;
    Ok(Json(json!({
        "user": user,
        "csrf_token": csrf_token(&auth.raw_token),
    })))
}

pub async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let auth = require_auth_csrf(&state, &headers).await?;
    let hash = token_hash(&auth.raw_token);
    sqlx::query("DELETE FROM sessions WHERE token_hash = $1")
        .bind(hash.to_vec())
        .execute(&state.pool)
        .await
        .map_err(ApiError::from_db)?;
    let mut response = StatusCode::NO_CONTENT.into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&clear_cookie(&state))
            .map_err(|_| ApiError::configuration("Invalid cookie configuration"))?,
    );
    Ok(response)
}

fn new_session(state: &AppState) -> (String, chrono::DateTime<Utc>) {
    (
        random_token(),
        Utc::now() + chrono::Duration::hours(state.config.session_ttl_hours),
    )
}

async fn insert_session(
    connection: &mut PgConnection,
    user_id: Uuid,
    raw_token: &str,
    expires_at: chrono::DateTime<Utc>,
) -> Result<(), ApiError> {
    sqlx::query(
        r#"INSERT INTO sessions (id, user_id, token_hash, expires_at)
           VALUES ($1, $2, $3, $4)"#,
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(token_hash(raw_token).to_vec())
    .bind(expires_at)
    .execute(connection)
    .await
    .map_err(ApiError::from_db)?;
    Ok(())
}

fn session_http_response(
    state: &AppState,
    user: User,
    raw_token: String,
    status: StatusCode,
) -> Result<Response, ApiError> {
    let csrf = csrf_token(&raw_token);
    let mut response = (status, Json(json!({ "user": user, "csrf_token": csrf }))).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&session_cookie(state, &raw_token))
            .map_err(|_| ApiError::configuration("Invalid cookie configuration"))?,
    );
    Ok(response)
}

pub async fn require_auth(state: &AppState, headers: &HeaderMap) -> Result<AuthSession, ApiError> {
    let raw_token =
        cookie_value(headers, state.config.cookie_name()).ok_or_else(ApiError::unauthorized)?;
    let user = sqlx::query_as::<_, User>(
        r#"SELECT u.id, u.email, u.timezone
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = $1 AND s.expires_at > clock_timestamp()"#,
    )
    .bind(token_hash(&raw_token).to_vec())
    .fetch_optional(&state.pool)
    .await
    .map_err(ApiError::from_db)?
    .ok_or_else(ApiError::unauthorized)?;
    Ok(AuthSession { user, raw_token })
}

pub async fn require_auth_csrf(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<AuthSession, ApiError> {
    let auth = require_auth(state, headers).await?;
    let presented = headers
        .get("x-csrf-token")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| ApiError::forbidden("A valid CSRF token is required"))?;
    let expected = csrf_token(&auth.raw_token);
    if expected.as_bytes().ct_eq(presented.as_bytes()).unwrap_u8() != 1 {
        return Err(ApiError::forbidden("A valid CSRF token is required"));
    }
    Ok(auth)
}

pub fn validate_timezone(value: &str) -> Result<Tz, ApiError> {
    if value.len() > 64 {
        return Err(ApiError::validation("timezone is too long"));
    }
    Tz::from_str(value).map_err(|_| ApiError::validation("timezone must be a valid IANA timezone"))
}

fn normalize_email(value: &str) -> Result<String, ApiError> {
    let email = value.trim().to_ascii_lowercase();
    let parts = email.split('@').collect::<Vec<_>>();
    if email.len() > 254
        || parts.len() != 2
        || parts[0].is_empty()
        || !parts[1].contains('.')
        || email.chars().any(char::is_whitespace)
    {
        return Err(ApiError::validation("email must be a valid address"));
    }
    Ok(email)
}

fn validate_password(value: &str) -> Result<(), ApiError> {
    if value.len() < 12 || value.len() > 128 {
        return Err(ApiError::validation(
            "password must be between 12 and 128 bytes",
        ));
    }
    Ok(())
}

fn validate_password_shape_for_login(value: &str) -> Result<(), ApiError> {
    if value.len() > 128 {
        return Err(ApiError::validation("password is too long"));
    }
    Ok(())
}

async fn hash_password(password: &str) -> Result<String, ApiError> {
    let password = password.to_owned();
    tokio::task::spawn_blocking(move || {
        let salt = SaltString::generate(&mut PasswordOsRng);
        Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map(|hash| hash.to_string())
    })
    .await
    .map_err(|error| {
        tracing::error!(%error, "password hash worker failed");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "Account operation failed",
        )
    })?
    .map_err(|error| {
        tracing::error!(%error, "password hashing failed");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "Account operation failed",
        )
    })
}

fn random_token() -> String {
    let mut bytes = [0_u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

fn token_hash(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

fn csrf_token(session_token: &str) -> String {
    let mut digest = Sha256::new();
    digest.update(b"molip-csrf-v1\0");
    digest.update(session_token.as_bytes());
    URL_SAFE_NO_PAD.encode(digest.finalize())
}

fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|part| part.trim().split_once('='))
        .find_map(|(key, value)| (key == name).then(|| value.to_string()))
}

fn session_cookie(state: &AppState, token: &str) -> String {
    let mut cookie = format!(
        "{}={}; Path=/; HttpOnly; SameSite={}; Max-Age={}",
        state.config.cookie_name(),
        token,
        state.config.cookie_same_site.as_cookie_value(),
        state.config.session_ttl_hours * 3600
    );
    if state.config.cookie_secure {
        cookie.push_str("; Secure");
    }
    cookie
}

fn clear_cookie(state: &AppState) -> String {
    let mut cookie = format!(
        "{}=; Path=/; HttpOnly; SameSite={}; Max-Age=0",
        state.config.cookie_name(),
        state.config.cookie_same_site.as_cookie_value()
    );
    if state.config.cookie_secure {
        cookie.push_str("; Secure");
    }
    cookie
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_is_normalized() {
        assert_eq!(
            normalize_email(" Test@Example.COM ").unwrap(),
            "test@example.com"
        );
        assert!(normalize_email("missing-at.example.com").is_err());
    }

    #[test]
    fn validates_iana_timezone() {
        assert!(validate_timezone("Asia/Seoul").is_ok());
        assert!(validate_timezone("America/New_York").is_ok());
        assert!(validate_timezone("UTC+9").is_err());
    }

    #[test]
    fn csrf_is_stable_and_bound_to_session() {
        assert_eq!(csrf_token("a"), csrf_token("a"));
        assert_ne!(csrf_token("a"), csrf_token("b"));
    }
}
