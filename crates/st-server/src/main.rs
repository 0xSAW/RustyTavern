use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::{
    Json, Router,
    extract::{ConnectInfo, Request, State},
    http::{StatusCode, header},
    middleware::{self, Next},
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
    pub access: Arc<AccessPolicy>,
}

/// Which callers the server accepts. There is no authentication, so this is the whole
/// access control: loopback by default, and only the configured `whitelist` beyond that.
#[derive(Debug, Clone)]
pub struct AccessPolicy {
    /// `true` when bound to `0.0.0.0` (explicit `listen: true` opt-in).
    pub bind_all: bool,
    pub whitelist_mode: bool,
    pub whitelist: Vec<String>,
}

impl AccessPolicy {
    /// Loopback-only policy, the default and what the unit tests use.
    pub fn loopback() -> Self {
        Self {
            bind_all: false,
            whitelist_mode: true,
            whitelist: loopback_names(),
        }
    }

    /// Refuses to start when a world-reachable bind has no allowlist to enforce.
    pub fn from_config(cfg: &ServerConfig) -> Result<Self, String> {
        let whitelist: Vec<String> = cfg
            .whitelist
            .iter()
            .map(|entry| entry.trim().to_ascii_lowercase())
            .filter(|entry| !entry.is_empty())
            .collect();
        if !cfg.listen {
            return Ok(Self {
                bind_all: false,
                whitelist_mode: cfg.whitelist_mode,
                whitelist,
            });
        }
        if !cfg.whitelist_mode || whitelist.is_empty() {
            return Err(
                "listen: true binds 0.0.0.0, but the server has no authentication and the whitelist \
                 is not being enforced (whitelistMode must be true with at least one entry). \
                 Refusing to start: set listen: false to stay on 127.0.0.1, or fix config.yaml."
                    .to_string(),
            );
        }
        Ok(Self {
            bind_all: true,
            whitelist_mode: true,
            whitelist,
        })
    }

    fn allows_name(&self, name: &str) -> bool {
        self.whitelist_mode && self.whitelist.iter().any(|entry| entry == name)
    }

    /// Rejects callers that are neither loopback nor allowlisted, and cross-origin browser
    /// calls whose host is not allowlisted (the DNS-rebinding case on a loopback bind).
    pub fn check(
        &self,
        peer: Option<IpAddr>,
        host_header: Option<&str>,
        origin: Option<&str>,
    ) -> Result<(), String> {
        if let Some(ip) = peer
            && !ip.is_loopback()
            && !self.allows_name(&ip.to_string())
        {
            return Err(format!(
                "peer {ip} is not in the whitelist; the server only serves loopback or allowlisted clients"
            ));
        }
        if let Some(host) = host_header.map(host_name)
            && !self.bind_all
            && !is_loopback_host(&host)
            && !self.allows_name(&host)
        {
            return Err(format!(
                "Host '{host}' is not a loopback name; refusing to answer a rebound hostname"
            ));
        }
        let Some(origin) = origin else {
            return Ok(());
        };
        let host =
            origin_host(origin).ok_or_else(|| format!("malformed Origin header '{origin}'"))?;
        if is_loopback_host(&host) || self.allows_name(&host) {
            return Ok(());
        }
        Err(format!(
            "cross-origin request from '{host}' is not allowlisted; add it to whitelist in config.yaml"
        ))
    }
}

fn loopback_names() -> Vec<String> {
    vec![
        "127.0.0.1".to_string(),
        "::1".to_string(),
        "localhost".to_string(),
    ]
}

fn is_loopback_host(host: &str) -> bool {
    let host = host.trim().trim_matches(['[', ']']);
    host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<IpAddr>()
            .map(|ip| ip.is_loopback())
            .unwrap_or(false)
}

/// Host portion of a `Host` header, lowercased and without the port.
fn host_name(raw: &str) -> String {
    let raw = raw.trim();
    let without_port = if let Some(rest) = raw.strip_prefix('[') {
        rest.split(']').next().unwrap_or(rest)
    } else {
        match raw.rsplit_once(':') {
            Some((host, port)) if port.chars().all(|c| c.is_ascii_digit()) => host,
            _ => raw,
        }
    };
    without_port.trim_matches(['[', ']']).to_ascii_lowercase()
}

