use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    auth::{require_auth, require_auth_csrf},
    error::ApiError,
    idempotency, AppState,
};

#[derive(Debug, Deserialize, FromRow, Serialize)]
pub struct Project {
    pub id: Uuid,
    pub name: String,
    pub color: Option<String>,
}

#[derive(Serialize)]
pub struct ProjectList {
    projects: Vec<Project>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct CreateProject {
    name: String,
    #[serde(default)]
    color: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateProject {
    #[serde(default)]
    name: Option<String>,
    #[serde(default, with = "serde_with::rust::double_option")]
    color: Option<Option<String>>,
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<ProjectList>, ApiError> {
    let auth = require_auth(&state, &headers).await?;
    let projects = sqlx::query_as::<_, Project>(
        "SELECT id, name, color FROM projects WHERE user_id = $1 ORDER BY created_at, id",
    )
    .bind(auth.user.id)
    .fetch_all(&state.pool)
    .await
    .map_err(ApiError::from_db)?;
    Ok(Json(ProjectList { projects }))
}

pub async fn get_one(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<Project>, ApiError> {
    let auth = require_auth(&state, &headers).await?;
    let project = sqlx::query_as::<_, Project>(
        "SELECT id, name, color FROM projects WHERE id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(auth.user.id)
    .fetch_optional(&state.pool)
    .await
    .map_err(ApiError::from_db)?
    .ok_or_else(|| ApiError::not_found("Project"))?;
    Ok(Json(project))
}

pub async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateProject>,
) -> Result<(StatusCode, Json<Project>), ApiError> {
    let auth = require_auth_csrf(&state, &headers).await?;
    let key = idempotency::required_key(&headers)?;
    let hash = idempotency::request_hash("/projects", &input)?;
    let mut tx = state.pool.begin().await.map_err(ApiError::from_db)?;
    if let Some(replay) =
        idempotency::lock_and_replay(&mut tx, auth.user.id, &key, "/projects", &hash).await?
    {
        let (status, project) = idempotency::decode(replay)?;
        tx.commit().await.map_err(ApiError::from_db)?;
        return Ok((status, Json(project)));
    }
    let name = validate_name(&input.name)?;
    validate_color(input.color.as_deref())?;
    let project = sqlx::query_as::<_, Project>(
        r#"INSERT INTO projects (id, user_id, name, color)
           VALUES ($1, $2, $3, $4)
           RETURNING id, name, color"#,
    )
    .bind(Uuid::new_v4())
    .bind(auth.user.id)
    .bind(name)
    .bind(input.color)
    .fetch_one(&mut *tx)
    .await
    .map_err(ApiError::from_db)?;
    let response_body = serde_json::to_value(&project).expect("project response serializes");
    idempotency::store(
        &mut tx,
        auth.user.id,
        &key,
        "/projects",
        &hash,
        StatusCode::CREATED,
        &response_body,
    )
    .await?;
    tx.commit().await.map_err(ApiError::from_db)?;
    Ok((StatusCode::CREATED, Json(project)))
}

pub async fn update(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateProject>,
) -> Result<Json<Project>, ApiError> {
    let auth = require_auth_csrf(&state, &headers).await?;
    if input.name.is_none() && input.color.is_none() {
        return Err(ApiError::validation(
            "At least one project field is required",
        ));
    }
    let name = input.name.as_deref().map(validate_name).transpose()?;
    if let Some(color) = input.color.as_ref() {
        validate_color(color.as_deref())?;
    }
    let project = sqlx::query_as::<_, Project>(
        r#"UPDATE projects
           SET name = CASE WHEN $3 THEN $4 ELSE name END,
               color = CASE WHEN $5 THEN $6 ELSE color END,
               updated_at = clock_timestamp()
           WHERE id = $1 AND user_id = $2
           RETURNING id, name, color"#,
    )
    .bind(id)
    .bind(auth.user.id)
    .bind(input.name.is_some())
    .bind(name)
    .bind(input.color.is_some())
    .bind(input.color.flatten())
    .fetch_optional(&state.pool)
    .await
    .map_err(ApiError::from_db)?
    .ok_or_else(|| ApiError::not_found("Project"))?;
    Ok(Json(project))
}

pub async fn delete_one(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let auth = require_auth_csrf(&state, &headers).await?;
    let mut tx = state.pool.begin().await.map_err(ApiError::from_db)?;
    let exists = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM projects WHERE id = $1 AND user_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(auth.user.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::from_db)?;
    if exists.is_none() {
        return Err(ApiError::not_found("Project"));
    }
    sqlx::query("UPDATE tasks SET project_id = NULL, updated_at = clock_timestamp() WHERE project_id = $1 AND user_id = $2")
        .bind(id)
        .bind(auth.user.id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::from_db)?;
    sqlx::query("DELETE FROM projects WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(auth.user.id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::from_db)?;
    tx.commit().await.map_err(ApiError::from_db)?;
    Ok(StatusCode::NO_CONTENT)
}

fn validate_name(value: &str) -> Result<String, ApiError> {
    let name = value.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return Err(ApiError::validation(
            "project name must be between 1 and 120 characters",
        ));
    }
    Ok(name.to_string())
}

fn validate_color(value: Option<&str>) -> Result<(), ApiError> {
    if let Some(color) = value {
        if color.len() != 7
            || !color.starts_with('#')
            || !color[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
        {
            return Err(ApiError::validation("color must use #RRGGBB format"));
        }
    }
    Ok(())
}
