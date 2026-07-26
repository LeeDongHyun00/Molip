use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Postgres, QueryBuilder, Transaction};
use uuid::Uuid;

use crate::{
    auth::{require_auth, require_auth_csrf, validate_timezone},
    error::ApiError,
    idempotency,
    reports::local_day_bounds,
    AppState,
};

const TASK_SELECT: &str = r#"
    SELECT t.id, t.project_id, t.title, t.notes, t.estimate_minutes,
           t.priority, t.due_at, t.scheduled_date, t.completed_at,
           COALESCE((
               SELECT floor(sum(
                   timer.accumulated_milliseconds +
                   CASE WHEN timer.status = 'running'
                        THEN GREATEST(0, floor(extract(epoch FROM (clock_timestamp() - timer.segment_started_at)) * 1000)::bigint)
                        ELSE 0 END
               ) / 1000)::bigint
               FROM timers timer
               WHERE timer.task_id = t.id AND timer.user_id = t.user_id
           ), 0)::bigint AS tracked_seconds
    FROM tasks t
"#;

#[derive(Debug, Deserialize, FromRow, Serialize)]
pub struct Task {
    pub id: Uuid,
    pub project_id: Option<Uuid>,
    pub title: String,
    pub notes: String,
    pub estimate_minutes: i32,
    pub priority: i16,
    pub due_at: Option<DateTime<Utc>>,
    pub scheduled_date: Option<NaiveDate>,
    pub completed_at: Option<DateTime<Utc>>,
    pub tracked_seconds: i64,
}

#[derive(Serialize)]
pub struct TaskList {
    tasks: Vec<Task>,
}

