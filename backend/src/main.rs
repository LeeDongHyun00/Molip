use molip_api::{app, config::Config, AppState};
use sqlx::postgres::PgPoolOptions;
use tokio::net::TcpListener;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "molip_api=info,tower_http=info".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = Config::from_env()?;
    let address = config.address()?;
    let pool = PgPoolOptions::new()
        .max_connections(config.database_max_connections)
        .connect(&config.database_url)
        .await?;
    if config.run_migrations_on_start {
        sqlx::migrate!().run(&pool).await?;
    }
    let state = AppState::new(pool, config).await?;
    let listener = TcpListener::bind(&address).await?;
    tracing::info!(%address, "Molip API listening");
    axum::serve(listener, app(state)?).await?;
    Ok(())
}
