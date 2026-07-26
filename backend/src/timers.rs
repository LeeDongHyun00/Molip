use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::{FromRow, Postgres, Transaction};
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::{
    auth::{require_auth, require_auth_csrf},
    error::ApiError,
    AppState,
};

#[derive(Clone, Debug, FromRow)]
struct TimerRow {
    id: Uuid,
    task_id: Uuid,
    status: String,
    started_at: DateTime<Utc>,
    segment_started_at: Option<DateTime<Utc>>,
    accumulated_milliseconds: i64,
}

#[derive(Debug, FromRow)]
struct CurrentTimerRow {
    id: Option<Uuid>,
    task_id: Option<Uuid>,
    status: Option<String>,
    started_at: Option<DateTime<Utc>>,
    segment_started_at: Option<DateTime<Utc>>,
    accumulated_milliseconds: Option<i64>,
    server_now: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TimerDto {
    pub id: Uuid,
    pub task_id: Uuid,
    pub status: String,
    pub started_at: DateTime<Utc>,
    pub segment_started_at: Option<DateTime<Utc>>,
    pub accumulated_seconds: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TimerResponse {
    pub timer: Option<TimerDto>,
    pub server_now: DateTime<Utc>,
    pub elapsed_seconds: i64,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct TimerActionInput {
    #[serde(default)]
    task_id: Option<Uuid>,
}

#[derive(Clone, Copy, Debug)]
enum Action {
    Start,
    Pause,
    Resume,
    Stop,
}

impl Action {
    fn path(self) -> &'static str {
        match self {
            Self::Start => "/timers/start",
            Self::Pause => "/timers/pause",
            Self::Resume => "/timers/resume",
            Self::Stop => "/timers/stop",
        }
    }
}

#[derive(Debug, FromRow)]
struct StoredIdempotency {
    method: String,
    path: String,
    request_hash: Vec<u8>,
    response_body: Value,
}

pub async fn current(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<TimerResponse>, ApiError> {
    let auth = require_auth(&state, &headers).await?;
    let current = sqlx::query_as::<_, CurrentTimerRow>(
        r#"WITH report_now AS (SELECT clock_timestamp() AS server_now),
                  active AS (
                      SELECT id, task_id, status, started_at, segment_started_at,
                             accumulated_milliseconds
                      FROM timers
                      WHERE user_id = $1 AND status IN ('running', 'paused')
                  )
           SELECT active.id, active.task_id, active.status, active.started_at,
                  active.segment_started_at, active.accumulated_milliseconds,
                  report_now.server_now
           FROM report_now LEFT JOIN active ON true"#,
    )
    .bind(auth.user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(ApiError::from_db)?;
    let timer = current.id.map(|id| TimerRow {
        id,
        task_id: current.task_id.expect("active timer has task_id"),
        status: current.status.expect("active timer has status"),
        started_at: current.started_at.expect("active timer has started_at"),
        segment_started_at: current.segment_started_at,
        accumulated_milliseconds: current
            .accumulated_milliseconds
            .expect("active timer has accumulated duration"),
    });
    Ok(Json(response_from_row(timer, current.server_now)))
}

pub async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<TimerActionInput>,
) -> Result<Json<TimerResponse>, ApiError> {
    action_handler(state, headers, input, Action::Start).await
}

pub async fn pause(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<TimerActionInput>,
) -> Result<Json<TimerResponse>, ApiError> {
    action_handler(state, headers, input, Action::Pause).await
}

pub async fn resume(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<TimerActionInput>,
) -> Result<Json<TimerResponse>, ApiError> {
    action_handler(state, headers, input, Action::Resume).await
}

pub async fn stop(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<TimerActionInput>,
) -> Result<Json<TimerResponse>, ApiError> {
    action_handler(state, headers, input, Action::Stop).await
}

async fn action_handler(
    state: AppState,
    headers: HeaderMap,
    input: TimerActionInput,
    action: Action,
) -> Result<Json<TimerResponse>, ApiError> {
    let auth = require_auth_csrf(&state, &headers).await?;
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
    let response =
        perform_idempotent_action(&state, auth.user.id, key, action, input.task_id).await?;
    Ok(Json(response))
}

async fn perform_idempotent_action(
    state: &AppState,
    user_id: Uuid,
    key: &str,
    action: Action,
    task_id: Option<Uuid>,
) -> Result<TimerResponse, ApiError> {
    let hash: [u8; 32] = Sha256::digest(
        serde_json::to_vec(&(action.path(), task_id)).expect("timer action payload serializes"),
    )
    .into();
    let mut tx = state.pool.begin().await.map_err(ApiError::from_db)?;

    // A common per-user row lock serializes start/delete and every timer transition.
    sqlx::query_scalar::<_, Uuid>("SELECT id FROM users WHERE id = $1 FOR UPDATE")
        .bind(user_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(ApiError::from_db)?;

    let stored = sqlx::query_as::<_, StoredIdempotency>(
        r#"SELECT method, path, request_hash, response_body
           FROM idempotency_keys
           WHERE user_id = $1 AND key = $2 AND expires_at > clock_timestamp()"#,
    )
    .bind(user_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::from_db)?;
    if let Some(stored) = stored {
        if stored.method != "POST"
            || stored.path != action.path()
            || stored.request_hash.as_slice().ct_eq(&hash).unwrap_u8() != 1
        {
            return Err(ApiError::conflict(
                "Idempotency-Key was already used for a different request",
            ));
        }
        let response = serde_json::from_value(stored.response_body).map_err(|error| {
            tracing::error!(%error, "stored idempotency response is invalid");
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal_error",
                "The request could not be completed",
            )
        })?;
        tx.commit().await.map_err(ApiError::from_db)?;
        return Ok(response);
    }
    sqlx::query("DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2")
        .bind(user_id)
        .bind(key)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::from_db)?;

    let now = sqlx::query_scalar::<_, DateTime<Utc>>("SELECT clock_timestamp()")
        .fetch_one(&mut *tx)
        .await
        .map_err(ApiError::from_db)?;
    let response = match action {
        Action::Start => start_tx(&mut tx, user_id, task_id, now).await?,
        Action::Pause => pause_tx(&mut tx, user_id, now).await?,
        Action::Resume => resume_tx(&mut tx, user_id, now).await?,
        Action::Stop => stop_tx(&mut tx, user_id, now).await?,
    };
    let response_body = serde_json::to_value(&response).expect("timer response serializes");
    sqlx::query(
        r#"INSERT INTO idempotency_keys
           (user_id, key, method, path, request_hash, status_code, response_body)
           VALUES ($1, $2, 'POST', $3, $4, 200, $5)"#,
    )
    .bind(user_id)
    .bind(key)
    .bind(action.path())
    .bind(hash.to_vec())
    .bind(response_body)
    .execute(&mut *tx)
    .await
    .map_err(ApiError::from_db)?;
    tx.commit().await.map_err(ApiError::from_db)?;
    Ok(response)
}

async fn start_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    task_id: Option<Uuid>,
    now: DateTime<Utc>,
) -> Result<TimerResponse, ApiError> {
    let task_id =
        task_id.ok_or_else(|| ApiError::validation("task_id is required to start a timer"))?;
    let task_exists = sqlx::query_scalar::<_, Uuid>(
        r#"SELECT id FROM tasks
           WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
           FOR UPDATE"#,
    )
    .bind(task_id)
    .bind(user_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(ApiError::from_db)?;
    if task_exists.is_none() {
        return Err(ApiError::not_found("Task"));
    }
    if fetch_active_for_update(tx, user_id).await?.is_some() {
        return Err(ApiError::conflict("This user already has an active timer"));
    }
    let id = Uuid::new_v4();
    let insert = sqlx::query(
        r#"INSERT INTO timers
           (id, user_id, task_id, status, started_at, segment_started_at)
           VALUES ($1, $2, $3, 'running', $4, $4)"#,
    )
    .bind(id)
    .bind(user_id)
    .bind(task_id)
    .bind(now)
    .execute(&mut **tx)
    .await;
    if let Err(error) = insert {
        if ApiError::is_unique_violation(&error, "timers_one_active_per_user_idx") {
            return Err(ApiError::conflict("This user already has an active timer"));
        }
        return Err(ApiError::from_db(error));
    }
    Ok(response_from_row(
        Some(TimerRow {
            id,
            task_id,
            status: "running".to_string(),
            started_at: now,
            segment_started_at: Some(now),
            accumulated_milliseconds: 0,
        }),
        now,
    ))
}

async fn pause_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    now: DateTime<Utc>,
) -> Result<TimerResponse, ApiError> {
    let timer = fetch_active_for_update(tx, user_id)
        .await?
        .ok_or_else(|| ApiError::conflict("There is no active timer to pause"))?;
    if timer.status != "running" {
        return Err(ApiError::conflict("The active timer is already paused"));
    }
    let segment_start = timer.segment_started_at.ok_or_else(|| {
        ApiError::from_db(sqlx::Error::Protocol(
            "running timer has no segment start".into(),
        ))
    })?;
    let elapsed_ms = now
        .signed_duration_since(segment_start)
        .num_milliseconds()
        .max(0);
    insert_segment(tx, &timer, user_id, segment_start, now).await?;
    sqlx::query(
        r#"UPDATE timers SET status = 'paused', segment_started_at = NULL,
               accumulated_milliseconds = accumulated_milliseconds + $2,
               updated_at = $3
           WHERE id = $1"#,
    )
    .bind(timer.id)
    .bind(elapsed_ms)
    .bind(now)
    .execute(&mut **tx)
    .await
    .map_err(ApiError::from_db)?;
    Ok(response_from_row(
        Some(TimerRow {
            status: "paused".to_string(),
            segment_started_at: None,
            accumulated_milliseconds: timer.accumulated_milliseconds + elapsed_ms,
            ..timer
        }),
        now,
    ))
}

async fn resume_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    now: DateTime<Utc>,
) -> Result<TimerResponse, ApiError> {
    let timer = fetch_active_for_update(tx, user_id)
        .await?
        .ok_or_else(|| ApiError::conflict("There is no active timer to resume"))?;
    if timer.status != "paused" {
        return Err(ApiError::conflict("The active timer is already running"));
    }
    sqlx::query(
        r#"UPDATE timers SET status = 'running', segment_started_at = $2, updated_at = $2
           WHERE id = $1"#,
    )
    .bind(timer.id)
    .bind(now)
    .execute(&mut **tx)
    .await
    .map_err(ApiError::from_db)?;
    Ok(response_from_row(
        Some(TimerRow {
            status: "running".to_string(),
            segment_started_at: Some(now),
            ..timer
        }),
        now,
    ))
}