#[derive(Debug, Deserialize, Default)]
pub struct TaskFilters {
    #[serde(default)]
    q: Option<String>,
    #[serde(default)]
    completed: Option<bool>,
    #[serde(default)]
    project_id: Option<Uuid>,
    #[serde(default)]
    priority: Option<i16>,
    #[serde(default)]
    today: Option<bool>,
    #[serde(default)]
    due_from: Option<String>,
    #[serde(default)]
    due_to: Option<String>,
    #[serde(default)]
    due_after: Option<String>,
    #[serde(default)]
    due_before: Option<String>,
    #[serde(default)]
    limit: Option<i64>,
    #[serde(default)]
    offset: Option<i64>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct CreateTask {
    #[serde(default)]
    project_id: Option<Uuid>,
    title: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    estimate_minutes: i32,
    #[serde(default = "default_priority")]
    priority: i16,
    #[serde(default)]
    due_at: Option<DateTime<Utc>>,
    #[serde(default)]
    scheduled_date: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateTask {
    #[serde(default, with = "serde_with::rust::double_option")]
    project_id: Option<Option<Uuid>>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    notes: Option<String>,
    #[serde(default)]
    estimate_minutes: Option<i32>,
    #[serde(default)]
    priority: Option<i16>,
    #[serde(default, with = "serde_with::rust::double_option")]
    due_at: Option<Option<DateTime<Utc>>>,
    #[serde(default, with = "serde_with::rust::double_option")]
    scheduled_date: Option<Option<NaiveDate>>,
}

#[derive(Debug, Deserialize)]
pub struct CompletionInput {
    completed: bool,
}

fn default_priority() -> i16 {
    2
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(filters): Query<TaskFilters>,
) -> Result<Json<TaskList>, ApiError> {
    let auth = require_auth(&state, &headers).await?;
    validate_filters(&filters)?;
    let timezone = validate_timezone(&auth.user.timezone)?;
    let mut builder = QueryBuilder::<Postgres>::new(TASK_SELECT);
    builder.push(" WHERE t.user_id = ").push_bind(auth.user.id);
    builder.push(" AND t.deleted_at IS NULL");

    if let Some(query) = filters
        .q
        .as_deref()
        .map(str::trim)
        .filter(|q| !q.is_empty())
    {
        builder
            .push(" AND (t.title ILIKE ")
            .push_bind(format!("%{query}%"));
        builder
            .push(" OR t.notes ILIKE ")
            .push_bind(format!("%{query}%"))
            .push(")");
    }
    if let Some(completed) = filters.completed {
        builder.push(if completed {
            " AND t.completed_at IS NOT NULL"
        } else {
            " AND t.completed_at IS NULL"
        });
    }
    if let Some(project_id) = filters.project_id {
        builder.push(" AND t.project_id = ").push_bind(project_id);
    }
    if let Some(priority) = filters.priority {
        builder.push(" AND t.priority = ").push_bind(priority);
    }
    if filters.today.unwrap_or(false) {
        let today = Utc::now().with_timezone(&timezone).date_naive();
        let (start, end) = local_day_bounds(timezone, today)?;
        builder
            .push(" AND (t.scheduled_date = ")
            .push_bind(today)
            .push(" OR (t.due_at >= ")
            .push_bind(start)
            .push(" AND t.due_at < ")
            .push_bind(end)
            .push("))");
    }

    let due_from = filters.due_from.as_deref().or(filters.due_after.as_deref());
    let due_to = filters.due_to.as_deref().or(filters.due_before.as_deref());
    if let Some(value) = due_from {
        let instant = parse_filter_boundary(value, timezone, false)?;
        builder.push(" AND t.due_at >= ").push_bind(instant);
    }
    if let Some(value) = due_to {
        let instant = parse_filter_boundary(value, timezone, true)?;
        builder.push(" AND t.due_at < ").push_bind(instant);
    }

    builder.push(
        " ORDER BY (t.completed_at IS NOT NULL), t.scheduled_date NULLS LAST, t.priority DESC, t.created_at DESC",
    );
    builder
        .push(" LIMIT ")
        .push_bind(filters.limit.unwrap_or(100))
        .push(" OFFSET ")
        .push_bind(filters.offset.unwrap_or(0));
    let tasks = builder
        .build_query_as::<Task>()
        .fetch_all(&state.pool)
        .await
        .map_err(ApiError::from_db)?;
    Ok(Json(TaskList { tasks }))
}

pub async fn get_one(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<Task>, ApiError> {
    let auth = require_auth(&state, &headers).await?;
    Ok(Json(fetch_task(&state, auth.user.id, id).await?))
}

pub async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateTask>,
) -> Result<(StatusCode, Json<Task>), ApiError> {
    let auth = require_auth_csrf(&state, &headers).await?;
    let key = idempotency::required_key(&headers)?;
    let hash = idempotency::request_hash("/tasks", &input)?;
    let mut tx = state.pool.begin().await.map_err(ApiError::from_db)?;
    if let Some(replay) =
        idempotency::lock_and_replay(&mut tx, auth.user.id, &key, "/tasks", &hash).await?
    {
        let (status, task) = idempotency::decode(replay)?;
        tx.commit().await.map_err(ApiError::from_db)?;
        return Ok((status, Json(task)));
    }
    let title = validate_title(&input.title)?;
    validate_task_values(&input.notes, input.estimate_minutes, input.priority)?;
    validate_project_tx(&mut tx, auth.user.id, input.project_id).await?;
    let id = Uuid::new_v4();
    sqlx::query(
        r#"INSERT INTO tasks
           (id, user_id, project_id, title, notes, estimate_minutes, priority, due_at, scheduled_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)"#,
    )
    .bind(id)
    .bind(auth.user.id)
    .bind(input.project_id)
    .bind(title)
    .bind(input.notes)
    .bind(input.estimate_minutes)
    .bind(input.priority)
    .bind(input.due_at)
    .bind(input.scheduled_date)
    .execute(&mut *tx)
    .await
    .map_err(ApiError::from_db)?;
    let task = fetch_task_tx(&mut tx, auth.user.id, id).await?;
    let response_body = serde_json::to_value(&task).expect("task response serializes");
    idempotency::store(
        &mut tx,
        auth.user.id,
        &key,
        "/tasks",
        &hash,
        StatusCode::CREATED,
        &response_body,
    )
    .await?;
    tx.commit().await.map_err(ApiError::from_db)?;
    Ok((StatusCode::CREATED, Json(task)))
}

pub async fn update(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateTask>,
) -> Result<Json<Task>, ApiError> {
    let auth = require_auth_csrf(&state, &headers).await?;
    if input.project_id.is_none()
        && input.title.is_none()
        && input.notes.is_none()
        && input.estimate_minutes.is_none()
        && input.priority.is_none()
        && input.due_at.is_none()
        && input.scheduled_date.is_none()
    {
        return Err(ApiError::validation("At least one task field is required"));
    }
    let title = input.title.as_deref().map(validate_title).transpose()?;
    if let Some(notes) = input.notes.as_deref() {
        validate_notes(notes)?;
    }
    if let Some(estimate) = input.estimate_minutes {
        validate_estimate(estimate)?;
    }
    if let Some(priority) = input.priority {
        validate_priority(priority)?;
    }
    if let Some(project_id) = input.project_id.flatten() {
        validate_project(&state, auth.user.id, Some(project_id)).await?;
    }

    let affected = sqlx::query(
        r#"UPDATE tasks SET
               project_id = CASE WHEN $3 THEN $4 ELSE project_id END,
               title = CASE WHEN $5 THEN $6 ELSE title END,
               notes = CASE WHEN $7 THEN $8 ELSE notes END,
               estimate_minutes = CASE WHEN $9 THEN $10 ELSE estimate_minutes END,
               priority = CASE WHEN $11 THEN $12 ELSE priority END,
               due_at = CASE WHEN $13 THEN $14 ELSE due_at END,
               scheduled_date = CASE WHEN $15 THEN $16 ELSE scheduled_date END,
               updated_at = clock_timestamp()
           WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL"#,
    )
    .bind(id)
    .bind(auth.user.id)
    .bind(input.project_id.is_some())
    .bind(input.project_id.flatten())
    .bind(input.title.is_some())
    .bind(title)
    .bind(input.notes.is_some())
    .bind(input.notes)
    .bind(input.estimate_minutes.is_some())
    .bind(input.estimate_minutes)
    .bind(input.priority.is_some())
    .bind(input.priority)
    .bind(input.due_at.is_some())
    .bind(input.due_at.flatten())
    .bind(input.scheduled_date.is_some())
    .bind(input.scheduled_date.flatten())
    .execute(&state.pool)
    .await
    .map_err(ApiError::from_db)?;
    if affected.rows_affected() == 0 {
        return Err(ApiError::not_found("Task"));
    }
    Ok(Json(fetch_task(&state, auth.user.id, id).await?))
}

pub async fn completion(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(input): Json<CompletionInput>,
) -> Result<Json<Task>, ApiError> {
    let auth = require_auth_csrf(&state, &headers).await?;
    let affected = sqlx::query(
        r#"UPDATE tasks
           SET completed_at = CASE
                   WHEN $3 AND completed_at IS NULL THEN clock_timestamp()
                   WHEN NOT $3 THEN NULL
                   ELSE completed_at END,
               updated_at = clock_timestamp()
           WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL"#,
    )
    .bind(id)
    .bind(auth.user.id)
    .bind(input.completed)
    .execute(&state.pool)
    .await
    .map_err(ApiError::from_db)?;
    if affected.rows_affected() == 0 {
        return Err(ApiError::not_found("Task"));
    }
    Ok(Json(fetch_task(&state, auth.user.id, id).await?))
}

pub async fn delete_one(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let auth = require_auth_csrf(&state, &headers).await?;
    let mut tx = state.pool.begin().await.map_err(ApiError::from_db)?;
    sqlx::query_scalar::<_, Uuid>("SELECT id FROM users WHERE id = $1 FOR UPDATE")
        .bind(auth.user.id)
        .fetch_one(&mut *tx)
        .await
        .map_err(ApiError::from_db)?;
    let exists = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM tasks WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL FOR UPDATE",
    )
    .bind(id)
    .bind(auth.user.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::from_db)?;
    if exists.is_none() {
        return Err(ApiError::not_found("Task"));
    }
    let active = sqlx::query_scalar::<_, bool>(
        r#"SELECT EXISTS(
               SELECT 1 FROM timers
               WHERE user_id = $1 AND task_id = $2 AND status IN ('running', 'paused')
           )"#,
    )
    .bind(auth.user.id)
    .bind(id)
    .fetch_one(&mut *tx)
    .await
    .map_err(ApiError::from_db)?;
    if active {
        return Err(ApiError::conflict(
            "Stop the active timer before deleting this task",
        ));
    }
    sqlx::query(
        r#"UPDATE tasks SET deleted_at = clock_timestamp(), updated_at = clock_timestamp()
           WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL"#,
    )
    .bind(id)
    .bind(auth.user.id)
    .execute(&mut *tx)
    .await
    .map_err(ApiError::from_db)?;
    tx.commit().await.map_err(ApiError::from_db)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn fetch_task(state: &AppState, user_id: Uuid, id: Uuid) -> Result<Task, ApiError> {
    let sql = format!("{TASK_SELECT} WHERE t.id = $1 AND t.user_id = $2 AND t.deleted_at IS NULL");
    sqlx::query_as::<_, Task>(&sql)
        .bind(id)
        .bind(user_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(ApiError::from_db)?
        .ok_or_else(|| ApiError::not_found("Task"))
}

async fn fetch_task_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    id: Uuid,
) -> Result<Task, ApiError> {
    let sql = format!("{TASK_SELECT} WHERE t.id = $1 AND t.user_id = $2 AND t.deleted_at IS NULL");
    sqlx::query_as::<_, Task>(&sql)
        .bind(id)
        .bind(user_id)
        .fetch_optional(&mut **tx)
        .await
        .map_err(ApiError::from_db)?
        .ok_or_else(|| ApiError::not_found("Task"))
}

async fn validate_project_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    project_id: Option<Uuid>,
) -> Result<(), ApiError> {
    let Some(project_id) = project_id else {
        return Ok(());
    };
    let exists = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE id = $1 AND user_id = $2)",
    )
    .bind(project_id)
    .bind(user_id)
    .fetch_one(&mut **tx)
    .await
    .map_err(ApiError::from_db)?;
    if !exists {
        return Err(ApiError::not_found("Project"));
    }
    Ok(())
}

