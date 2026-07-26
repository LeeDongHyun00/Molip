use std::env;

use axum::{
    body::{to_bytes, Body},
    http::{header, Method, Request, StatusCode},
    Router,
};
use chrono::{Datelike, Duration, Utc};
use molip_api::{
    app,
    config::{Config, SameSite},
    reports::local_day_bounds,
    AppState,
};
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use uuid::Uuid;

#[derive(Clone)]
struct ClientSession {
    cookie: String,
    csrf: String,
}

#[tokio::test]
async fn postgres_end_to_end_isolation_crud_timer_and_reports() {
    dotenvy::dotenv().ok();
    let Some(database_url) = env::var("TEST_DATABASE_URL").ok() else {
        eprintln!("TEST_DATABASE_URL is not set; PostgreSQL integration scenario was skipped");
        return;
    };
    let pool = PgPoolOptions::new()
        .max_connections(12)
        .connect(&database_url)
        .await
        .expect("connect to TEST_DATABASE_URL");
    let database_name: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(&pool)
        .await
        .expect("read test database name");
    assert_eq!(
        database_name, "molip_test",
        "refusing to truncate a database other than molip_test"
    );
    sqlx::migrate!().run(&pool).await.expect("run migrations");
    sqlx::query(
        "TRUNCATE idempotency_keys, timer_segments, timers, tasks, projects, sessions, users CASCADE",
    )
    .execute(&pool)
    .await
    .expect("clean test database");

    let config = Config {
        database_url,
        host: "127.0.0.1".to_string(),
        port: 0,
        app_env: "test".to_string(),
        frontend_origins: vec!["http://localhost:3000".to_string()],
        cookie_secure: false,
        cookie_same_site: SameSite::Lax,
        session_ttl_hours: 1,
        allow_missing_origin: false,
        auth_provider: "local-password".to_string(),
        run_migrations_on_start: false,
        database_max_connections: 12,
    };
    let state = AppState::new(pool.clone(), config).await.unwrap();
    let router = app(state).unwrap();

    let suffix = Uuid::new_v4();
    let alice_email = format!("alice-{suffix}@example.com");
    let bob_email = format!("bob-{suffix}@example.com");
    let (alice, alice_user) = register(
        &router,
        &alice_email,
        "correct horse battery staple",
        "Asia/Seoul",
    )
    .await;
    let (bob, _) = register(&router, &bob_email, "correct horse battery staple", "UTC").await;

    let (_, alice_project) = request_json(
        &router,
        Method::POST,
        "/api/v1/projects",
        Some(&alice),
        Some(json!({"name":"Alice project","color":"#123ABC"})),
        Some("project-alice-create"),
    )
    .await;
    let (status, replayed_project) = request_json(
        &router,
        Method::POST,
        "/api/v1/projects",
        Some(&alice),
        Some(json!({"name":"Alice project","color":"#123ABC"})),
        Some("project-alice-create"),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(replayed_project, alice_project);
    let alice_project_id = alice_project["id"].as_str().unwrap();
    let (_, bob_project) = request_json(
        &router,
        Method::POST,
        "/api/v1/projects",
        Some(&bob),
        Some(json!({"name":"Bob project"})),
        Some("project-bob-create"),
    )
    .await;
    let bob_project_id = bob_project["id"].as_str().unwrap();

    let (status, listed) = request_json(
        &router,
        Method::GET,
        "/api/v1/projects",
        Some(&alice),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed["projects"].as_array().unwrap().len(), 1);
    assert_eq!(listed["projects"][0]["id"], alice_project_id);

    let concurrent_project_one = request_json(
        &router,
        Method::POST,
        "/api/v1/projects",
        Some(&alice),
        Some(json!({"name":"Concurrent project"})),
        Some("project-concurrent-create"),
    );
    let concurrent_project_two = request_json(
        &router,
        Method::POST,
        "/api/v1/projects",
        Some(&alice),
        Some(json!({"name":"Concurrent project"})),
        Some("project-concurrent-create"),
    );
    let (concurrent_project_one, concurrent_project_two) =
        tokio::join!(concurrent_project_one, concurrent_project_two);
    assert_eq!(concurrent_project_one.0, StatusCode::CREATED);
    assert_eq!(concurrent_project_two.0, StatusCode::CREATED);
    assert_eq!(concurrent_project_one.1, concurrent_project_two.1);

    let (status, error) = request_json(
        &router,
        Method::POST,
        "/api/v1/projects",
        Some(&alice),
        Some(json!({"name":"missing key"})),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error["error"]["code"], "idempotency_key_required");
    let (status, error) = request_json(
        &router,
        Method::POST,
        "/api/v1/projects",
        Some(&alice),
        Some(json!({"name":"short key"})),
        Some("short"),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["code"], "validation_error");

    let mut no_csrf = alice.clone();
    no_csrf.csrf.clear();
    let (status, error) = request_json(
        &router,
        Method::POST,
        "/api/v1/projects",
        Some(&no_csrf),
        Some(json!({"name":"must fail"})),
        Some("project-no-csrf"),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(error["error"]["code"], "forbidden");

    let (status, error) = request_json(
        &router,
        Method::POST,
        "/api/v1/tasks",
        Some(&alice),
        Some(json!({"title":"cross-owner","project_id":bob_project_id})),
        Some("task-cross-owner"),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(error["error"]["code"], "not_found");

    let (status, error) = request_json(
        &router,
        Method::POST,
        "/api/v1/tasks",
        Some(&alice),
        Some(json!({"title":"cross-path key"})),
        Some("project-alice-create"),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "conflict");

    let timezone = chrono_tz::Asia::Seoul;
    let today = Utc::now().with_timezone(&timezone).date_naive();
    let (today_start, today_end) = local_day_bounds(timezone, today).unwrap();
    let (_, task) = request_json(
        &router,
        Method::POST,
        "/api/v1/tasks",
        Some(&alice),
        Some(json!({
            "project_id": alice_project_id,
            "title":"Boundary task",
            "notes":"searchable needle",
            "estimate_minutes":25,
            "priority":4,
            "due_at":today_start,
            "scheduled_date":today
        })),
        Some("task-boundary-create"),
    )
    .await;
    let (status, replayed_task) = request_json(
        &router,
        Method::POST,
        "/api/v1/tasks",
        Some(&alice),
        Some(json!({
            "project_id": alice_project_id,
            "title":"Boundary task",
            "notes":"searchable needle",
            "estimate_minutes":25,
            "priority":4,
            "due_at":today_start,
            "scheduled_date":today
        })),
        Some("task-boundary-create"),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(replayed_task, task);
    let (status, error) = request_json(
        &router,
        Method::POST,
        "/api/v1/tasks",
        Some(&alice),
        Some(json!({"title":"different task"})),
        Some("task-boundary-create"),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "conflict");
    let task_id = task["id"].as_str().unwrap().to_string();
    let (_, outside_task) = request_json(
        &router,
        Method::POST,
        "/api/v1/tasks",
        Some(&alice),
        Some(json!({"title":"Tomorrow boundary","due_at":today_end})),
        Some("task-tomorrow-create"),
    )
    .await;
    let outside_id = outside_task["id"].as_str().unwrap();

    let (_, today_tasks) = request_json(
        &router,
        Method::GET,
        "/api/v1/tasks?today=true&q=needle&priority=4",
        Some(&alice),
        None,
        None,
    )
    .await;
    assert_eq!(today_tasks["tasks"].as_array().unwrap().len(), 1);
    assert_eq!(today_tasks["tasks"][0]["id"], task_id);
    assert_ne!(today_tasks["tasks"][0]["id"], outside_id);

    let (_, boundary_tasks) = request_json(
        &router,
        Method::GET,
        "/api/v1/tasks?today=true",
        Some(&alice),
        None,
        None,
    )
    .await;
    let boundary_ids = boundary_tasks["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|task| task["id"].as_str().unwrap())
        .collect::<Vec<_>>();
    assert!(boundary_ids.contains(&task_id.as_str()));
    assert!(!boundary_ids.contains(&outside_id));

    let (_, cleared) = request_json(
        &router,
        Method::PATCH,
        &format!("/api/v1/tasks/{task_id}"),
        Some(&alice),
        Some(json!({"project_id":null,"due_at":null,"scheduled_date":null})),
        None,
    )
    .await;
    assert!(cleared["project_id"].is_null());
    assert!(cleared["due_at"].is_null());
    assert!(cleared["scheduled_date"].is_null());

    let (status, updated_project) = request_json(
        &router,
        Method::PATCH,
        &format!("/api/v1/projects/{alice_project_id}"),
        Some(&alice),
        Some(json!({"name":"Alice project updated","color":null})),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated_project["name"], "Alice project updated");
    assert!(updated_project["color"].is_null());
    let (status, _) = request_json(
        &router,
        Method::DELETE,
        &format!("/api/v1/projects/{alice_project_id}"),
        Some(&alice),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = request_json(
        &router,
        Method::GET,
        &format!("/api/v1/projects/{alice_project_id}"),
        Some(&alice),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (_, disposable) = request_json(
        &router,
        Method::POST,
        "/api/v1/tasks",
        Some(&alice),
        Some(json!({"title":"Disposable"})),
        Some("task-disposable-create"),
    )
    .await;
    let disposable_id = disposable["id"].as_str().unwrap();
    let (status, updated) = request_json(
        &router,
        Method::PATCH,
        &format!("/api/v1/tasks/{disposable_id}"),
        Some(&alice),
        Some(json!({"title":"Disposable updated","estimate_minutes":10})),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["title"], "Disposable updated");
    let (status, _) = request_json(
        &router,
        Method::DELETE,
        &format!("/api/v1/tasks/{disposable_id}"),
        Some(&alice),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = request_json(
        &router,
        Method::GET,
        &format!("/api/v1/tasks/{disposable_id}"),
        Some(&alice),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    for completed in [true, true, false, false, true] {
        let (status, body) = request_json(
            &router,
            Method::POST,
            &format!("/api/v1/tasks/{task_id}/completion"),
            Some(&alice),
            Some(json!({"completed":completed})),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["completed_at"].is_null(), !completed);
    }

    let first = request_json(
        &router,
        Method::POST,
        "/api/v1/timers/start",
        Some(&alice),
        Some(json!({"task_id":task_id})),
        Some("concurrent-start-one"),
    );
    let second = request_json(
        &router,
        Method::POST,
        "/api/v1/timers/start",
        Some(&alice),
        Some(json!({"task_id":task_id})),
        Some("concurrent-start-two"),
    );
    let (first, second) = tokio::join!(first, second);
    let statuses = [first.0, second.0];
    assert_eq!(
        statuses
            .iter()
            .filter(|status| **status == StatusCode::OK)
            .count(),
        1
    );
    let (successful_key, successful_response) = if first.0 == StatusCode::OK {
        ("concurrent-start-one", first.1.clone())
    } else {
        ("concurrent-start-two", second.1.clone())
    };
    let (status, replayed) = request_json(
        &router,
        Method::POST,
        "/api/v1/timers/start",
        Some(&alice),
        Some(json!({"task_id":task_id})),
        Some(successful_key),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(replayed, successful_response);
    let (status, conflict) = request_json(
        &router,
        Method::POST,
        "/api/v1/timers/start",
        Some(&alice),
        Some(json!({"task_id":outside_id})),
        Some(successful_key),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(conflict["error"]["code"], "conflict");
    assert_eq!(
        statuses
            .iter()
            .filter(|status| **status == StatusCode::CONFLICT)
            .count(),
        1
    );

    let active_timer_id: Uuid =
        sqlx::query_scalar("SELECT id FROM timers WHERE user_id = $1 AND status = 'running'")
            .bind(Uuid::parse_str(alice_user["id"].as_str().unwrap()).unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::query(
        "UPDATE timers SET started_at = clock_timestamp() - interval '5 seconds', segment_started_at = clock_timestamp() - interval '5 seconds' WHERE id = $1",
    )
    .bind(active_timer_id)
    .execute(&pool)
    .await
    .unwrap();

    let (status, paused) = request_json(
        &router,
        Method::POST,
        "/api/v1/timers/pause",
        Some(&alice),
        Some(json!({})),
        Some("pause-once-key"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(paused["timer"]["status"], "paused");
    assert!(paused["elapsed_seconds"].as_i64().unwrap() >= 4);

    let (_, restored) = request_json(
        &router,
        Method::GET,
        "/api/v1/timers/current",
        Some(&alice),
        None,
        None,
    )
    .await;
    assert_eq!(restored["timer"]["id"], active_timer_id.to_string());
    assert_eq!(restored["timer"]["status"], "paused");

    request_json(
        &router,
        Method::POST,
        "/api/v1/timers/resume",
        Some(&alice),
        Some(json!({})),
        Some("resume-once-key"),
    )
    .await;
    sqlx::query(
        "UPDATE timers SET segment_started_at = clock_timestamp() - interval '3 seconds' WHERE id = $1",
    )
    .bind(active_timer_id)
    .execute(&pool)
    .await
    .unwrap();
    let (status, stopped) = request_json(
        &router,
        Method::POST,
        "/api/v1/timers/stop",
        Some(&alice),
        Some(json!({})),
        Some("stop-once-key"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(stopped["timer"].is_null());
    let accumulated_ms: i64 =
        sqlx::query_scalar("SELECT accumulated_milliseconds FROM timers WHERE id = $1")
            .bind(active_timer_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(accumulated_ms >= 7_000);

    let (_, tracked_task) = request_json(
        &router,
        Method::GET,
        &format!("/api/v1/tasks/{task_id}"),
        Some(&alice),
        None,
        None,
    )
    .await;
    assert!(tracked_task["tracked_seconds"].as_i64().unwrap() >= 7);

    let (_, current) = request_json(
        &router,
        Method::GET,
        "/api/v1/timers/current",
        Some(&alice),
        None,
        None,
    )
    .await;
    assert!(current["timer"].is_null());

    let (_, daily) = request_json(
        &router,
        Method::GET,
        &format!("/api/v1/reports/daily?date={today}"),
        Some(&alice),
        None,
        None,
    )
    .await;
    assert!(daily["total_seconds"].as_i64().unwrap() >= 7);
    assert_eq!(daily["tasks"][0]["task_id"], task_id);
    assert_eq!(daily["completed_tasks"], 1);
    let week_start = today - Duration::days(today.weekday().num_days_from_monday() as i64);
    let (status, weekly) = request_json(
        &router,
        Method::GET,
        &format!("/api/v1/reports/weekly?week_start={week_start}"),
        Some(&alice),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(weekly["total_seconds"].as_i64().unwrap() >= 7);
    let (_, bob_daily) = request_json(
        &router,
        Method::GET,
        "/api/v1/reports/daily",
        Some(&bob),
        None,
        None,
    )
    .await;
    assert_eq!(bob_daily["total_seconds"], 0);

    let (status, _) = request_json(
        &router,
        Method::POST,
        "/api/v1/auth/logout",
        Some(&bob),
        Some(json!({})),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = request_json(
        &router,
        Method::GET,
        "/api/v1/auth/me",
        Some(&bob),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (bob_again, logged_in_user) =
        login(&router, &bob_email, "correct horse battery staple").await;
    assert_eq!(logged_in_user["email"], bob_email);
    let (status, _) = request_json(
        &router,
        Method::GET,
        "/api/v1/auth/me",
        Some(&bob_again),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let malformed = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/projects")
        .header(header::ORIGIN, "http://localhost:3000")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::COOKIE, &alice.cookie)
        .header("x-csrf-token", &alice.csrf)
        .body(Body::from("{"))
        .unwrap();
    let response = router.clone().oneshot(malformed).await.unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert!(response.headers()[header::CONTENT_TYPE]
        .to_str()
        .unwrap()
        .starts_with("application/json"));
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    assert!(response
        .headers()
        .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN));
}

async fn register(
    router: &Router,
    email: &str,
    password: &str,
    timezone: &str,
) -> (ClientSession, Value) {
    let request = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/register")
        .header(header::ORIGIN, "http://localhost:3000")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({"email":email,"password":password,"timezone":timezone}).to_string(),
        ))
        .unwrap();
    let response = router.clone().oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::CREATED);
    let cookie = response.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();
    assert!(response.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .contains("HttpOnly"));
    let body = parse_body(response).await;
    (
        ClientSession {
            cookie,
            csrf: body["csrf_token"].as_str().unwrap().to_string(),
        },
        body["user"].clone(),
    )
}

async fn login(router: &Router, email: &str, password: &str) -> (ClientSession, Value) {
    let request = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/auth/login")
        .header(header::ORIGIN, "http://localhost:3000")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({"email":email,"password":password}).to_string(),
        ))
        .unwrap();
    let response = router.clone().oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let cookie = response.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();
    let body = parse_body(response).await;
    (
        ClientSession {
            cookie,
            csrf: body["csrf_token"].as_str().unwrap().to_string(),
        },
        body["user"].clone(),
    )
}

async fn request_json(
    router: &Router,
    method: Method,
    path: &str,
    client: Option<&ClientSession>,
    body: Option<Value>,
    idempotency_key: Option<&str>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method.clone()).uri(path);
    if method != Method::GET && method != Method::HEAD {
        builder = builder.header(header::ORIGIN, "http://localhost:3000");
    }
    if let Some(client) = client {
        builder = builder
            .header(header::COOKIE, &client.cookie)
            .header("x-csrf-token", &client.csrf);
    }
    if let Some(key) = idempotency_key {
        builder = builder.header("idempotency-key", key);
    }
    let body = match body {
        Some(body) => {
            builder = builder.header(header::CONTENT_TYPE, "application/json");
            Body::from(body.to_string())
        }
        None => Body::empty(),
    };
    let response = router
        .clone()
        .oneshot(builder.body(body).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let body = if status == StatusCode::NO_CONTENT {
        Value::Null
    } else {
        parse_body(response).await
    };
    (status, body)
}

async fn parse_body(response: axum::response::Response) -> Value {
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}
