# syntax=docker/dockerfile:1
# PayRecon-owned. Builds the official engine, unmodified, from an upstream tag checked out as the
# build context; .github/workflows/payrecon-engine-image.yml publishes it to GHCR.
FROM rust:slim-bookworm@sha256:bb875b0f8ce726053e259034848c471840e96bfe591fd52556178ae9a05e6126 AS builder
RUN apt-get update && apt-get install -y --no-install-recommends build-essential curl libpq-dev libssl-dev pkg-config cmake git && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/usr/local/cargo/git --mount=type=cache,target=/app/target cargo build --locked --release -p recon --bin recon && cp target/release/recon /tmp/recon

FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
ARG VERSION
ARG REVISION
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libpq5 curl && rm -rf /var/lib/apt/lists/* && useradd --system --user-group appuser && mkdir -p /app/storage /app/logs && chown -R appuser:appuser /app
WORKDIR /app
COPY --from=builder /tmp/recon /app/recon
# Migrations of the same tag, for consumers that apply them without the source.
COPY migrations /app/migrations
LABEL org.opencontainers.image.source="https://github.com/DEV-ASSESSORIA-TECH/payrecon-reconciliation-engine" \
      org.opencontainers.image.url="https://github.com/juspay/hyperswitch-reconciliation" \
      org.opencontainers.image.title="payrecon-reconciliation-engine" \
      org.opencontainers.image.description="Official Hyperswitch Reconciliation engine, unmodified, built for PayRecon" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"
USER appuser
CMD ["./recon", "--config-path", "/app/config/recon.toml"]