async fn stop_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    now: DateTime<Utc>,
) -> Result<TimerResponse, ApiError> {
    let timer = fetch_active_for_update(tx, user_id)
        .await?
        .ok_or_else(|| ApiError::conflict("There is no active timer to stop"))?;
    let additional_ms = if timer.status == "running" {
        let segment_start = timer.segment_started_at.ok_or_else(|| {
            ApiError::from_db(sqlx::Error::Protocol(
                "running timer has no segment start".into(),
            ))
        })?;
        insert_segment(tx, &timer, user_id, segment_start, now).await?;
        now.signed_duration_since(segment_start)
            .num_milliseconds()
            .max(0)
    } else {
        0
    };
    sqlx::query(
        r#"UPDATE timers SET status = 'stopped', segment_started_at = NULL,
               accumulated_milliseconds = accumulated_milliseconds + $2,
               stopped_at = $3, updated_at = $3
           WHERE id = $1"#,
    )
    .bind(timer.id)
    .bind(additional_ms)
    .bind(now)
    .execute(&mut **tx)
    .await
    .map_err(ApiError::from_db)?;
    Ok(TimerResponse {
        timer: None,
        server_now: now,
        elapsed_seconds: 0,
    })
}

async fn insert_segment(
    tx: &mut Transaction<'_, Postgres>,
    timer: &TimerRow,
    user_id: Uuid,
    started_at: DateTime<Utc>,
    ended_at: DateTime<Utc>,
) -> Result<(), ApiError> {
    sqlx::query(
        r#"INSERT INTO timer_segments
           (id, timer_id, user_id, task_id, started_at, ended_at)
           VALUES ($1, $2, $3, $4, $5, $6)"#,
    )
    .bind(Uuid::new_v4())
    .bind(timer.id)
    .bind(user_id)
    .bind(timer.task_id)
    .bind(started_at)
    .bind(ended_at)
    .execute(&mut **tx)
    .await
    .map_err(ApiError::from_db)?;
    Ok(())
}

