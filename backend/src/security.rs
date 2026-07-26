use axum::{
    body::Body,
    extract::{Request, State},
    http::{header, Method},
    middleware::Next,
    response::{IntoResponse, Response},
};

use crate::{error::ApiError, AppState};

pub async fn enforce_write_origin(
    State(state): State<AppState>,
    request: Request<Body>,
    next: Next,
) -> Result<Response, ApiError> {
    if matches!(
        *request.method(),
        Method::GET | Method::HEAD | Method::OPTIONS
    ) {
        return Ok(next.run(request).await);
    }

    let bodyless_logout = request.uri().path().ends_with("/auth/logout");
    if request.method() != Method::DELETE && !bodyless_logout {
        let content_type = request
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default();
        if !content_type
            .split(';')
            .next()
            .is_some_and(|value| value.trim().eq_ignore_ascii_case("application/json"))
        {
            return Err(ApiError::new(
                axum::http::StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "unsupported_media_type",
                "Mutating requests must use application/json",
            ));
        }
    }

    match request.headers().get(header::ORIGIN) {
        Some(origin) => {
            let origin = origin
                .to_str()
                .map_err(|_| ApiError::forbidden("Invalid Origin header"))?;
            if !state
                .config
                .frontend_origins
                .iter()
                .any(|allowed| allowed == origin)
            {
                return Err(ApiError::forbidden("Origin is not allowed"));
            }
        }
        None if !state.config.allow_missing_origin => {
            return Err(ApiError::forbidden("Origin header is required"));
        }
        None => {}
    }

    Ok(next.run(request).await)
}

pub async fn no_store(request: Request<Body>, next: Next) -> Response {
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

pub async fn normalize_error_responses(request: Request<Body>, next: Next) -> Response {
    let response = next.run(request).await;
    let status = response.status();
    let is_json = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("application/json"));
    if !status.is_client_error() && !status.is_server_error() || is_json {
        return response;
    }

    let (code, message) = match status {
        axum::http::StatusCode::BAD_REQUEST => ("invalid_request", "The request is malformed"),
        axum::http::StatusCode::METHOD_NOT_ALLOWED => ("method_not_allowed", "Method not allowed"),
        axum::http::StatusCode::UNSUPPORTED_MEDIA_TYPE => {
            ("unsupported_media_type", "Content type is not supported")
        }
        axum::http::StatusCode::UNPROCESSABLE_ENTITY => {
            ("validation_error", "The request contains invalid fields")
        }
        _ => ("request_error", "The request could not be completed"),
    };
    ApiError::new(status, code, message).into_response()
}
