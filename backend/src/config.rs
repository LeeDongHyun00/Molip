use std::{env, net::SocketAddr};

use crate::error::ApiError;

#[derive(Clone, Debug)]
pub struct Config {
    pub database_url: String,
    pub host: String,
    pub port: u16,
    pub app_env: String,
    pub frontend_origins: Vec<String>,
    pub cookie_secure: bool,
    pub cookie_same_site: SameSite,
    pub session_ttl_hours: i64,
    pub allow_missing_origin: bool,
    pub auth_provider: String,
    pub run_migrations_on_start: bool,
    pub database_max_connections: u32,
}

#[derive(Clone, Copy, Debug)]
pub enum SameSite {
    Lax,
    Strict,
    None,
}

impl SameSite {
    pub fn as_cookie_value(self) -> &'static str {
        match self {
            Self::Lax => "Lax",
            Self::Strict => "Strict",
            Self::None => "None",
        }
    }
}

impl Config {
    pub fn from_env() -> Result<Self, ApiError> {
        let app_env = env::var("APP_ENV").unwrap_or_else(|_| "local".to_string());
        let cookie_secure = parse_bool("COOKIE_SECURE", app_env != "local")?;
        let default_same_site = if cookie_secure { "none" } else { "lax" };
        let cookie_same_site = match env::var("COOKIE_SAME_SITE")
            .unwrap_or_else(|_| default_same_site.to_string())
            .to_ascii_lowercase()
            .as_str()
        {
            "lax" => SameSite::Lax,
            "strict" => SameSite::Strict,
            "none" => SameSite::None,
            _ => {
                return Err(ApiError::configuration(
                    "COOKIE_SAME_SITE must be lax, strict, or none",
                ))
            }
        };
        if matches!(cookie_same_site, SameSite::None) && !cookie_secure {
            return Err(ApiError::configuration(
                "COOKIE_SAME_SITE=none requires COOKIE_SECURE=true",
            ));
        }

        let origins = env::var("FRONTEND_ORIGIN")
            .unwrap_or_else(|_| "http://localhost:3000".to_string())
            .split(',')
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
            .collect::<Vec<_>>();
        if origins.is_empty() || origins.iter().any(|origin| origin == "*") {
            return Err(ApiError::configuration(
                "FRONTEND_ORIGIN must contain at least one exact origin and cannot use *",
            ));
        }

        let session_ttl_hours = parse_value("SESSION_TTL_HOURS", 168_i64)?;
        if !(1..=24 * 90).contains(&session_ttl_hours) {
            return Err(ApiError::configuration(
                "SESSION_TTL_HOURS must be between 1 and 2160",
            ));
        }

        Ok(Self {
            database_url: env::var("DATABASE_URL")
                .map_err(|_| ApiError::configuration("DATABASE_URL is required"))?,
            host: env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string()),
            port: parse_value("PORT", 8080_u16)?,
            app_env: app_env.clone(),
            frontend_origins: origins,
            cookie_secure,
            cookie_same_site,
            session_ttl_hours,
            allow_missing_origin: parse_bool("ALLOW_MISSING_ORIGIN", false)?,
            auth_provider: env::var("AUTH_PROVIDER")
                .unwrap_or_else(|_| "local-password".to_string()),
            run_migrations_on_start: parse_bool("RUN_MIGRATIONS_ON_START", app_env == "local")?,
            database_max_connections: {
                let value = parse_value("DATABASE_MAX_CONNECTIONS", 10_u32)?;
                if !(1..=100).contains(&value) {
                    return Err(ApiError::configuration(
                        "DATABASE_MAX_CONNECTIONS must be between 1 and 100",
                    ));
                }
                value
            },
        })
    }

    pub fn address(&self) -> Result<SocketAddr, ApiError> {
        format!("{}:{}", self.host, self.port)
            .parse()
            .map_err(|_| ApiError::configuration("HOST and PORT must form a socket address"))
    }

    pub fn cookie_name(&self) -> &'static str {
        if self.cookie_secure {
            "__Host-molip_session"
        } else {
            "molip_session"
        }
    }
}

fn parse_bool(name: &str, default: bool) -> Result<bool, ApiError> {
    match env::var(name) {
        Ok(value) => value
            .parse::<bool>()
            .map_err(|_| ApiError::configuration(format!("{name} must be true or false"))),
        Err(_) => Ok(default),
    }
}

fn parse_value<T>(name: &str, default: T) -> Result<T, ApiError>
where
    T: std::str::FromStr,
{
    match env::var(name) {
        Ok(value) => value
            .parse::<T>()
            .map_err(|_| ApiError::configuration(format!("{name} has an invalid value"))),
        Err(_) => Ok(default),
    }
}
