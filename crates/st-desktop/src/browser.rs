use super::*;
use axum::{
    Json, Router,
    extract::{ConnectInfo, Request, State as WebState},
    http::{HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use std::{
    net::{Ipv4Addr, SocketAddr, TcpListener, UdpSocket},
    sync::atomic::AtomicBool,
};

#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Options {
    port: u16,
    lan: bool,
    auto: bool,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            port: 8000,
            lan: false,
            auto: false,
        }
    }
}
#[derive(Default)]
struct Control {
    options: Options,
    running: Option<Running>,
    error: String,
}
#[derive(Default)]
pub struct Service(Mutex<Control>);
struct Running {
    host: Host,
    jobs: Vec<tauri::async_runtime::JoinHandle<()>>,
}
impl Drop for Running {
    fn drop(&mut self) {
        self.host.active.store(false, Ordering::Release);
        for job in &self.jobs {
            job.abort();
        }
    }
}
#[derive(Clone)]
struct Host {
    app: AppHandle,
    addresses: Vec<String>,
    code: Arc<Mutex<String>>,
    revision: watch::Sender<(String, String)>,
    active: Arc<AtomicBool>,
}
use sha2::{Digest, Sha256};
#[derive(Clone, Serialize, Deserialize)]
pub struct Device {
    id: String,
    name: String,
    paired: i64,
    login: String,
}
type Registry = BTreeMap<String, Device>;
static DEVICE_LOCK: Mutex<()> = Mutex::new(());
fn registry_path(app: &AppHandle) -> PathBuf {
    app.state::<AppState>()
        .store
        .lock()
        .unwrap()
        .device_registry_path()
}
fn devices(app: &AppHandle) -> Result<Registry, String> {
    match std::fs::read(registry_path(app)) {
        Ok(data) => serde_json::from_slice(&data).map_err(map_err),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Registry::new()),
        Err(e) => Err(map_err(e)),
    }
}
fn write_devices(app: &AppHandle, list: &Registry) -> Result<(), String> {
    st_storage::atomic_write(
        &registry_path(app),
        &serde_json::to_vec(list).map_err(map_err)?,
    )
    .map_err(map_err)
}
#[tauri::command]
pub fn browser_devices(app: AppHandle, revoke: Option<String>) -> Result<Vec<Device>, String> {
    let _lock = DEVICE_LOCK.lock().map_err(map_err)?;
    let mut list = devices(&app)?;
    if let Some(id) = revoke {
        list.retain(|_, d| d.id != id);
        write_devices(&app, &list)?;
    }
    Ok(list.into_values().collect())
}
fn random_id() -> Result<String, String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(map_err)?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}
fn digest(token: &str) -> String {
    format!("{:x}", Sha256::digest(token.as_bytes()))
}
fn cookie_name(host: &Host) -> String {
    format!(
        "rt_device_{}",
        host.addresses[0].rsplit(':').next().unwrap()
    )
}
fn cookie(host: &Host, h: &HeaderMap) -> Option<String> {
    let key = cookie_name(host);
    h.get("cookie")?.to_str().ok()?.split(';').find_map(|p| {
        p.trim()
            .split_once('=')
            .filter(|(k, _)| *k == key)
            .map(|(_, v)| digest(v))
    })
}
fn enroll(host: &Host, h: &HeaderMap) -> Result<String, String> {
    let _lock = DEVICE_LOCK.lock().map_err(map_err)?;
    let mut code = host.code.lock().map_err(map_err)?;
    if h.get("x-rusty-code").and_then(|s| s.to_str().ok()) != Some(code.as_str()) {
        return Err("Invalid pairing code".into());
    }
    let token = random_id()?;
    let key = digest(&token);
    let mut list = devices(&host.app)?;
    if let Some(old) = cookie(host, h) {
        list.remove(&old);
    }
    let ua = h
        .get("user-agent")
        .and_then(|s| s.to_str().ok())
        .unwrap_or("");
    let kind = ["iPhone", "iPad", "Android", "Windows", "Macintosh", "Linux"]
        .into_iter()
        .find(|k| ua.contains(k))
        .unwrap_or("Browser");
    list.insert(
        key.clone(),
        Device {
            id: key[..16].into(),
            name: kind.into(),
            paired: chrono::Utc::now().timestamp(),
            login: code.clone(),
        },
    );
    let next = random_id()?[..16].to_string();
    write_devices(&host.app, &list)?;
    *code = next;
    Ok(format!(
        "{}={token}; HttpOnly; Path=/rt/; SameSite=Strict; Max-Age=31536000",
        cookie_name(host)
    ))
}
#[tauri::command]
pub fn browser_changed(service: State<Service>) {
    if let Ok(c) = service.0.lock()
        && let Some(r) = &c.running
    {
        r.host.revision.send_replace((
            chrono::Utc::now()
                .timestamp_nanos_opt()
                .unwrap_or_default()
                .to_string(),
            String::new(),
        ));
    }
}
fn mutation(cmd: &str) -> bool {
    [
        "save_",
        "set_",
        "delete_",
        "upload_",
        "replace_",
        "import_",
        "create_",
        "edit_",
        "append_",
        "update_",
        "toggle_",
        "switch_",
        "generate_",
        "rename_",
        "fork_",
        "wipe_",
        "duplicate_",
        "manage_",
    ]
    .iter()
    .any(|prefix| cmd.starts_with(prefix))
}

