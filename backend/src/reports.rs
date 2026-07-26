use axum::{
    extract::{Query, State},
    http::HeaderMap,
    Json,
};
use chrono::{
    DateTime, Datelike, Duration, LocalResult, NaiveDate, NaiveDateTime, TimeZone, Utc, Weekday,
};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    auth::{require_auth, validate_timezone},
    error::ApiError,
    AppState,
};

#[derive(Debug, Deserialize, Default)]
pub struct DailyQuery {
    #[serde(default)]
    date: Option<NaiveDate>,
}

#[derive(Debug, Deserialize, Default)]
pub struct WeeklyQuery {
    #[serde(default)]
    week_start: Option<NaiveDate>,
}

#[derive(Debug, FromRow, Serialize)]
pub struct ReportTask {
    pub task_id: Uuid,
    pub title: String,
    pub seconds: i64,
}

#[derive(Debug, Serialize)]
pub struct Report {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<NaiveDate>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub week_start: Option<NaiveDate>,
    pub total_seconds: i64,
    pub completed_tasks: i64,
    pub tasks: Vec<ReportTask>,
}

pub async fn daily(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<DailyQuery>,
) -> Result<Json<Report>, ApiError> {
    let auth = require_auth(&state, &headers).await?;
    let timezone = validate_timezone(&auth.user.timezone)?;
    let date = query
        .date
        .unwrap_or_else(|| Utc::now().with_timezone(&timezone).date_naive());
    let (start, end) = local_day_bounds(timezone, date)?;
    Ok(Json(
        build_report(&state, auth.user.id, start, end, Some(date), None).await?,
    ))
}

pub async fn weekly(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<WeeklyQuery>,
) -> Result<Json<Report>, ApiError> {
    let auth = require_auth(&state, &headers).await?;
    let timezone = validate_timezone(&auth.user.timezone)?;
    let local_today = Utc::now().with_timezone(&timezone).date_naive();
    let week_start = query.week_start.unwrap_or_else(|| {
        local_today - Duration::days(local_today.weekday().num_days_from_monday() as i64)
    });
    if week_start.weekday() != Weekday::Mon {
        return Err(ApiError::validation("week_start must be a Monday"));
    }
    let week_end = week_start
        .checked_add_signed(Duration::days(7))
        .ok_or_else(|| ApiError::validation("week_start is out of range"))?;
    let start = local_midnight(timezone, week_start)?;
    let end = local_midnight(timezone, week_end)?;
    Ok(Json(
        build_report(&state, auth.user.id, start, end, None, Some(week_start)).await?,
    ))
}

async fn build_report(
    state: &AppState,
    user_id: Uuid,
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    date: Option<NaiveDate>,
    week_start: Option<NaiveDate>,
) -> Result<Report, ApiError> {
    // Each closed running segment and the current open segment is clipped to [start, end).
    // Paused wall-clock time is never included, including across local midnight/DST changes.
    let tasks = sqlx::query_as::<_, ReportTask>(
        r#"WITH report_now AS (
               SELECT clock_timestamp() AS now
           ), intervals AS (
               SELECT task_id, started_at, ended_at
               FROM timer_segments
               WHERE user_id = $1 AND ended_at > $2 AND started_at < $3
               UNION ALL
               SELECT task_id, segment_started_at, LEAST((SELECT now FROM report_now), $3)
               FROM timers
               WHERE user_id = $1 AND status = 'running'
                 AND segment_started_at < $3 AND (SELECT now FROM report_now) > $2
           ), clipped AS (
               SELECT task_id, GREATEST(started_at, $2) AS clipped_start,
                      LEAST(ended_at, $3) AS clipped_end
               FROM intervals
           )
           SELECT t.id AS task_id, t.title,
                  floor(sum(extract(epoch FROM (c.clipped_end - c.clipped_start))))::bigint AS seconds
           FROM clipped c JOIN tasks t ON t.id = c.task_id AND t.user_id = $1
           WHERE c.clipped_end > c.clipped_start
           GROUP BY t.id, t.title
           ORDER BY seconds DESC, t.id"#,
    )
    .bind(user_id)
    .bind(start)
    .bind(end)
    .fetch_all(&state.pool)
    .await
    .map_err(ApiError::from_db)?;
    let completed_tasks = sqlx::query_scalar::<_, i64>(
        r#"SELECT count(*)::bigint FROM tasks
           WHERE user_id = $1 AND completed_at >= $2 AND completed_at < $3"#,
    )
    .bind(user_id)
    .bind(start)
    .bind(end)
    .fetch_one(&state.pool)
    .await
    .map_err(ApiError::from_db)?;
    Ok(Report {
        date,
        week_start,
        total_seconds: tasks.iter().map(|task| task.seconds).sum(),
        completed_tasks,
        tasks,
    })
}

pub fn local_day_bounds(
    timezone: Tz,
    date: NaiveDate,
) -> Result<(DateTime<Utc>, DateTime<Utc>), ApiError> {
    let next = date
        .succ_opt()
        .ok_or_else(|| ApiError::validation("date is out of range"))?;
    Ok((
        local_midnight(timezone, date)?,
        local_midnight(timezone, next)?,
    ))
}

fn local_midnight(timezone: Tz, date: NaiveDate) -> Result<DateTime<Utc>, ApiError> {
    let midnight = date
        .and_hms_opt(0, 0, 0)
        .ok_or_else(|| ApiError::validation("date is out of range"))?;
    resolve_local(timezone, midnight).map(|date_time| date_time.with_timezone(&Utc))
}

fn resolve_local(timezone: Tz, value: NaiveDateTime) -> Result<DateTime<Tz>, ApiError> {
    match timezone.from_local_datetime(&value) {
        LocalResult::Single(result) => Ok(result),
        LocalResult::Ambiguous(first, second) => Ok(first.min(second)),
        LocalResult::None => {
            // A few historical zones transition at midnight. Choose the first valid local
            // instant after the gap instead of assuming every civil day has 24 hours.
            (1..=180)
                .find_map(|minutes| {
                    let shifted = value + Duration::minutes(minutes);
                    match timezone.from_local_datetime(&shifted) {
                        LocalResult::Single(result) => Some(result),
                        LocalResult::Ambiguous(first, second) => Some(first.min(second)),
                        LocalResult::None => None,
                    }
                })
                .ok_or_else(|| ApiError::validation("local date cannot be represented in timezone"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seoul_day_uses_local_boundary() {
        let date = NaiveDate::from_ymd_opt(2026, 7, 21).unwrap();
        let (start, end) = local_day_bounds(chrono_tz::Asia::Seoul, date).unwrap();
        assert_eq!(start.to_rfc3339(), "2026-07-20T15:00:00+00:00");
        assert_eq!(end.signed_duration_since(start).num_hours(), 24);
    }

    #[test]
    fn new_york_spring_day_is_23_hours() {
        let date = NaiveDate::from_ymd_opt(2026, 3, 8).unwrap();
        let (start, end) = local_day_bounds(chrono_tz::America::New_York, date).unwrap();
        assert_eq!(end.signed_duration_since(start).num_hours(), 23);
    }

    #[test]
    fn new_york_fall_day_is_25_hours() {
        let date = NaiveDate::from_ymd_opt(2026, 11, 1).unwrap();
        let (start, end) = local_day_bounds(chrono_tz::America::New_York, date).unwrap();
        assert_eq!(end.signed_duration_since(start).num_hours(), 25);
    }
}