/// Host portion of an `Origin` header (`scheme://host[:port]`), or `None` when unusable.
fn origin_host(raw: &str) -> Option<String> {
    let rest = raw.trim().split_once("://").map(|(_, rest)| rest)?;
    let authority = rest
        .split(['/', '?', '#'])
        .next()
        .filter(|authority| !authority.is_empty())?;
    let authority = match authority.rsplit_once('@') {
        Some((_, host)) => host,
        None => authority,
    };
    let host = host_name(authority);
    if host.is_empty() || host == "null" {
        return None;
    }
    Some(host)
}

async fn guard_access(
    State(state): State<ServerState>,
    req: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let peer = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|info| info.0.ip());
    let host = header_str(&req, &header::HOST);
    let origin = header_str(&req, &header::ORIGIN);
    if let Err(reason) = state.access.check(peer, host.as_deref(), origin.as_deref()) {
        tracing::warn!(
            peer = ?peer,
            host = host.as_deref().unwrap_or(""),
            origin = origin.as_deref().unwrap_or(""),
            path = %req.uri().path(),
            "rejected request: {}",
            reason
        );
        return Err(ApiError(StatusCode::FORBIDDEN, reason));
    }
    Ok(next.run(req).await)
}

fn header_str(req: &Request, name: &header::HeaderName) -> Option<String> {
    req.headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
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
    let clean =
        sanitize_user_handle(&body.user_handle).map_err(|e| api_err(StatusCode::BAD_REQUEST, e))?;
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
    let access_state = state.clone();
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
        .layer(middleware::from_fn_with_state(access_state, guard_access))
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
    let config_path = data_root.join("config.yaml");
    let mut cfg = ServerConfig::load_or_create(&config_path).unwrap_or_default();

    let args: Vec<String> = std::env::args().collect();
    if let Some(pos) = args.iter().position(|a| a == "--port")
        && let Some(port_str) = args.get(pos + 1)
        && let Ok(port) = port_str.parse::<u16>()
    {
        cfg.port = port;
    }

    let access = match AccessPolicy::from_config(&cfg) {
        Ok(policy) => policy,
        Err(reason) => {
            tracing::error!("{}", reason);
            eprintln!("[server] {reason}");
            std::process::exit(2);
        }
    };

    let active_user =
        sanitize_user_handle(&cfg.active_user).unwrap_or_else(|_| "default-user".to_string());
    let store = UserStore::open(&data_root, &active_user).expect("failed to initialize UserStore");
    let state = ServerState {
        store: Arc::new(Mutex::new(store)),
        data_root,
        config_path,
        access: Arc::new(access.clone()),
    };

    let host = if access.bind_all {
        [0, 0, 0, 0]
    } else {
        [127, 0, 0, 1]
    };
    let addr = SocketAddr::from((host, cfg.port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP listener");

    if access.bind_all {
        tracing::warn!(
            "RustyTavern Server listening on http://{} (user={}) — no authentication, only whitelisted client addresses and Origins are served: {:?}",
            addr,
            active_user,
            access.whitelist
        );
        if access.whitelist.iter().all(|entry| is_loopback_host(entry)) {
            tracing::warn!(
                "the whitelist only admits this machine, so the 0.0.0.0 bind serves loopback clients \
                 only; add the client addresses you want to allow to whitelist in config.yaml"
            );
        }
    } else {
        tracing::info!(
            "RustyTavern Server listening on http://{} (user={}) — loopback only, other hosts are rejected",
            addr,
            active_user
        );
    }

    axum::serve(
        listener,
        build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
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
                access: Arc::new(AccessPolicy::loopback()),
            },
            dir,
        )
    }

    fn config(listen: bool, whitelist_mode: bool, whitelist: &[&str]) -> ServerConfig {
        ServerConfig {
            listen,
            whitelist_mode,
            whitelist: whitelist.iter().map(|e| e.to_string()).collect(),
            ..ServerConfig::default()
        }
    }

    #[test]
    fn loopback_bind_is_default_and_needs_no_whitelist() {
        let policy = AccessPolicy::from_config(&config(false, true, &["127.0.0.1"])).unwrap();
        assert!(!policy.bind_all);
        let empty = AccessPolicy::from_config(&config(false, false, &[])).unwrap();
        assert!(!empty.bind_all, "loopback bind must never be refused");
    }

    #[test]
    fn public_bind_without_an_enforced_whitelist_refuses_to_start() {
        let err = AccessPolicy::from_config(&config(true, true, &[])).unwrap_err();
        assert!(err.contains("listen: true"), "{err}");
        let err = AccessPolicy::from_config(&config(true, false, &["127.0.0.1"])).unwrap_err();
        assert!(err.contains("whitelistMode"), "{err}");
        assert!(
            AccessPolicy::from_config(&config(true, true, &["192.168.1.7"])).is_ok(),
            "an explicit public bind with a real allowlist is allowed"
        );
    }

    #[test]
    fn policy_rejects_foreign_peers_and_rebound_hosts() {
        let policy = AccessPolicy::loopback();
        let loopback: IpAddr = "127.0.0.1".parse().unwrap();
        let lan: IpAddr = "192.168.1.7".parse().unwrap();
        assert!(
            policy
                .check(Some(loopback), Some("127.0.0.1:8000"), None)
                .is_ok()
        );
        assert!(
            policy
                .check(Some(loopback), Some("[::1]:8000"), None)
                .is_ok()
        );
        assert!(
            policy
                .check(Some(lan), Some("127.0.0.1:8000"), None)
                .is_err()
        );
        assert!(
            policy
                .check(Some(loopback), Some("evil.example.com"), None)
                .is_err(),
            "a rebound hostname on a loopback bind must be rejected"
        );
        assert!(
            policy
                .check(
                    Some(loopback),
                    Some("127.0.0.1:8000"),
                    Some("https://evil.example.com")
                )
                .is_err()
        );
        assert!(
            policy
                .check(
                    Some(loopback),
                    Some("127.0.0.1:8000"),
                    Some("http://127.0.0.1:8000")
                )
                .is_ok()
        );
    }

    #[test]
    fn public_bind_admits_only_whitelisted_clients_and_origins() {
        let policy =
            AccessPolicy::from_config(&config(true, true, &["192.168.1.7", "tavern.lan"])).unwrap();
        let lan: IpAddr = "192.168.1.7".parse().unwrap();
        let other: IpAddr = "192.168.1.8".parse().unwrap();
        assert!(
            policy
                .check(Some(lan), Some("192.168.1.5:8000"), None)
                .is_ok()
        );
        assert!(
            policy
                .check(
                    Some(lan),
                    Some("192.168.1.5:8000"),
                    Some("http://tavern.lan:8000")
                )
                .is_ok(),
            "an allowlisted Origin from an allowlisted client is served"
        );
        assert!(
            policy
                .check(
                    Some(lan),
                    Some("192.168.1.5:8000"),
                    Some("https://evil.example.com")
                )
                .is_err()
        );
        assert!(
            policy
                .check(Some(other), Some("192.168.1.5:8000"), None)
                .is_err(),
            "a client that is not whitelisted is refused even though the port is public"
        );
        assert!(
            policy
                .check(Some("127.0.0.1".parse().unwrap()), None, None)
                .is_ok()
        );
    }

    #[tokio::test]
    async fn guarded_router_answers_loopback_and_refuses_foreign_origin() {
        let (state, dir) = test_state();
        let app = build_router(state);

        let ok = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/ping")
                    .header("host", "127.0.0.1:8000")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ok.status(), StatusCode::OK);

        let rejected = app
            .oneshot(
                Request::builder()
                    .uri("/api/ping")
                    .header("host", "127.0.0.1:8000")
                    .header("origin", "https://evil.example.com")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(rejected.status(), StatusCode::FORBIDDEN);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn ping_and_config_routes_work() {
        let (state, dir) = test_state();
        let app = build_router(state);

        let response = app
            .clone()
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
        assert_eq!(json["active_user"], "default-user");
        assert_eq!(
            json["supported_card_specs"],
            serde_json::json!(["v1", "v2", "v3"])
        );

        let users_res = app
            .oneshot(
                Request::builder()
                    .uri("/api/users")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(users_res.status(), StatusCode::OK);
        let _ = std::fs::remove_dir_all(dir);
    }
}
