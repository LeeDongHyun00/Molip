# syntax=docker/dockerfile:1

FROM rust:1.88-bookworm AS builder

WORKDIR /build

COPY backend/Cargo.* ./backend/
COPY backend/src ./backend/src
COPY backend/migrations ./backend/migrations

RUN if [ -f backend/Cargo.lock ]; then \
        cargo build --locked --release --manifest-path backend/Cargo.toml; \
    else \
        cargo build --release --manifest-path backend/Cargo.toml; \
    fi

FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /build/backend/target/release/molip-api /usr/local/bin/molip-api

ENV HOST=0.0.0.0 \
    PORT=8080 \
    APP_ENV=production \
    COOKIE_SECURE=true \
    COOKIE_SAME_SITE=none \
    RUN_MIGRATIONS_ON_START=false \
    DATABASE_MAX_CONNECTIONS=10

EXPOSE 8080

USER 10001:10001

ENTRYPOINT ["/usr/local/bin/molip-api"]
