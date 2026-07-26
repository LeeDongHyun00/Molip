use axum::http::{HeaderMap, StatusCode};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::{FromRow, Postgres, Transaction};
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::error::ApiError;

#[derive(Debug, FromRow)]
struct StoredIdempotency {
    method: String,
    path: String,
    request_hash: Vec<u8>,
    status_code: i16,
    response_body: Value,
}

pub struct Replay {
    pub status: StatusCode,
    pub body: Value,
}

pub fn required_key(headers: &HeaderMap) -> Result<String, ApiError> {
    let key = headers
        .get("idempotency-key")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| {
            ApiError::new(
                StatusCode::BAD_REQUEST,
                "idempotency_key_required",
                "Idempotency-Key header is required",
            )
        })?;
    if !(8..=200).contains(&key.len()) {
        return Err(ApiError::validation(
            "Idempotency-Key must be between 8 and 200 characters",
        ));
    }
    Ok(key.to_string())
}

pub fn request_hash<T: Serialize>(path: &str, payload: &T) -> Result<[u8; 32], ApiError> {
    let payload = serde_json::to_vec(payload).map_err(|error| {
        tracing::error!(%error, "idempotency request serialization failed");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "The request could not be completed",
        )
    })?;
    let mut digest = Sha256::new();
    digest.update(path.as_bytes());
    digest.update([0]);
    digest.update(payload);
    Ok(digest.finalize().into())
}

pub async fn lock_and_replay(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    key: &str,
    path: &str,
    hash: &[u8; 32],
) -> Result<Option<Replay>, ApiError> {
    sqlx::query_scalar::<_, Uuid>("SELECT id FROM users WHERE id = $1 FOR UPDATE")
        .bind(user_id)
        .fetch_one(&mut **tx)
        .await
        .map_err(ApiError::from_db)?;

    sqlx::query(
        "DELETE FROM idempotency_keys WHERE user_id = $1 AND expires_at <= clock_timestamp()",
    )
    .bind(user_id)
    .execute(&mut **tx)
    .await
    .map_err(ApiError::from_db)?;

    let stored = sqlx::query_as::<_, StoredIdempotency>(
        r#"SELECT method, path, request_hash, status_code, response_body
           FROM idempotency_keys
           WHERE user_id = $1 AND key = $2"#,
    )
    .bind(user_id)
    .bind(key)
    .fetch_optional(&mut **tx)
    .await
    .map_err(ApiError::from_db)?;
    let Some(stored) = stored else {
        return Ok(None);
    };
    if stored.method != "POST"
        || stored.path != path
        || stored.request_hash.as_slice().ct_eq(hash).unwrap_u8() != 1
    {
        return Err(ApiError::conflict(
            "Idempotency-Key was already used for a different request",
        ));
    }
    let status = StatusCode::from_u16(stored.status_code as u16).map_err(|error| {
        tracing::error!(%error, "stored idempotency status is invalid");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "The request could not be completed",
        )
    })?;
    Ok(Some(Replay {
        status,
        body: stored.response_body,
    }))
}

pub async fn store(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    key: &str,
    path: &str,
    hash: &[u8; 32],
    status: StatusCode,
    response_body: &Value,
) -> Result<(), ApiError> {
    sqlx::query(
        r#"INSERT INTO idempotency_keys
           (user_id, key, method, path, request_hash, status_code, response_body)
           VALUES ($1, $2, 'POST', $3, $4, $5, $6)"#,
    )
    .bind(user_id)
    .bind(key)
    .bind(path)
    .bind(hash.to_vec())
    .bind(status.as_u16() as i16)
    .bind(response_body)
    .execute(&mut **tx)
    .await
    .map_err(ApiError::from_db)?;
    Ok(())
}

pub fn decode<T: DeserializeOwned>(replay: Replay) -> Result<(StatusCode, T), ApiError> {
    let value = serde_json::from_value(replay.body).map_err(|error| {
        tracing::error!(%error, "stored idempotency response is invalid");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "The request could not be completed",
        )
    })?;
    Ok((replay.status, value))
}