async fn fetch_active_for_update(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
) -> Result<Option<TimerRow>, ApiError> {
    sqlx::query_as::<_, TimerRow>(
        r#"SELECT id, task_id, status, started_at, segment_started_at,
                  accumulated_milliseconds
           FROM timers
           WHERE user_id = $1 AND status IN ('running', 'paused')
           FOR UPDATE"#,
    )
    .bind(user_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(ApiError::from_db)
}

fn response_from_row(timer: Option<TimerRow>, now: DateTime<Utc>) -> TimerResponse {
    let elapsed_seconds = timer
        .as_ref()
        .map(|timer| {
            let live_ms = timer
                .segment_started_at
                .map(|start| now.signed_duration_since(start).num_milliseconds().max(0))
                .unwrap_or(0);
            (timer.accumulated_milliseconds + live_ms) / 1000
        })
        .unwrap_or(0);
    let timer = timer.map(|timer| TimerDto {
        id: timer.id,
        task_id: timer.task_id,
        status: timer.status,
        started_at: timer.started_at,
        segment_started_at: timer.segment_started_at,
        accumulated_seconds: timer.accumulated_milliseconds / 1000,
    });
    TimerResponse {
        timer,
        server_now: now,
        elapsed_seconds,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn running_response_uses_server_wall_clock() {
        let started = "2026-07-21T01:00:00Z".parse().unwrap();
        let now = "2026-07-21T01:00:05.750Z".parse().unwrap();
        let response = response_from_row(
            Some(TimerRow {
                id: Uuid::nil(),
                task_id: Uuid::nil(),
                status: "running".to_string(),
                started_at: started,
                segment_started_at: Some(started),
                accumulated_milliseconds: 1250,
            }),
            now,
        );
        assert_eq!(response.elapsed_seconds, 7);
        assert_eq!(response.timer.unwrap().accumulated_seconds, 1);
    }
}