fn permitted(headers: &HeaderMap, addresses: &[String], peer: SocketAddr) -> bool {
    let Some(h) = headers.get("host").and_then(|s| s.to_str().ok()) else {
        return false;
    };
    let local = matches!(peer.ip(),std::net::IpAddr::V4(ip) if ip.is_loopback() || (addresses.len()>1 && ip.is_private()));
    local
        && addresses.iter().any(|a| a == h)
        && headers
            .get("origin")
            .is_none_or(|o| o == format!("http://{h}").as_str())
}
async fn guard(
    WebState(host): WebState<Host>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
    next: axum::middleware::Next,
) -> Response {
    if !host.active.load(Ordering::Acquire) || !permitted(request.headers(), &host.addresses, peer)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut issued = None;
    if request.uri().path() == "/rt/invoke" {
        let h = request.headers();
        if h.contains_key("x-rusty-code") {
            match enroll(&host, h) {
                Ok(v) => issued = Some(v),
                Err(_) => return StatusCode::UNAUTHORIZED.into_response(),
            }
        } else if !h.contains_key("x-rt-client")
            || !cookie(&host, h)
                .is_some_and(|key| devices(&host.app).is_ok_and(|d| d.contains_key(&key)))
        {
            return StatusCode::UNAUTHORIZED.into_response();
        }
    }
    if request.headers().contains_key("x-rt-disconnect") {
        let Ok(_lock) = DEVICE_LOCK.lock() else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        if let Some(id) = cookie(&host, request.headers())
            && let Ok(mut list) = devices(&host.app)
        {
            list.remove(&id);
            if write_devices(&host.app, &list).is_err() {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
        }
        return StatusCode::NO_CONTENT.into_response();
    }
    let mut res = next.run(request).await;
    if let Some(value) = issued {
        res.headers_mut()
            .insert("set-cookie", value.parse().unwrap());
    }
    res.headers_mut()
        .insert("cache-control", "no-store".parse().unwrap());
    res.headers_mut().insert("content-security-policy","default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; media-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'".parse().unwrap());
    res
}
async fn asset(WebState(host): WebState<Host>, uri: Uri) -> Response {
    let path = if uri.path() == "/" {
        "index.html"
    } else {
        uri.path().trim_start_matches('/')
    };
    match host.app.asset_resolver().get(path.into()) {
        Some(file) => (
            [("content-type", file.mime_type().to_string())],
            file.bytes().to_vec(),
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}
async fn call(WebState(host): WebState<Host>, Json(input): Json<Value>) -> Json<Value> {
    let cmd = input["cmd"].as_str().unwrap_or("");
    if cmd == "watch" {
        let mut rx = host.revision.subscribe();
        if input["args"]["after"] == rx.borrow().0 {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(18), rx.changed()).await;
        }
        return Json(json!({"value":*rx.borrow()}));
    }
    Json(match dispatch(&host.app, cmd, &input["args"]).await {
        Ok(v) => {
            if mutation(cmd) {
                host.revision.send_replace((
                    chrono::Utc::now()
                        .timestamp_nanos_opt()
                        .unwrap_or_default()
                        .to_string(),
                    input["client"].as_str().unwrap_or_default().to_owned(),
                ));
                let _ = host.app.emit("rt-web-change", cmd);
            }
            json!({"value":v})
        }
        Err(e) => json!({"error":e}),
    })
}
fn routes(host: &Host) -> Router {
    Router::new()
        .route("/rt/invoke", post(call))
        .layer(axum::extract::DefaultBodyLimit::max(32 * 1024 * 1024))
        .fallback(get(asset))
        .layer(axum::middleware::from_fn_with_state(host.clone(), guard))
        .with_state(host.clone())
}
fn start(app: &AppHandle, opt: Options) -> Result<Running, String> {
    let mut ips = vec![Ipv4Addr::LOCALHOST];
    if opt.lan {
        let socket = UdpSocket::bind("0.0.0.0:0").map_err(map_err)?;
        socket.connect("192.0.2.1:80").map_err(map_err)?;
        match socket.local_addr().map_err(map_err)?.ip() {
            std::net::IpAddr::V4(ip) if ip.is_private() => ips.push(ip),
            _ => return Err("No private IPv4 network found. Connect to Wi-Fi or Ethernet.".into()),
        }
    }
    let sockets = ips
        .iter()
        .map(|&ip| {
            let sock = TcpListener::bind((ip, opt.port))
                .map_err(|e| format!("{ip}:{} — {e}", opt.port))?;
            sock.set_nonblocking(true).map_err(map_err)?;
            Ok(sock)
        })
        .collect::<Result<Vec<_>, String>>()?;
    let mut bytes = [0u8; 12];
    getrandom::fill(&mut bytes).map_err(map_err)?;
    let host = Host {
        app: app.clone(),
        addresses: ips.iter().map(|ip| format!("{ip}:{}", opt.port)).collect(),
        code: Arc::new(Mutex::new(
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes),
        )),
        revision: watch::channel((random_id()?, String::new())).0,
        active: Arc::new(AtomicBool::new(true)),
    };
    let router = routes(&host);
    let jobs = sockets
        .into_iter()
        .map(|sock| {
            let router = router.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(listener) = tokio::net::TcpListener::from_std(sock) {
                    let _ = axum::serve(
                        listener,
                        router.into_make_service_with_connect_info::<SocketAddr>(),
                    )
                    .await;
                }
            })
        })
        .collect();
    Ok(Running { host, jobs })
}
fn path(app: &AppHandle) -> PathBuf {
    app.state::<AppState>().data_root.join("browser-mode.json")
}
pub fn autostart(app: &AppHandle) {
    let service = app.state::<Service>();
    let mut c = service.0.lock().unwrap();
    if let Ok(bytes) = std::fs::read(path(app))
        && let Ok(opt) = serde_json::from_slice::<Options>(&bytes)
        && opt.port >= 1024
    {
        c.options = opt;
        if opt.auto {
            match start(app, opt) {
                Ok(r) => c.running = Some(r),
                Err(e) => c.error = e,
            }
        }
    }
}
fn status(c: &Control) -> Value {
    let r = c.running.as_ref();
    json!({"options":c.options,"running":r.is_some(),"addresses":r.map(|r|&r.host.addresses),"code":r.map(|r|r.host.code.lock().unwrap().clone()),"error":c.error})
}
#[tauri::command]
pub fn browser_status(service: State<Service>) -> Result<Value, String> {
    Ok(status(&*service.0.lock().map_err(map_err)?))
}
#[tauri::command]
pub fn browser_control(
    app: AppHandle,
    service: State<Service>,
    options: Options,
    action: String,
) -> Result<Value, String> {
    let mut c = service.0.lock().map_err(map_err)?;
    if action == "stop" {
        c.running = None;
        c.error.clear();
        return Ok(status(&c));
    }
    if options.port < 1024 || !matches!(action.as_str(), "start" | "save") {
        return Err("Choose a port between 1024 and 65535.".into());
    }
    if c.running.is_some() && (options.port != c.options.port || options.lan != c.options.lan) {
        return Err("Stop Browser Mode before changing the network.".into());
    }
    st_storage::atomic_write(&path(&app), &serde_json::to_vec(&options).map_err(map_err)?)
        .map_err(map_err)?;
    c.options = options;
    c.error.clear();
    if action == "start" && c.running.is_none() {
        c.running = Some(start(&app, options)?)
    }
    Ok(status(&c))
}
#[tauri::command]
pub fn open_browser(service: State<Service>) -> Result<(), String> {
    let c = service.0.lock().map_err(map_err)?;
    let address = &c
        .running
        .as_ref()
        .ok_or("Start Browser Mode first.")?
        .host
        .addresses[0];
    std::process::Command::new("rundll32.exe")
        .arg("url.dll,FileProtocolHandler")
        .arg(format!("http://{address}/"))
        .spawn()
        .map_err(map_err)?;
    Ok(())
}
impl Service {
    pub fn profile_guard(&self) -> Result<impl Drop + '_, String> {
        let guard = self.0.lock().map_err(map_err)?;
        if guard.running.is_some() {
            return Err("Stop Browser Mode before switching profiles.".into());
        }
        Ok(guard)
    }
}
fn arg<T: serde::de::DeserializeOwned>(args: &Value, name: &str) -> Result<T, String> {
    serde_json::from_value(args[name].clone()).map_err(map_err)
}
async fn dispatch(app: &AppHandle, cmd: &str, a: &Value) -> Result<Value, String> {
    let state = app.state::<AppState>();
    match cmd {
        "save_settings" => {
            let incoming: AppSettings = arg(a, "settings")?;
            let store = state.store.lock().map_err(map_err)?;
            let mut existing = store.load_settings().map_err(map_err)?;
            existing.theme = incoming.theme;
            existing.temperature = incoming.temperature;
            existing.max_context_tokens = incoming.max_context_tokens;
            existing.max_tokens = incoming.max_tokens;
            existing.system_prompt = incoming.system_prompt;
            store.save_settings(&existing).map_err(map_err)?;
            Ok(Value::Null)
        }
        "save_ui_state" => {
            serde_json::to_value(save_ui_state(state, arg(a, "uiState")?)?).map_err(map_err)
        }
        "save_character_card" => serde_json::to_value(save_character_card(
            state,
            arg(a, "fileName")?,
            arg(a, "card")?,
        )?)
        .map_err(map_err),
        "create_character" => serde_json::to_value(create_character(
            state,
            arg(a, "name")?,
            arg(a, "description")?,
            arg(a, "personality")?,
            arg(a, "scenario")?,
            arg(a, "firstMes")?,
            arg(a, "avatarBytes")?,
        )?)
        .map_err(map_err),
        "import_character_png" => serde_json::to_value(import_character_png(
            state,
            arg(a, "fileName")?,
            arg(a, "bytes")?,
        )?)
        .map_err(map_err),
        "import_character_json" => {
            serde_json::to_value(import_character_json(state, arg(a, "jsonStr")?)?).map_err(map_err)
        }
        "replace_character_avatar" => serde_json::to_value(replace_character_avatar(
            state,
            arg(a, "fileName")?,
            arg(a, "pngBytes")?,
        )?)
        .map_err(map_err),
        "set_character_favorite" => serde_json::to_value(set_character_favorite(
            state,
            arg(a, "fileName")?,
            arg(a, "fav")?,
        )?)
        .map_err(map_err),
        "duplicate_character" => {
            serde_json::to_value(duplicate_character(state, arg(a, "fileName")?)?).map_err(map_err)
        }
        "delete_character" => serde_json::to_value(delete_character(
            state,
            arg(a, "fileName")?,
            arg(a, "deleteChats")?,
        )?)
        .map_err(map_err),
        "get_character_gallery" => {
            serde_json::to_value(get_character_gallery(state, arg(a, "fileName")?).await?)
                .map_err(map_err)
        }
        "save_world" => {
            serde_json::to_value(save_world(state, arg(a, "fileName")?, arg(a, "book")?)?)
                .map_err(map_err)
        }
        "delete_world" => {
            serde_json::to_value(delete_world(state, arg(a, "fileName")?)?).map_err(map_err)
        }
        "toggle_world_global" => serde_json::to_value(toggle_world_global(
            state,
            arg(a, "fileName")?,
            arg(a, "enabled")?,
        )?)
        .map_err(map_err),
        "rename_chat" => serde_json::to_value(rename_chat(
            state,
            arg(a, "characterFile")?,
            arg(a, "oldFile")?,
            arg(a, "newName")?,
        )?)
        .map_err(map_err),
        "delete_chat" => serde_json::to_value(delete_chat(
            state,
            arg(a, "characterFile")?,
            arg(a, "chatFile")?,
        )?)
        .map_err(map_err),
        "delete_multiple_chats" => {
            serde_json::to_value(delete_multiple_chats(state, arg(a, "items")?)?).map_err(map_err)
        }
        "save_persona" => serde_json::to_value(save_persona(
            state,
            arg(a, "profile")?,
            arg(a, "avatarBytes")?,
        )?)
        .map_err(map_err),
        "set_active_persona" => {
            serde_json::to_value(set_active_persona(state, arg(a, "avatarId")?)?).map_err(map_err)
        }
        "set_default_persona" => {
            serde_json::to_value(set_default_persona(state, arg(a, "avatarId")?)?).map_err(map_err)
        }
        "delete_persona" => {
            serde_json::to_value(delete_persona(state, arg(a, "avatarId")?)?).map_err(map_err)
        }
        "save_formatting" => {
            serde_json::to_value(save_formatting(state, arg(a, "formatting")?)?).map_err(map_err)
        }
        "get_preset" => {
            serde_json::to_value(get_preset(state, arg(a, "category")?, arg(a, "name")?)?)
                .map_err(map_err)
        }
        "upload_background" => serde_json::to_value(upload_background(
            state,
            arg(a, "fileName")?,
            arg(a, "bytes")?,
        )?)
        .map_err(map_err),
        "delete_background" => {
            serde_json::to_value(delete_background(state, arg(a, "fileName")?)?).map_err(map_err)
        }
        "manage_session" => serde_json::to_value(
            manage_session(
                state,
                arg(a, "session")?,
                arg(a, "action")?,
                arg(a, "title")?,
                arg(a, "archived")?,
            )
            .await?,
        )
        .map_err(map_err),
        "save_group" => serde_json::to_value(save_group(state, arg(a, "group")?)?).map_err(map_err),
        "delete_group" => {
            serde_json::to_value(delete_group(state, arg(a, "groupId")?)?).map_err(map_err)
        }
        "upload_character_gallery_image" => serde_json::to_value(upload_character_gallery_image(
            state,
            arg(a, "fileName")?,
            arg(a, "imageName")?,
            arg(a, "bytes")?,
        )?)
        .map_err(map_err),
        "delete_character_gallery_image" => serde_json::to_value(delete_character_gallery_image(
            state,
            arg(a, "fileName")?,
            arg(a, "imageName")?,
        )?)
        .map_err(map_err),
        "upload_chat_image" => serde_json::to_value(upload_chat_image(
            state,
            arg(a, "characterFile")?,
            arg(a, "imageName")?,
            arg(a, "bytes")?,
        )?)
        .map_err(map_err),
        "ping" => Ok(json!(env!("CARGO_PKG_VERSION"))),
        "get_settings" => {
            let mut s = get_settings(state)?;
            s.api_endpoint.clear();
            s.hf_lineage_lookup = false;
            Ok(json!(s))
        }
        "get_ui_state" => serde_json::to_value(get_ui_state(state)?).map_err(map_err),
        "list_characters" => serde_json::to_value(list_characters(state).await?).map_err(map_err),
        "get_character" => {
            serde_json::to_value(get_character(state, arg(a, "fileName")?)?).map_err(map_err)
        }
        "get_character_avatar" => {
            serde_json::to_value(get_character_avatar(state, arg(a, "fileName")?).await?)
                .map_err(map_err)
        }
        "list_worlds" => serde_json::to_value(list_worlds(state)?).map_err(map_err),
        "get_world" => {
            serde_json::to_value(get_world(state, arg(a, "fileName")?)?).map_err(map_err)
        }
        "list_archived_chats" => {
            serde_json::to_value(list_archived_chats(state).await?).map_err(map_err)
        }
        "list_group_sessions" => {
            serde_json::to_value(list_group_sessions(state).await?).map_err(map_err)
        }
        "set_chats_archived" => serde_json::to_value(set_chats_archived(
            state,
            arg(a, "sessions")?,
            arg(a, "archived")?,
            arg(a, "rating")?,
            arg(a, "collection")?,
        )?)
        .map_err(map_err),
        "set_collection_rating" => serde_json::to_value(set_collection_rating(
            state,
            arg(a, "session")?,
            arg(a, "rating")?,
        )?)
        .map_err(map_err),
        "set_chat_rating" => serde_json::to_value(set_chat_rating(
            state,
            arg(a, "session")?,
            arg(a, "rating")?,
        )?)
        .map_err(map_err),
        "read_archived_chat" => {
            serde_json::to_value(read_archived_chat(state, arg(a, "session")?).await?)
                .map_err(map_err)
        }
        "list_chats" => serde_json::to_value(list_chats(state, arg(a, "characterFile")?).await?)
            .map_err(map_err),
        "list_all_recent_chats" => {
            serde_json::to_value(list_all_recent_chats(state).await?).map_err(map_err)
        }
        "create_chat" => {
            serde_json::to_value(create_chat(state, arg(a, "characterFile")?)?).map_err(map_err)
        }
        "load_chat" => serde_json::to_value(
            load_chat(state, arg(a, "characterFile")?, arg(a, "chatFile")?).await?,
        )
        .map_err(map_err),
        "append_user_message" => serde_json::to_value(
            append_user_message(
                state,
                arg(a, "characterFile")?,
                arg(a, "chatFile")?,
                arg(a, "content")?,
                arg(a, "attachments")?,
            )
            .await?,
        )
        .map_err(map_err),
        "edit_message" => serde_json::to_value(
            edit_message(
                state,
                arg(a, "characterFile")?,
                arg(a, "chatFile")?,
                arg(a, "index")?,
                arg(a, "newContent")?,
                arg(a, "highlights")?,
            )
            .await?,
        )
        .map_err(map_err),
        "delete_message" => serde_json::to_value(
            delete_message(
                state,
                arg(a, "characterFile")?,
                arg(a, "chatFile")?,
                arg(a, "index")?,
            )
            .await?,
        )
        .map_err(map_err),
        "switch_swipe" => serde_json::to_value(
            switch_swipe(
                state,
                arg(a, "characterFile")?,
                arg(a, "chatFile")?,
                arg(a, "index")?,
                arg(a, "direction")?,
            )
            .await?,
        )
        .map_err(map_err),
        "delete_swipe" => serde_json::to_value(
            delete_swipe(
                state,
                arg(a, "characterFile")?,
                arg(a, "chatFile")?,
                arg(a, "index")?,
                arg(a, "swipeIndex")?,
            )
            .await?,
        )
        .map_err(map_err),
        "list_personas" => serde_json::to_value(list_personas(state)?).map_err(map_err),
        "get_formatting" => serde_json::to_value(get_formatting(state)?).map_err(map_err),
        "list_presets" => {
            serde_json::to_value(list_presets(state, arg(a, "category")?)?).map_err(map_err)
        }
        "count_prompt_tokens" => serde_json::to_value(
            count_prompt_tokens(
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
            )
            .await?,
        )
        .map_err(map_err),
        "list_backgrounds" => serde_json::to_value(list_backgrounds(state).await?).map_err(map_err),
        "abort_generation" => serde_json::to_value(abort_generation(state)?).map_err(map_err),
        "generate_reply" => serde_json::to_value(
            generate_reply(
                app.clone(),
                arg(a, "requestId")?,
                state,
                arg(a, "characterFile")?,
                arg(a, "chatFile")?,
                arg(a, "asSwipe")?,
                arg(a, "modelFamily")?,
            )
            .await?,
        )
        .map_err(map_err),
        "story_catalog" => story_catalog(state, arg(a, "sessions")?).await,
        "save_canon" => {
            serde_json::to_value(save_canon(state, arg(a, "session")?, arg(a, "input")?).await?)
                .map_err(map_err)
        }
        "fork_chat" => serde_json::to_value(fork_chat(
            state,
            arg(a, "characterFile")?,
            arg(a, "groupId")?,
            arg(a, "chatFile")?,
            arg(a, "upToIndex")?,
            arg(a, "targetCharacter")?,
        )?)
        .map_err(map_err),
        "wipe_and_continue_chat" => serde_json::to_value(
            wipe_and_continue_chat(
                app.clone(),
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
            )
            .await?,
        )
        .map_err(map_err),
        "simulate_lorebook_context" => serde_json::to_value(simulate_lorebook_context(
            state,
            arg(a, "characterFile")?,
            arg(a, "chatFile")?,
            arg(a, "probeText")?,
            arg(a, "mode")?,
        )?)
        .map_err(map_err),
        "save_story_flags" => serde_json::to_value(
            save_story_flags(
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
                arg(a, "expected")?,
                arg(a, "flags")?,
            )
            .await?,
        )
        .map_err(map_err),
        "save_personal_notes" => serde_json::to_value(
            save_personal_notes(
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
                arg(a, "expected")?,
                arg(a, "book")?,
            )
            .await?,
        )
        .map_err(map_err),
        "save_side_characters" => serde_json::to_value(
            save_side_characters(
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
                arg(a, "expected")?,
                arg(a, "cards")?,
            )
            .await?,
        )
        .map_err(map_err),
        "compact_side_character" => serde_json::to_value(
            compact_side_character(state, arg(a, "name")?, arg(a, "description")?).await?,
        )
        .map_err(map_err),
        "compact_personal_notes" => {
            serde_json::to_value(compact_personal_notes(state, arg(a, "notes")?).await?)
                .map_err(map_err)
        }
        "toggle_message_hidden" => serde_json::to_value(
            toggle_message_hidden(
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
                arg(a, "index")?,
            )
            .await?,
        )
        .map_err(map_err),
        "update_chat_summary" => serde_json::to_value(
            update_chat_summary(
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
                arg(a, "summary")?,
            )
            .await?,
        )
        .map_err(map_err),
        "update_pinned_memories" => serde_json::to_value(
            update_pinned_memories(
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
                arg(a, "memories")?,
            )
            .await?,
        )
        .map_err(map_err),
        "update_quick_memories" => serde_json::to_value(
            update_quick_memories(
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
                arg(a, "memories")?,
            )
            .await?,
        )
        .map_err(map_err),
        "update_message_highlights" => serde_json::to_value(
            update_message_highlights(
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
                arg(a, "index")?,
                arg(a, "highlights")?,
            )
            .await?,
        )
        .map_err(map_err),
        "summarize_quick_memories" => serde_json::to_value(
            summarize_quick_memories(
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
            )
            .await?,
        )
        .map_err(map_err),
        "count_text_tokens" => {
            serde_json::to_value(count_text_tokens(state, arg(a, "text")?)?).map_err(map_err)
        }
        "summarize_chat" => serde_json::to_value(
            summarize_chat(
                app.clone(),
                arg(a, "requestId")?,
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
                arg(a, "keepLastN")?,
                arg(a, "customPrompt")?,
            )
            .await?,
        )
        .map_err(map_err),
        "impersonate_user" => serde_json::to_value(
            impersonate_user(
                app.clone(),
                arg(a, "requestId")?,
                state,
                arg(a, "characterFile")?,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
            )
            .await?,
        )
        .map_err(map_err),
        "list_groups" => serde_json::to_value(list_groups(state).await?).map_err(map_err),
        "create_group_chat" => {
            serde_json::to_value(create_group_chat(state, arg(a, "groupId")?)?).map_err(map_err)
        }
        "load_group_chat" => serde_json::to_value(
            load_group_chat(state, arg(a, "groupId")?, arg(a, "chatFile")?).await?,
        )
        .map_err(map_err),
        "append_group_user_message" => serde_json::to_value(append_group_user_message(
            state,
            arg(a, "groupId")?,
            arg(a, "chatFile")?,
            arg(a, "content")?,
            arg(a, "attachments")?,
        )?)
        .map_err(map_err),
        "edit_group_message" => serde_json::to_value(edit_group_message(
            state,
            arg(a, "groupId")?,
            arg(a, "chatFile")?,
            arg(a, "index")?,
            arg(a, "newContent")?,
            arg(a, "highlights")?,
        )?)
        .map_err(map_err),
        "delete_group_message" => serde_json::to_value(delete_group_message(
            state,
            arg(a, "groupId")?,
            arg(a, "chatFile")?,
            arg(a, "index")?,
        )?)
        .map_err(map_err),
        "switch_group_swipe" => serde_json::to_value(switch_group_swipe(
            state,
            arg(a, "groupId")?,
            arg(a, "chatFile")?,
            arg(a, "index")?,
            arg(a, "direction")?,
        )?)
        .map_err(map_err),
        "delete_group_swipe" => serde_json::to_value(delete_group_swipe(
            state,
            arg(a, "groupId")?,
            arg(a, "chatFile")?,
            arg(a, "index")?,
            arg(a, "swipeIndex")?,
        )?)
        .map_err(map_err),
        "generate_group_reply" => serde_json::to_value(
            generate_group_reply(
                app.clone(),
                arg(a, "requestId")?,
                state,
                arg(a, "groupId")?,
                arg(a, "chatFile")?,
                arg(a, "speakerFile")?,
                arg(a, "asSwipe")?,
                arg(a, "modelFamily")?,
            )
            .await?,
        )
        .map_err(map_err),
        "set_chat_title" => serde_json::to_value(set_chat_title(
            state,
            arg(a, "characterFile")?,
            arg(a, "chatFile")?,
            arg(a, "title")?,
        )?)
        .map_err(map_err),
        "set_chat_lorebook_prefs" => serde_json::to_value(set_chat_lorebook_prefs(
            state,
            arg(a, "characterFile")?,
            arg(a, "chatFile")?,
            arg(a, "disableCharLorebook")?,
            arg(a, "chatLorebooks")?,
        )?)
        .map_err(map_err),
        _ => Err("This action requires the desktop app.".into()),
    }
}
async fn check_routes(app: &AppHandle) -> Result<(), String> {
    use tower::ServiceExt;
    let make_host = || Host {
        app: app.clone(),
        addresses: vec!["127.0.0.1:8000".into()],
        code: Arc::new(Mutex::new("sample-once".into())),
        revision: watch::channel(("initial".into(), String::new())).0,
        active: Arc::new(AtomicBool::new(true)),
    };
    let host = make_host();
    let request = |cmd: &str, args: Value| {
        Request::builder()
            .uri("/rt/invoke")
            .method("POST")
            .header("host", "127.0.0.1:8000")
            .header("origin", "http://127.0.0.1:8000")
            .header("x-rt-client", "1")
            .header("content-type", "application/json")
            .extension(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 4567))))
            .body(axum::body::Body::from(
                json!({"cmd":cmd,"args":args,"client":"test"}).to_string(),
            ))
            .unwrap()
    };
    let pair = || {
        let mut req = request("ping", json!({}));
        req.headers_mut()
            .insert("x-rusty-code", "sample-once".parse().unwrap());
        req
    };
    let res = routes(&host).oneshot(pair()).await.unwrap();
    let cookie = res
        .headers()
        .get("set-cookie")
        .ok_or("Missing device cookie")?
        .to_str()
        .map_err(map_err)?
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    if routes(&host).oneshot(pair()).await.unwrap().status() != StatusCode::UNAUTHORIZED {
        return Err("Code did not rotate".into());
    }
    let next = make_host();
    let paired = |cmd: &str, args: Value| {
        let mut req = request(cmd, args);
        req.headers_mut().insert("cookie", cookie.parse().unwrap());
        req
    };
    let card = create_character(
        app.state(),
        "Synthetic".into(),
        "Demo".into(),
        None,
        None,
        "Hello".into(),
        None,
    )?;
    let (file, _) = create_chat(app.state(), card.file_name.clone())?;
    let (other, _) = create_chat(app.state(), card.file_name.clone())?;
    let session = json!({"owner":card.file_name,"group":false,"file":file});
    let sessions =
        json!({"sessions":[session,{"owner":card.file_name,"group":false,"file":other}]});
    let rows = dispatch(app, "story_catalog", &sessions).await?;
    if rows[0]["story"] == rows[1]["story"] {
        return Err("New story reused identity".into());
    }
    let saved=routes(&next).oneshot(paired("save_canon",json!({"session":session,"input":{"point":0,"title":"Siege","description":"City fell","keywords":"Ravenwood"}}))).await.map_err(map_err)?;
    if !saved.status().is_success()
        || dispatch(app, "story_catalog", &sessions).await?[0]["events"][0]["title"] != "Siege"
    {
        return Err("Browser canon save failed".into());
    }
    let res = routes(&next)
        .oneshot(paired(
            "delete_character",
            json!({"fileName":card.file_name,"deleteChats":false}),
        ))
        .await
        .unwrap();
    if !res.status().is_success()
        || next.revision.borrow().1 != "test"
        || list_characters(app.state())
            .await?
            .iter()
            .any(|c| c.file_name == card.file_name)
    {
        return Err("Shared deletion failed".into());
    }
    let saved = browser_devices(app.clone(), None)?;
    browser_devices(
        app.clone(),
        Some(saved.first().ok_or("Missing registration")?.id.clone()),
    )?;
    if routes(&next)
        .oneshot(paired("ping", json!({})))
        .await
        .unwrap()
        .status()
        != StatusCode::UNAUTHORIZED
    {
        return Err("Revocation failed".into());
    }
    eprintln!("Pairing, restart, shared deletion and revocation passed");
    Ok(())
}
// Only called from the isolated --check-ui profile.
pub async fn check(app: &AppHandle) -> Result<(), String> {
    for path in [
        "index.html",
        "browser-client.js",
        "canon.js",
        "app.js",
        "browser-mode.js",
    ] {
        let asset = app
            .asset_resolver()
            .get(path.to_owned())
            .ok_or_else(|| format!("Missing {path}"))?;
        if asset.bytes().is_empty()
            || (path.ends_with(".js") && !asset.mime_type().contains("javascript"))
        {
            return Err(format!("Invalid asset {path}"));
        }
    }
    for cmd in [
        "get_settings",
        "list_characters",
        "list_groups",
        "get_ui_state",
        "list_personas",
        "get_formatting",
    ] {
        dispatch(app, cmd, &json!({})).await?;
    }
    eprintln!("Browser assets and bootstrap commands ready");
    check_routes(app).await?;
    if std::env::args().any(|a| a == "--in-process") {
        return Ok(());
    }
    let port = TcpListener::bind("127.0.0.1:0")
        .map_err(map_err)?
        .local_addr()
        .map_err(map_err)?
        .port();
    let server = start(
        app,
        Options {
            port,
            ..Default::default()
        },
    )?;
    let client = Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(6))
        .build()
        .map_err(map_err)?;
    let url = format!("http://127.0.0.1:{port}");
    if !client
        .get(&url)
        .send()
        .await
        .map_err(map_err)?
        .text()
        .await
        .map_err(map_err)?
        .contains("browser-client.js")
    {
        return Err("Missing entrypoint".into());
    }
    let api = format!("{url}/rt/invoke");
    let req = || client.post(&api).json(&json!({"cmd":"ping"}));
    if req().send().await.map_err(map_err)?.status() != StatusCode::UNAUTHORIZED {
        return Err("Expected pairing".into());
    }
    let pairing_code = server.host.code.lock().unwrap().clone();
    let res = req()
        .header("x-rusty-code", pairing_code)
        .send()
        .await
        .map_err(map_err)?
        .json::<Value>()
        .await
        .map_err(map_err)?;
    if res["value"] != env!("CARGO_PKG_VERSION") {
        return Err("Pairing failed".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn host_and_origin_must_match() {
        let mut h = HeaderMap::new();
        let mut addresses = vec!["127.0.0.1:8000".to_string()];
        h.insert("host", addresses[0].parse().unwrap());
        let local = "127.0.0.1:5000".parse().unwrap();
        let lan = "192.168.1.3:5000".parse().unwrap();
        assert!(permitted(&h, &addresses, local));
        assert!(!permitted(&h, &addresses, lan));
        addresses.push("192.168.1.2:8000".into());
        assert!(permitted(&h, &addresses, lan));
        assert!(!permitted(
            &h,
            &addresses,
            "203.0.113.8:5000".parse().unwrap()
        ));
        h.insert("origin", "http://other.example".parse().unwrap());
        assert!(!permitted(&h, &addresses, local));
        h.remove("origin");
        h.insert("host", "other.example".parse().unwrap());
        assert!(!permitted(&h, &addresses, local));
        assert!(!Options::default().auto && !Options::default().lan);
    }
}

#[cfg(all(test, target_os = "windows"))]
#[test]
fn browser_story_routes_without_webview() {
    let data_root = std::env::temp_dir().join(format!(
        "rt-browser-story-{}-{}",
        std::process::id(),
        chrono::Utc::now().timestamp_millis()
    ));
    let store = UserStore::open(&data_root, "synthetic").unwrap();
    let config_path = data_root.join("config.json");
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    let app = tauri::Builder::default()
        .any_thread()
        .manage(Service::default())
        .manage(AppState {
            store: Arc::new(Mutex::new(store)),
            data_root,
            config_path,
            http: Client::builder()
                .connect_timeout(std::time::Duration::from_secs(30))
                .build()
                .expect("HTTP client"),
            abort_tx: Mutex::new(None),
            abort_seq: AtomicU64::new(0),
            tts_child: Arc::new(Mutex::new(None)),
            tts_token: Arc::new(AtomicU64::new(0)),
        })
        .build(context)
        .unwrap();
    tauri::async_runtime::block_on(check_routes(app.handle())).unwrap();
}
