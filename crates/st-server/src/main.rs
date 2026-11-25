use std::net::SocketAddr;

use axum::{Json, Router, routing::get};
use serde::Serialize;
use st_domain::CardSpec;
use tower_http::trace::TraceLayer;
use tracing_subscriber::{EnvFilter, fmt};

#[derive(Debug, Serialize)]
struct PingResponse {
    status: &'static str,
    service: &'static str,
    version: &'static str,
    supported_card_specs: [CardSpec; 3],
}

async fn ping() -> Json<PingResponse> {
    Json(PingResponse {
        status: "ok",
        service: "RustyTavern",
        version: env!("CARGO_PKG_VERSION"),
        supported_card_specs: [CardSpec::V1, CardSpec::V2, CardSpec::V3],
    })
}

/// Builds the Axum application router with middleware and core routes.
pub fn build_router() -> Router {
    Router::new()
        .route("/api/ping", get(ping))
        .layer(TraceLayer::new_for_http())
}

#[tokio::main]
async fn main() {
    fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let addr = SocketAddr::from(([127, 0, 0, 1], 8000));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP listener");

    tracing::info!("RustyTavern listening on http://{}", addr);

    axum::serve(listener, build_router())
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server error");
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
    tracing::info!("Shutdown signal received");
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::{Body, to_bytes},
        http::{Request, StatusCode},
    };
    use tower::ServiceExt;

    #[tokio::test]
    async fn ping_returns_ok_json() {
        let app = build_router();
        let response = app
            .oneshot(
                Request::builder()
                    .uri("/api/ping")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["status"], "ok");
        assert_eq!(json["service"], "RustyTavern");
        assert_eq!(json["supported_card_specs"], serde_json::json!(["v1", "v2", "v3"]));
    }
}