async fn validate_project(
    state: &AppState,
    user_id: Uuid,
    project_id: Option<Uuid>,
) -> Result<(), ApiError> {
    let Some(project_id) = project_id else {
        return Ok(());
    };
    let exists = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE id = $1 AND user_id = $2)",
    )
    .bind(project_id)
    .bind(user_id)
    .fetch_one(&state.pool)
    .await
    .map_err(ApiError::from_db)?;
    if !exists {
        return Err(ApiError::not_found("Project"));
    }
    Ok(())
}

fn validate_filters(filters: &TaskFilters) -> Result<(), ApiError> {
    if filters.q.as_ref().is_some_and(|q| q.chars().count() > 200) {
        return Err(ApiError::validation("q must be at most 200 characters"));
    }
    if let Some(priority) = filters.priority {
        validate_priority(priority)?;
    }
    if !(1..=100).contains(&filters.limit.unwrap_or(100)) {
        return Err(ApiError::validation("limit must be between 1 and 100"));
    }
    if filters.offset.unwrap_or(0) < 0 {
        return Err(ApiError::validation("offset cannot be negative"));
    }
    Ok(())
}

fn parse_filter_boundary(
    value: &str,
    timezone: chrono_tz::Tz,
    upper: bool,
) -> Result<DateTime<Utc>, ApiError> {
    if let Ok(instant) = DateTime::parse_from_rfc3339(value) {
        return Ok(instant.with_timezone(&Utc));
    }
    let date = NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| ApiError::validation("due filters must use YYYY-MM-DD or RFC3339"))?;
    let boundary_date = if upper {
        date.succ_opt()
            .ok_or_else(|| ApiError::validation("due_to is out of range"))?
    } else {
        date
    };
    Ok(local_day_bounds(timezone, boundary_date)?.0)
}

fn validate_title(value: &str) -> Result<String, ApiError> {
    let title = value.trim();
    if title.is_empty() || title.chars().count() > 300 {
        return Err(ApiError::validation(
            "title must be between 1 and 300 characters",
        ));
    }
    Ok(title.to_string())
}

fn validate_task_values(notes: &str, estimate: i32, priority: i16) -> Result<(), ApiError> {
    validate_notes(notes)?;
    validate_estimate(estimate)?;
    validate_priority(priority)
}

fn validate_notes(value: &str) -> Result<(), ApiError> {
    if value.chars().count() > 5000 {
        return Err(ApiError::validation(
            "notes must be at most 5000 characters",
        ));
    }
    Ok(())
}

fn validate_estimate(value: i32) -> Result<(), ApiError> {
    if !(0..=10080).contains(&value) {
        return Err(ApiError::validation(
            "estimate_minutes must be between 0 and 10080",
        ));
    }
    Ok(())
}

fn validate_priority(value: i16) -> Result<(), ApiError> {
    if !(0..=4).contains(&value) {
        return Err(ApiError::validation("priority must be between 0 and 4"));
    }
    Ok(())
}
