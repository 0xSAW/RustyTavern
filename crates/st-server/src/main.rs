use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde::{Deserialize, Serialize};
use st_domain::CardSpec;
use st_storage::{
    AppSettings, CharacterSummary, ServerConfig, UserStore, WorldSummary, list_user_handles,
    sanitize_user_handle,
};
use tower_http::{services::ServeDir, trace::TraceLayer};
use tracing_subscriber::{EnvFilter, fmt};

#[derive(Clone)]
pub struct ServerState {
    pub store: Arc<Mutex<UserStore>>,
    pub data_root: PathBuf,
    pub config_path: PathBuf,
}

#[derive(Debug, Serialize)]
struct PingResponse {
    status: &'static str,
    service: &'static str,
    version: &'static str,
    supported_card_specs: [CardSpec; 3],
    active_user: String,
    port: u16,
}

#[derive(Debug, Serialize)]
struct UsersResponse {
    active_user: String,
    users: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct SwitchUserBody {
    user_handle: String,
}

#[derive(Debug, Serialize)]
struct ApiErrorBody {
    error: String,
}

struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(ApiErrorBody { error: self.1 })).into_response()
    }
}

fn api_err<E: std::fmt::Display>(status: StatusCode, err: E) -> ApiError {
    ApiError(status, err.to_string())
}

fn resolve_data_root() -> PathBuf {
    if let Ok(env_path) = std::env::var("RUSTYTAVERN_DATA") {
        return PathBuf::from(env_path);
    }
    if let Some(local_data) = dirs_next::data_local_dir() {
        return local_data.join("RustyTavern").join("data");
    }
    PathBuf::from("data")
}

fn resolve_ui_dir() -> PathBuf {
    if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
        let candidate = PathBuf::from(manifest_dir)
            .join("..")
            .join("st-desktop")
            .join("ui");
        if candidate.join("index.html").exists() {
            return candidate;
        }
    }
    let fallback = PathBuf::from("crates").join("st-desktop").join("ui");
    if fallback.join("index.html").exists() {
        return fallback;
    }
    PathBuf::from("ui")
}

async fn ping(State(state): State<ServerState>) -> Json<PingResponse> {
    let cfg = ServerConfig::load_or_create(&state.config_path).unwrap_or_default();
    Json(PingResponse {
        status: "ok",
        service: "RustyTavern",
        version: env!("CARGO_PKG_VERSION"),
        supported_card_specs: [CardSpec::V1, CardSpec::V2, CardSpec::V3],
        active_user: cfg.active_user,
        port: cfg.port,
    })
}

async fn get_config(State(state): State<ServerState>) -> Result<Json<ServerConfig>, ApiError> {
    ServerConfig::load_or_create(&state.config_path)
        .map(Json)
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))
}

async fn update_config(
    State(state): State<ServerState>,
    Json(mut cfg): Json<ServerConfig>,
) -> Result<Json<ServerConfig>, ApiError> {
    cfg.active_user =
        sanitize_user_handle(&cfg.active_user).unwrap_or_else(|_| "default-user".to_string());
    cfg.save(&state.config_path)
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(cfg))
}

async fn get_users(State(state): State<ServerState>) -> Result<Json<UsersResponse>, ApiError> {
    let users = list_user_handles(&state.data_root)
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let cfg = ServerConfig::load_or_create(&state.config_path).unwrap_or_default();
    Ok(Json(UsersResponse {
        active_user: cfg.active_user,
        users,
    }))
}

async fn switch_user(
    State(state): State<ServerState>,
    Json(body): Json<SwitchUserBody>,
) -> Result<Json<UsersResponse>, ApiError> {
    let clean = sanitize_user_handle(&body.user_handle)
        .map_err(|e| api_err(StatusCode::BAD_REQUEST, e))?;
    let next = UserStore::open(&state.data_root, &clean)
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    {
        let mut guard = state
            .store
            .lock()
            .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
        *guard = next;
    }
    let mut cfg = ServerConfig::load_or_create(&state.config_path).unwrap_or_default();
    cfg.active_user = clean.clone();
    let _ = cfg.save(&state.config_path);
    let users = list_user_handles(&state.data_root)
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(UsersResponse {
        active_user: clean,
        users,
    }))
}

async fn get_settings(State(state): State<ServerState>) -> Result<Json<AppSettings>, ApiError> {
    let store = state
        .store
        .lock()
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    store
        .load_settings()
        .map(Json)
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))
}

async fn save_settings(
    State(state): State<ServerState>,
    Json(settings): Json<AppSettings>,
) -> Result<StatusCode, ApiError> {
    let store = state
        .store
        .lock()
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    store
        .save_settings(&settings)
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_characters(
    State(state): State<ServerState>,
) -> Result<Json<Vec<CharacterSummary>>, ApiError> {
    let store = state
        .store
        .lock()
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    store
        .list_characters()
        .map(Json)
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))
}

async fn get_worlds(State(state): State<ServerState>) -> Result<Json<Vec<WorldSummary>>, ApiError> {
    let store = state
        .store
        .lock()
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    store
        .list_worlds()
        .map(Json)
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, e))
}

/// Builds the Axum application router with API endpoints and static UI serving.
pub fn build_router(state: ServerState) -> Router {
    let ui_dir = resolve_ui_dir();
    Router::new()
        .route("/api/ping", get(ping))
        .route("/api/config", get(get_config).put(update_config))
        .route("/api/users", get(get_users))
        .route("/api/users/switch", post(switch_user))
        .route("/api/settings", get(get_settings).put(save_settings))
        .route("/api/characters", get(get_characters))
        .route("/api/worlds", get(get_worlds))
        .route("/api/settings/apply", put(save_settings))
        .fallback_service(ServeDir::new(ui_dir))
        .with_state(state)
        .layer(TraceLayer::new_for_http())
}

#[tokio::main]
async fn main() {
    fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let data_root = resolve_data_root();
    let _ = st_domain::preload_hf_tokenizers_dir(&data_root.join("tokenizers"));
    let config_path = data_root.join("config.yaml");
    let mut cfg = ServerConfig::load_or_create(&config_path).unwrap_or_default();

    let args: Vec<String> = std::env::args().collect();
    if let Some(pos) = args.iter().position(|a| a == "--port")
        && let Some(port_str) = args.get(pos + 1)
        && let Ok(port) = port_str.parse::<u16>()
    {
        cfg.port = port;
    }

    let active_user = sanitize_user_handle(&cfg.active_user)
        .unwrap_or_else(|_| "default-user".to_string());
    let store = UserStore::open(&data_root, &active_user).expect("failed to initialize UserStore");
    let state = ServerState {
        store: Arc::new(Mutex::new(store)),
        data_root,
        config_path,
    };

    let host = if cfg.listen {
        [0, 0, 0, 0]
    } else {
        [127, 0, 0, 1]
    };
    let addr = SocketAddr::from((host, cfg.port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP listener");

    tracing::info!(
        "RustyTavern Server listening on http://{} (user={})",
        addr,
        active_user
    );

    axum::serve(listener, build_router(state))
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

    fn test_state() -> (ServerState, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "rustytavern_server_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let store = UserStore::open(&dir, "default-user").unwrap();
        let cfg_path = dir.join("config.yaml");
        let _ = ServerConfig::load_or_create(&cfg_path).unwrap();
        (
            ServerState {
                store: Arc::new(Mutex::new(store)),
                data_root: dir.clone(),
                config_path: cfg_path,
            },
            dir,
        )
    }

    #[tokio::test]
    async fn ping_and_config_routes_work() {
        let (state, dir) = test_state();
        let app = build_router(state);

        let response = app
            .clone()
            .oneshot(Request::builder().uri("/api/ping").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["status"], "ok");
        assert_eq!(json["active_user"], "default-user");
        assert_eq!(json["supported_card_specs"], serde_json::json!(["v1", "v2", "v3"]));

        let users_res = app
            .oneshot(Request::builder().uri("/api/users").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(users_res.status(), StatusCode::OK);
        let _ = std::fs::remove_dir_all(dir);
    }
}
