//! Native filesystem storage for RustyTavern.
//!
//! Manages `data/<user>/characters`, `data/<user>/chats`, `data/<user>/worlds`,
//! `data/<user>/backgrounds`, `data/<user>/User Avatars`, `data/<user>/images`,
//! `settings.json`, `secrets.json`, and `ui_state.json` with atomic writes
//! and path-traversal guards.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{LazyLock, Mutex};
use std::time::UNIX_EPOCH;

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use st_domain::{
    AdvancedFormattingConfig, CardSpec, CharacterBook, CharacterCard, ChatHeader, ChatMessage,
    ChatTranscript, DomainError, MacroContext, MessageRole, WorldInfoBook, estimate_tokens,
    lorebook::WorldInfoEntryJson,
    png::{read_card_from_png, write_card_to_png},
    strip_reasoning_blocks, substitute_macros,
};
use thiserror::Error;

pub mod archive;
pub mod config;
pub mod migration;
pub mod profile_bundle;
mod stories;
pub use config::{ServerConfig, list_user_handles, sanitize_user_handle};
pub use migration::{
    PurgeReport, SillyTavernImportOptions, SillyTavernImportReport, SillyTavernScan,
};
pub use profile_bundle::{
    ProfileBundle, ProfileBundleSummary, ProfileExportOptions, ProfileImportOptions,
    ProfileImportReport, is_bundled_preset_identical,
};

pub(crate) const PRESET_CATEGORIES: [&str; 6] = [
    "context",
    "instruct",
    "sysprompt",
    "reasoning",
    "textgen",
    "openai",
];

include!(concat!(env!("OUT_DIR"), "/bundled_presets.rs"));

/// Storage-layer errors.
#[derive(Debug, Error)]
pub enum StorageError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("domain error: {0}")]
    Domain(#[from] DomainError),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("invalid or unsafe path segment: {0}")]
    InvalidPath(String),
}

/// Summary metadata for a character card stored on disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CharacterSummary {
    #[serde(default)]
    pub imported_at: i64,
    pub file_name: String,
    pub name: String,
    pub description: String,
    pub first_mes: String,
    pub tags: Vec<String>,
    pub spec: CardSpec,
    pub avatar_data_url: String,
    #[serde(default)]
    pub fav: bool,
    #[serde(default)]
    pub creator: String,
    #[serde(default)]
    pub character_version: String,
    #[serde(default)]
    pub has_lorebook: bool,
    #[serde(default)]
    pub linked_world: String,
}

/// Summary metadata for a chat file on disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSummary {
    #[serde(default)]
    pub participants: Vec<(String, String)>,
    pub cast: Vec<(String, String)>,
    pub file_name: String,
    #[serde(default)]
    pub title: String,
    pub message_count: usize,
    pub preview: String,
    #[serde(default)]
    pub last_mes: i64,
    #[serde(default)]
    pub token_count: usize,
    #[serde(default)]
    pub file_size_bytes: u64,
}

/// Flattened recent chat entry used to populate the grouped Main Menu.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentChatEntry {
    #[serde(default)]
    pub participants: Vec<(String, String)>,
    pub cast: Vec<(String, String)>,
    pub character_file: String,
    pub character_name: String,
    pub avatar_data_url: String,
    pub file_name: String,
    #[serde(default)]
    pub title: String,
    pub message_count: usize,
    pub preview: String,
    pub last_mes: i64,
    #[serde(default)]
    pub token_count: usize,
    #[serde(default)]
    pub file_size_bytes: u64,
}

/// Summary of an image stored in `backgrounds/`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackgroundSummary {
    pub file_name: String,
    pub data_url: String,
}

/// Summary of a World Info file stored in `worlds/`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorldSummary {
    pub file_name: String,
    pub name: String,
    pub entry_count: usize,
    #[serde(default = "default_world_enabled")]
    pub enabled: bool,
    #[serde(default)]
    pub active_entry_count: usize,
    #[serde(default)]
    pub constant_count: usize,
    #[serde(default)]
    pub token_estimate: usize,
}

fn default_world_enabled() -> bool {
    true
}

/// A gallery media item for a character.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GalleryItem {
    pub src: String,
    pub title: String,
    pub is_video: bool,
}

/// Runtime settings stored in `data/<handle>/settings.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub user_name: String,
    #[serde(default)]
    pub persona_description: String,
    #[serde(default)]
    pub recent_models: BTreeMap<String, Vec<String>>,
    pub api_provider: String,
    pub api_endpoint: String,
    pub model: String,
    pub system_prompt: String,
    pub temperature: f32,
    #[serde(default = "default_max_context")]
    pub max_context_tokens: usize,
    pub max_tokens: u32,
    /// Allow an anonymous HuggingFace metadata lookup when resolving a finetune's base model.
    /// Off by default: with it off, lineage resolution stays entirely local.
    #[serde(default)]
    pub hf_lineage_lookup: bool,
    /// Desktop colour scheme identifier. Defaults to `midnight`.
    #[serde(default = "default_theme")]
    pub theme: String,
}

fn default_max_context() -> usize {
    4096
}

fn default_theme() -> String {
    "midnight".to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            user_name: "User".to_string(),
            persona_description: String::new(),
            recent_models: BTreeMap::new(),
            api_provider: "openai-compatible".to_string(),
            api_endpoint: "http://127.0.0.1:11434/v1".to_string(),
            model: "llama3.2".to_string(),
            system_prompt: st_domain::RUSTY_GUIDANCE_SYSTEM_PROMPT.to_string(),
            temperature: 0.8,
            max_context_tokens: 4096,
            max_tokens: 512,
            hf_lineage_lookup: false,
            theme: default_theme(),
        }
    }
}

/// Secret API credentials stored per machine in `data/<handle>/machines/<machine_id>/secrets.json`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SecretsMap {
    #[serde(default)]
    pub api_keys: BTreeMap<String, String>,
}

/// Non-sensitive metadata describing per-machine secret isolation status.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MachineSecretsInfo {
    pub machine_id: String,
    pub machine_name: String,
    pub secrets_path: String,
    pub configured_providers: Vec<String>,
    pub dev_override_providers: Vec<String>,
}

/// Curated tag definition stored in `tags`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TagDef {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color2: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_color: Option<String>,
    #[serde(default)]
    pub filter_state: String,
    #[serde(default)]
    pub create_date: i64,
}

/// Connection binding between a persona and a character or group.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PersonaConnection {
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
}

/// User persona profile stored in the user's persona store.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PersonaProfile {
    pub avatar_id: String,
    pub name: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub position: i32,
    #[serde(default = "default_persona_depth")]
    pub depth: i32,
    #[serde(default)]
    pub role: i32,
    #[serde(default)]
    pub lorebook: String,
    #[serde(default)]
    pub connections: Vec<PersonaConnection>,
}

fn default_persona_depth() -> i32 {
    2
}

/// Persona entry enriched with avatar URL and active/default flags for the UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonaSummary {
    pub avatar_id: String,
    pub name: String,
    pub title: String,
    pub description: String,
    pub position: i32,
    pub depth: i32,
    pub role: i32,
    pub lorebook: String,
    pub connections: Vec<PersonaConnection>,
    pub avatar_data_url: String,
    pub is_active: bool,
    pub is_default: bool,
}

/// UI preferences persisted in `data/<handle>/ui_state.json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ModelIcon {
    Mono { letters: String, color: u8 },
    Brand { brand: String },
    Image { image: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct UiPrefs {
    pub interface_scale: u16,
    pub chat_scale: u16,
    pub bubble_scale: u16,
    pub review_before_send: bool,
    pub columns: u8,
    pub sort: String,
    pub show_desc: bool,
    pub overlay_style: bool,
    pub replace_character_panel: bool,
    pub replace_persona_panel: bool,
    pub rework_main_menu: bool,
    pub instagram_sidebar: bool,
    pub auto_hide_sidebar: bool,
    pub hide_assistant_suggestions: bool,
    pub clean_vanilla_ui: bool,
    pub fullscreen_layout: bool,
    pub show_tag_bar: bool,
    pub dialogue_color_mode: String,
    pub dialogue_color_target: u8,
    pub dialogue_static_color: String,
    pub dialogue_colors: BTreeMap<String, String>,
    pub persona_dialogue_colors: BTreeMap<String, String>,
    pub character_backgrounds: BTreeMap<String, String>,
    pub global_background: String,
    #[serde(default)]
    pub enabled_worlds: Vec<String>,
    #[serde(default)]
    pub disabled_worlds: Vec<String>,
    #[serde(default)]
    pub fullscreen_mode: bool,
    #[serde(default = "default_notif_sound")]
    pub notification_sound: String,
    #[serde(default = "default_notif_vol")]
    pub notification_volume: u8,
    #[serde(default = "default_world_enabled")]
    pub notify_only_unfocused: bool,
    #[serde(default = "default_world_enabled")]
    pub notify_desktop: bool,
    #[serde(default = "default_sidebar_pos")]
    pub sidebar_position: String,
    #[serde(default = "default_bg_dim")]
    pub bg_dim: u8,
    #[serde(default)]
    pub bg_blur: u8,
    #[serde(default = "default_world_enabled")]
    pub show_clock: bool,
    #[serde(default = "default_world_enabled")]
    pub show_side_characters: bool,
    #[serde(default)]
    pub clock_24h: bool,
    #[serde(default = "default_world_enabled")]
    pub enable_tts: bool,
    #[serde(default = "default_tts_provider")]
    pub tts_provider: String,
    #[serde(default)]
    pub tts_endpoint: String,
    #[serde(default = "default_tts_voice")]
    pub tts_voice: String,
    pub tts_api_voice: String,
    pub tts_system_voice: String,
    #[serde(default = "default_tts_rate")]
    pub tts_rate: f32,
    #[serde(default)]
    pub tts_auto_play: bool,
    #[serde(default = "default_world_enabled")]
    pub enable_attach_image: bool,
    #[serde(default = "default_world_enabled")]
    pub enable_image_gen: bool,
    #[serde(default = "default_auto_mode_turns")]
    pub auto_mode_turns: u32,
    #[serde(default = "default_mem_panel_opacity")]
    pub memory_panel_opacity: u8,
    #[serde(default = "default_mem_ghost_opacity")]
    pub memory_ghost_opacity: u8,
    #[serde(default = "default_highlight_color")]
    pub highlight_color: String,
    #[serde(default)]
    pub last_opened_chats: BTreeMap<String, String>,
    pub quick_swap_limit: u8,
    pub library_favorites: Vec<String>,
    pub library_categories: BTreeMap<String, String>,
    #[serde(default)]
    pub starred_chats: Vec<String>,
    #[serde(default)]
    pub split_legacy_stories: bool,
    #[serde(default)]
    pub fork_order: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    pub model_icons: BTreeMap<String, ModelIcon>,
    pub chat_collection_names: BTreeMap<String, String>,
    /// Opt-in deep context inspection (per-message traces, lore mode knobs).
    /// Off by default; `#[serde(default)]` keeps older `ui_state.json` files loading unchanged.
    #[serde(default)]
    pub context_advanced: bool,
}

fn default_mem_panel_opacity() -> u8 {
    92
}

fn default_mem_ghost_opacity() -> u8 {
    14
}

fn default_highlight_color() -> String {
    "#f5c55a".to_string()
}

fn default_auto_mode_turns() -> u32 {
    5
}

fn default_sidebar_pos() -> String {
    "left".to_string()
}

fn default_bg_dim() -> u8 {
    35
}

fn default_tts_provider() -> String {
    "browser".to_string()
}

fn default_tts_voice() -> String {
    "alloy".to_string()
}

fn default_tts_rate() -> f32 {
    1.0
}

fn default_notif_sound() -> String {
    "velvet".to_string()
}

fn default_notif_vol() -> u8 {
    80
}

impl Default for UiPrefs {
    fn default() -> Self {
        Self {
            interface_scale: 100,
            chat_scale: 100,
            bubble_scale: 100,
            review_before_send: false,
            columns: 4,
            sort: "az".to_string(),
            show_desc: true,
            overlay_style: true,
            replace_character_panel: true,
            replace_persona_panel: true,
            rework_main_menu: true,
            instagram_sidebar: true,
            auto_hide_sidebar: false,
            hide_assistant_suggestions: true,
            clean_vanilla_ui: true,
            fullscreen_layout: true,
            show_tag_bar: true,
            dialogue_color_mode: "auto".to_string(),
            dialogue_color_target: 1,
            dialogue_static_color: "#e18a24".to_string(),
            dialogue_colors: BTreeMap::new(),
            persona_dialogue_colors: BTreeMap::new(),
            character_backgrounds: BTreeMap::new(),
            global_background: String::new(),
            enabled_worlds: Vec::new(),
            disabled_worlds: Vec::new(),
            fullscreen_mode: false,
            notification_sound: default_notif_sound(),
            notification_volume: default_notif_vol(),
            notify_only_unfocused: true,
            notify_desktop: false,
            sidebar_position: default_sidebar_pos(),
            bg_dim: default_bg_dim(),
            bg_blur: 0,
            show_clock: true,
            show_side_characters: true,
            clock_24h: false,
            enable_tts: true,
            tts_provider: default_tts_provider(),
            tts_endpoint: String::new(),
            tts_voice: default_tts_voice(),
            tts_api_voice: String::new(),
            tts_system_voice: String::new(),
            tts_rate: default_tts_rate(),
            tts_auto_play: false,
            enable_attach_image: true,
            enable_image_gen: true,
            auto_mode_turns: default_auto_mode_turns(),
            memory_panel_opacity: default_mem_panel_opacity(),
            memory_ghost_opacity: default_mem_ghost_opacity(),
            highlight_color: default_highlight_color(),
            last_opened_chats: BTreeMap::new(),
            quick_swap_limit: 3,
            library_favorites: Vec::new(),
            library_categories: BTreeMap::new(),
            starred_chats: Vec::new(),
            split_legacy_stories: false,
            fork_order: BTreeMap::new(),
            model_icons: BTreeMap::new(),
            chat_collection_names: BTreeMap::new(),
            context_advanced: false,
        }
    }
}

/// Multi-character Group Chat definition stored in `data/<handle>/groups/`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct GroupProfile {
    pub id: String,
    pub name: String,
    pub members: Vec<String>,
    pub activation_strategy: String,
    pub allow_self_responses: bool,
    pub scenario_override: String,
    pub chat_file: String,
    pub created_ms: i64,
}

impl Default for GroupProfile {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: "New Group".to_string(),
            members: Vec::new(),
            activation_strategy: "natural".to_string(),
            allow_self_responses: false,
            scenario_override: String::new(),
            chat_file: String::new(),
            created_ms: 0,
        }
    }
}

/// Persistent UI, tag, and persona state stored in `data/<handle>/ui_state.json`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct UiState {
    pub tags: Vec<TagDef>,
    pub tag_map: BTreeMap<String, Vec<String>>,
    pub personas: Vec<PersonaProfile>,
    pub active_persona: Option<String>,
    pub default_persona: Option<String>,
    pub prefs: UiPrefs,
}

/// Manages a user's `data/<handle>/` directory tree.
#[derive(Debug, Clone)]
pub struct UserStore {
    user_root: PathBuf,
}

impl UserStore {
    /// Opens (and creates if missing) a user store under `<data_root>/<handle>`.
    pub fn open(data_root: impl AsRef<Path>, handle: &str) -> Result<Self, StorageError> {
        let safe_handle = sanitize_segment(handle)?;
        let user_root = data_root.as_ref().join(safe_handle);
        let store = Self { user_root };
        store.ensure_directories()?;
        Ok(store)
    }

    pub fn device_registry_path(&self) -> PathBuf {
        self.user_root.join("browser-devices.json")
    }
    pub fn characters_dir(&self) -> PathBuf {
        self.user_root.join("characters")
    }

    pub fn character_thumb_dir(&self) -> PathBuf {
        self.images_dir().join("character-thumbs")
    }

    pub fn chats_dir(&self) -> PathBuf {
        self.user_root.join("chats")
    }

    pub fn worlds_dir(&self) -> PathBuf {
        self.user_root.join("worlds")
    }

    pub fn backgrounds_dir(&self) -> PathBuf {
        self.user_root.join("backgrounds")
    }

    pub fn personas_dir(&self) -> PathBuf {
        self.user_root.join("User Avatars")
    }

    pub fn images_dir(&self) -> PathBuf {
        self.user_root.join("images")
    }

    pub fn lineage_cache_path(&self) -> PathBuf {
        self.user_root.join("lineage-cache.json")
    }

    pub fn settings_path(&self) -> PathBuf {
        self.user_root.join("settings.json")
    }

    pub fn machine_dir(&self) -> PathBuf {
        self.user_root.join("machines").join(current_machine_id())
    }

    pub fn secrets_path(&self) -> PathBuf {
        self.machine_dir().join("secrets.json")
    }

    pub fn legacy_secrets_path(&self) -> PathBuf {
        self.user_root.join("secrets.json")
    }

    pub fn ui_state_path(&self) -> PathBuf {
        self.user_root.join("ui_state.json")
    }

    pub fn formatting_path(&self) -> PathBuf {
        self.user_root.join("advanced_formatting.json")
    }

    pub fn presets_dir(&self) -> PathBuf {
        self.user_root.join("presets")
    }

    pub fn groups_dir(&self) -> PathBuf {
        self.user_root.join("groups")
    }

    fn ensure_directories(&self) -> Result<(), StorageError> {
        fs::create_dir_all(self.characters_dir())?;
        fs::create_dir_all(self.chats_dir())?;
        fs::create_dir_all(self.worlds_dir())?;
        fs::create_dir_all(self.backgrounds_dir())?;
        fs::create_dir_all(self.personas_dir())?;
        fs::create_dir_all(self.images_dir())?;
        fs::create_dir_all(self.character_thumb_dir())?;
        fs::create_dir_all(self.machine_dir())?;
        fs::create_dir_all(self.groups_dir())?;
        self.migrate_legacy_secrets()?;
        self.seed_bundled_presets()?;
        Ok(())
    }

    fn migrate_legacy_secrets(&self) -> Result<(), StorageError> {
        let legacy = self.legacy_secrets_path();
        let target = self.secrets_path();
        if legacy.exists() && !target.exists() {
            let raw = fs::read_to_string(&legacy)?;
            if let Ok(parsed) = serde_json::from_str::<SecretsMap>(&raw) {
                let json = serde_json::to_string_pretty(&parsed)?;
                atomic_write(&target, json.as_bytes())?;
                let _ = fs::remove_file(&legacy);
            }
        }
        Ok(())
    }

    fn seed_bundled_presets(&self) -> Result<(), StorageError> {
        for (category, file_name, contents) in BUNDLED_PRESETS {
            if *category == "openai" && *file_name == "Default.json" {
                continue;
            }
            let cat_dir = self.presets_dir().join(category);
            fs::create_dir_all(&cat_dir)?;
            let target = cat_dir.join(file_name);
            if !target.exists() {
                fs::write(target, contents.as_bytes())?;
            }
        }
        Ok(())
    }

    /// Loads `advanced_formatting.json`, returning defaults if it does not exist yet.
    pub fn load_formatting(&self) -> Result<AdvancedFormattingConfig, StorageError> {
        let path = self.formatting_path();
        if !path.exists() {
            let mut defaults = AdvancedFormattingConfig::default();
            if let Ok(val) = self.get_preset("context", &defaults.context_preset)
                && let Ok(tpl) = serde_json::from_value(val)
            {
                defaults.context = tpl;
            }
            if let Ok(val) = self.get_preset("instruct", &defaults.instruct_preset)
                && let Ok(tpl) = serde_json::from_value(val)
            {
                defaults.instruct = tpl;
            }
            if let Ok(val) = self.get_preset("sysprompt", &defaults.sysprompt_preset)
                && let Ok(tpl) = serde_json::from_value(val)
            {
                defaults.sysprompt = tpl;
            }
            if let Ok(val) = self.get_preset("reasoning", &defaults.reasoning_preset)
                && let Ok(tpl) = serde_json::from_value(val)
            {
                defaults.reasoning = tpl;
            }
            if let Ok(val) = self.get_preset("textgen", &defaults.sampler_preset)
                && let Ok(tpl) = serde_json::from_value(val)
            {
                defaults.sampler = tpl;
            }
            self.init_chat_guidance(&mut defaults)?;
            self.save_formatting(&defaults)?;
            return Ok(defaults);
        }
        let raw = fs::read_to_string(path)?;
        let mut fmt = serde_json::from_str(&raw)?;
        self.init_chat_guidance(&mut fmt)?;
        Ok(fmt)
    }

    fn init_chat_guidance(&self, fmt: &mut AdvancedFormattingConfig) -> Result<(), StorageError> {
        const NAME: &str = "Rusty-Tavern-AI-Guidance";
        if fmt.chat_preset == "Default"
            && !self
                .get_preset("openai", "Default")
                .is_ok_and(|v| !is_bundled_preset_identical("openai", "Default.json", &v))
        {
            fmt.chat_preset = NAME.into();
        }
        if fmt.chat_preset == NAME
            && fmt.chat_prompts.is_empty()
            && fmt.prompt_guidance_mode == st_domain::PROMPT_GUIDANCE_RUSTY
            && self.load_settings()?.system_prompt == st_domain::RUSTY_GUIDANCE_SYSTEM_PROMPT
        {
            let mut preset = self.get_preset("openai", NAME).unwrap_or_default();
            if let Some(entries) = preset["prompts"].as_array_mut() {
                for entry in entries
                    .iter_mut()
                    .filter(|v| matches!(v["identifier"].as_str(), Some("main" | "jailbreak")))
                {
                    entry["post_history"] = serde_json::json!(entry["identifier"] == "jailbreak");
                    fmt.chat_prompts.push(serde_json::from_value(entry.take())?);
                }
            }
        }
        Ok(())
    }

    /// Saves `advanced_formatting.json` atomically.
    pub fn save_formatting(&self, fmt: &AdvancedFormattingConfig) -> Result<(), StorageError> {
        let json = serde_json::to_string_pretty(fmt)?;
        atomic_write(&self.formatting_path(), json.as_bytes())
    }

    fn preset_category_dir(&self, category: &str) -> Result<PathBuf, StorageError> {
        let safe_cat = match category {
            "context" | "instruct" | "sysprompt" | "reasoning" | "textgen" | "openai" => category,
            _ => return Err(StorageError::InvalidPath(category.to_string())),
        };
        Ok(self.presets_dir().join(safe_cat))
    }

    /// Lists preset names (without `.json`) inside a category (`context`, `instruct`, `sysprompt`, `reasoning`, `textgen`).
    pub fn list_presets(&self, category: &str) -> Result<Vec<String>, StorageError> {
        let dir = self.preset_category_dir(category)?;
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut names = Vec::new();
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) == Some("json")
                && let Some(stem) = path.file_stem().and_then(|s| s.to_str())
            {
                if category == "openai"
                    && stem == "Default"
                    && self
                        .get_preset(category, stem)
                        .is_ok_and(|v| is_bundled_preset_identical(category, "Default.json", &v))
                {
                    continue;
                }
                names.push(stem.to_string());
            }
        }
        names.sort_by_key(|a| a.to_lowercase());
        Ok(names)
    }

    fn preset_file_path(
        &self,
        category: &str,
        name: &str,
    ) -> Result<(PathBuf, String), StorageError> {
        let dir = self.preset_category_dir(category)?;
        let safe_name = sanitize_segment(name)?;
        let file = if safe_name.ends_with(".json") {
            safe_name
        } else {
            format!("{safe_name}.json")
        };
        Ok((dir, file))
    }

    /// Reads a preset JSON object by category and name.
    pub fn get_preset(&self, category: &str, name: &str) -> Result<Value, StorageError> {
        let (dir, file) = self.preset_file_path(category, name)?;
        let raw = fs::read_to_string(dir.join(file))?;
        Ok(serde_json::from_str(&raw)?)
    }

    /// Saves or overwrites a preset JSON object in a category.
    pub fn save_preset(
        &self,
        category: &str,
        name: &str,
        payload: &Value,
    ) -> Result<(), StorageError> {
        let (dir, file) = self.preset_file_path(category, name)?;
        fs::create_dir_all(&dir)?;
        let json = serde_json::to_string_pretty(payload)?;
        atomic_write(&dir.join(file), json.as_bytes())
    }

    /// Deletes a preset JSON file from a category.
    pub fn delete_preset(&self, category: &str, name: &str) -> Result<(), StorageError> {
        let (dir, file) = self.preset_file_path(category, name)?;
        let path = dir.join(file);
        if path.exists() {
            fs::remove_file(path)?;
        }
        Ok(())
    }

    /// Restores a bundled default preset if it exists in `BUNDLED_PRESETS`.
    pub fn restore_preset(
        &self,
        category: &str,
        name: &str,
    ) -> Result<Option<Value>, StorageError> {
        let (dir, file) = self.preset_file_path(category, name)?;
        for (cat, bundled_file, contents) in BUNDLED_PRESETS {
            if *cat == category && *bundled_file == file {
                fs::create_dir_all(&dir)?;
                atomic_write(&dir.join(&file), contents.as_bytes())?;
                return Ok(Some(serde_json::from_str(contents)?));
            }
        }
        Ok(None)
    }

    /// Loads `settings.json`, returning defaults if it does not exist yet.
    pub fn load_settings(&self) -> Result<AppSettings, StorageError> {
        let path = self.settings_path();
        if !path.exists() {
            let defaults = AppSettings::default();
            self.save_settings(&defaults)?;
            return Ok(defaults);
        }
        let raw = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    /// Saves `settings.json` atomically.
    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), StorageError> {
        let json = serde_json::to_string_pretty(settings)?;
        atomic_write(&self.settings_path(), json.as_bytes())
    }

    /// Loads `ui_state.json`, initializing defaults if missing.
    pub fn load_ui_state(&self) -> Result<UiState, StorageError> {
        let path = self.ui_state_path();
        if !path.exists() {
            let state = UiState::default();
            self.save_ui_state(&state)?;
            return Ok(state);
        }
        let raw = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    /// Saves `ui_state.json` atomically.
    pub fn save_ui_state(&self, state: &UiState) -> Result<(), StorageError> {
        let json = serde_json::to_string_pretty(state)?;
        atomic_write(&self.ui_state_path(), json.as_bytes())
    }

    fn load_machine_secrets(&self) -> Result<SecretsMap, StorageError> {
        let path = self.secrets_path();
        if !path.exists() {
            return Ok(SecretsMap::default());
        }
        let raw = fs::read_to_string(path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    /// Loads an API key for `provider` from per-machine `secrets.json`, falling back
    /// to untracked local developer overrides (env vars or `secrets.local.json`).
    pub fn get_api_key(&self, provider: &str) -> Result<String, StorageError> {
        let secrets = self.load_machine_secrets()?;
        if let Some(key) = secrets.api_keys.get(provider)
            && !key.trim().is_empty()
        {
            return Ok(key.clone());
        }
        Ok(read_dev_secret_override(provider).unwrap_or_default())
    }

    /// Saves or clears an API key for `provider` into this machine's isolated `secrets.json`.
    pub fn set_api_key(&self, provider: &str, key: &str) -> Result<(), StorageError> {
        fs::create_dir_all(self.machine_dir())?;
        let path = self.secrets_path();
        let mut secrets = self.load_machine_secrets()?;

        let mut cleaned = key.trim().trim_matches(|c| c == '"' || c == '\'').trim();
        if let Some(rest) = cleaned
            .strip_prefix("Bearer ")
            .or_else(|| cleaned.strip_prefix("bearer "))
        {
            cleaned = rest.trim().trim_matches(|c| c == '"' || c == '\'').trim();
        }

        if cleaned.is_empty() {
            secrets.api_keys.remove(provider);
        } else {
            secrets
                .api_keys
                .insert(provider.to_string(), cleaned.to_string());
        }

        let json = serde_json::to_string_pretty(&secrets)?;
        atomic_write(&path, json.as_bytes())
    }

    /// Returns non-sensitive status metadata about per-machine key storage.
    pub fn get_machine_secrets_info(&self) -> Result<MachineSecretsInfo, StorageError> {
        let secrets = self.load_machine_secrets()?;
        let configured_providers = secrets
            .api_keys
            .iter()
            .filter(|(_, v)| !v.trim().is_empty())
            .map(|(k, _)| k.clone())
            .collect();

        let known = [
            "openai-compatible",
            "custom",
            "openai",
            "deepseek",
            "anthropic",
            "claude",
            "gemini",
            "makersuite",
            "vertexai",
            "openrouter",
            "mistralai",
            "groq",
            "xai",
            "cohere",
            "perplexity",
            "fireworks",
            "togetherai",
            "chutes",
            "electronhub",
            "nanogpt",
            "siliconflow",
            "siliconflow_cn",
            "moonshot",
            "minimax",
            "minimax_cn",
            "zai",
            "zai_coding",
            "aimlapi",
            "ai21",
            "pollinations",
            "cometapi",
            "workers_ai",
            "azure_openai",
            "featherless",
            "infermaticai",
            "mancer",
            "dreamgen",
            "huggingface",
            "ollama",
            "llamacpp",
            "lmstudio",
            "koboldcpp",
            "ooba",
            "vllm",
            "aphrodite",
            "tabby",
        ];
        let dev_override_providers = known
            .iter()
            .filter(|p| read_dev_secret_override(p).is_some())
            .map(|p| (*p).to_string())
            .collect();

        Ok(MachineSecretsInfo {
            machine_id: current_machine_id(),
            machine_name: current_machine_name(),
            secrets_path: self.secrets_path().to_string_lossy().into_owned(),
            configured_providers,
            dev_override_providers,
        })
    }

    /// Lists all valid `.png` character cards in `characters/`.
    pub fn list_characters(&self) -> Result<Vec<CharacterSummary>, StorageError> {
        let mut results = Vec::new();
        for entry in fs::read_dir(self.characters_dir())? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("png") {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            if let Some(cached) = cached_character_summary(&path) {
                results.push(cached);
                continue;
            }
            let bytes = fs::read(&path)?;
            if let Ok(card) = read_card_from_png(&bytes) {
                let summary = self.summarize_character(file_name, &card, &bytes);
                store_character_summary(&path, &summary);
                results.push(summary);
            }
        }
        let dates = self.import_dates().unwrap_or_default();
        for summary in &mut results {
            if let Some(date) = dates.get(&summary.file_name) {
                summary.imported_at = *date;
            }
        }
        results.sort_by_key(|a| a.name.to_lowercase());
        Ok(results)
    }

    fn import_dates(&self) -> Result<BTreeMap<String, i64>, StorageError> {
        let path = self.user_root.join("character-imports.json");
        if !path.exists() {
            return Ok(BTreeMap::new());
        }
        Ok(serde_json::from_slice(&fs::read(path)?)?)
    }

    // An atomic PNG edit replaces its filesystem creation stamp. Preserve the original
    // before the first edit, including for cards imported by older releases.
    fn remember_import(&self, name: &str, new_card: bool) -> Result<i64, StorageError> {
        let mut dates = self.import_dates()?;
        if !new_card && let Some(date) = dates.get(name) {
            return Ok(*date);
        }
        let date = if new_card {
            chrono::Utc::now().timestamp_millis()
        } else {
            card_created_ms(&self.characters_dir().join(name))
        };
        dates.insert(name.into(), date);
        atomic_write(
            &self.user_root.join("character-imports.json"),
            &serde_json::to_vec(&dates)?,
        )?;
        Ok(date)
    }

    /// Reads a full `CharacterCard` by its PNG filename.
    pub fn get_character(&self, file_name: &str) -> Result<CharacterCard, StorageError> {
        let safe_name = sanitize_segment(file_name)?;
        let bytes = fs::read(self.characters_dir().join(safe_name))?;
        Ok(read_card_from_png(&bytes)?)
    }

    /// Full-resolution avatar data URL for the character detail view. Summaries only
    /// carry the cached thumbnail so listing the library stays small over IPC.
    pub fn character_avatar_data_url(&self, file_name: &str) -> Result<String, StorageError> {
        let safe_name = sanitize_segment(file_name)?;
        let bytes = fs::read(self.characters_dir().join(safe_name))?;
        Ok(format!("data:image/png;base64,{}", BASE64.encode(&bytes)))
    }

    /// Small JPEG thumbnail data URL for a character avatar, cached under
    /// `images/character-thumbs/<stem>.<png-size>.jpg` and rebuilt when the PNG changes.
    fn character_avatar_thumb_data_url(&self, file_name: &str, png_bytes: &[u8]) -> String {
        let stem = file_name.strip_suffix(".png").unwrap_or(file_name);
        let safe_stem = sanitize_stem(stem);
        if safe_stem.is_empty() {
            return format!("data:image/png;base64,{}", BASE64.encode(png_bytes));
        }
        let thumb_name = format!("{safe_stem}.{}.jpg", png_bytes.len());
        let thumb_path = self.character_thumb_dir().join(&thumb_name);
        if let Ok(cached) = fs::read(&thumb_path)
            && !cached.is_empty()
        {
            return format!("data:image/jpeg;base64,{}", BASE64.encode(&cached));
        }
        match build_character_thumb(png_bytes) {
            Some(thumb) => {
                if fs::create_dir_all(self.character_thumb_dir()).is_ok() {
                    let _ = atomic_write(&thumb_path, &thumb);
                    let prefix = format!("{safe_stem}.");
                    if let Ok(entries) = fs::read_dir(self.character_thumb_dir()) {
                        for entry in entries.flatten() {
                            let name = entry.file_name().to_string_lossy().into_owned();
                            if name != thumb_name
                                && name.starts_with(&prefix)
                                && name.ends_with(".jpg")
                            {
                                let _ = fs::remove_file(entry.path());
                            }
                        }
                    }
                }
                format!("data:image/jpeg;base64,{}", BASE64.encode(&thumb))
            }
            None => format!("data:image/png;base64,{}", BASE64.encode(png_bytes)),
        }
    }

    /// Updates an existing character PNG card's embedded `chara` / `ccv3` metadata in place.
    pub fn save_character(
        &self,
        file_name: &str,
        card: &CharacterCard,
    ) -> Result<CharacterSummary, StorageError> {
        let safe_name = sanitize_segment(file_name)?;
        let path = self.characters_dir().join(&safe_name);
        let existing_png = fs::read(&path)?;
        let updated_png = write_card_to_png(&existing_png, card)?;
        let imported_at = self.remember_import(&safe_name, false)?;
        atomic_write(&path, &updated_png)?;
        invalidate_character_summary(&path);

        Ok(CharacterSummary {
            imported_at,
            ..self.summarize_character(safe_name, card, &updated_png)
        })
    }

    /// Replaces a character's portrait image while preserving embedded `chara`/`ccv3` metadata.
    pub fn replace_character_avatar(
        &self,
        file_name: &str,
        new_png_bytes: &[u8],
    ) -> Result<CharacterSummary, StorageError> {
        let safe_name = sanitize_segment(file_name)?;
        let card = self.get_character(&safe_name)?;
        let updated_png = write_card_to_png(new_png_bytes, &card)?;
        let path = self.characters_dir().join(&safe_name);
        let imported_at = self.remember_import(&safe_name, false)?;
        atomic_write(&path, &updated_png)?;
        invalidate_character_summary(&path);
        Ok(CharacterSummary {
            imported_at,
            ..self.summarize_character(safe_name, &card, &updated_png)
        })
    }

    /// Toggles or sets the favorite flag stored in `card.data.extensions["fav"]`.
    pub fn set_character_favorite(
        &self,
        file_name: &str,
        fav: bool,
    ) -> Result<CharacterSummary, StorageError> {
        let mut card = self.get_character(file_name)?;
        card.data
            .extensions
            .insert("fav".to_string(), Value::Bool(fav));
        self.save_character(file_name, &card)
    }

    /// Duplicates a character card PNG to a unique filename and returns its summary.
    pub fn duplicate_character(&self, file_name: &str) -> Result<CharacterSummary, StorageError> {
        let safe_name = sanitize_segment(file_name)?;
        let src_bytes = fs::read(self.characters_dir().join(&safe_name))?;
        let mut card = read_card_from_png(&src_bytes)?;
        card.data.name = format!("{} (Copy)", card.data.name);

        let stem = safe_name.strip_suffix(".png").unwrap_or(&safe_name);
        let target_name = self.unique_png_filename(&format!("{stem}_copy"))?;
        let new_bytes = write_card_to_png(&src_bytes, &card)?;
        let target_path = self.characters_dir().join(&target_name);
        atomic_write(&target_path, &new_bytes)?;
        invalidate_character_summary(&target_path);
        Ok(CharacterSummary {
            imported_at: self
                .remember_import(&target_name, true)
                .unwrap_or_else(|_| card_created_ms(&self.characters_dir().join(&target_name))),
            ..self.summarize_character(target_name, &card, &new_bytes)
        })
    }

    /// Deletes a character PNG card, optionally removes its chats, and cleans tag mappings.
    pub fn delete_character(
        &self,
        file_name: &str,
        delete_chats: bool,
    ) -> Result<(), StorageError> {
        let safe_name = sanitize_segment(file_name)?;
        if delete_chats {
            self.forget_sessions(false, &safe_name, None)?;
        }
        let card_path = self.characters_dir().join(&safe_name);
        let mut dates = self.import_dates()?;
        if dates.remove(&safe_name).is_some() {
            atomic_write(
                &self.user_root.join("character-imports.json"),
                &serde_json::to_vec(&dates)?,
            )?;
        }
        if card_path.exists() {
            fs::remove_file(&card_path)?;
        }
        invalidate_character_summary(&card_path);

        if delete_chats {
            let chat_dir = self.character_chat_dir(&safe_name)?;
            if chat_dir.exists() {
                fs::remove_dir_all(chat_dir)?;
            }
        }

        let mut ui = self.load_ui_state()?;
        ui.tag_map.remove(&safe_name);
        ui.prefs.character_backgrounds.remove(&safe_name);
        ui.prefs.dialogue_colors.remove(&safe_name);
        self.save_ui_state(&ui)?;
        Ok(())
    }

    /// Imports raw PNG bytes containing a `chara`/`ccv3` card into `characters/`.
    pub fn import_character_png(
        &self,
        file_name: &str,
        png_bytes: &[u8],
    ) -> Result<CharacterSummary, StorageError> {
        let card = read_card_from_png(png_bytes)?;
        let requested_stem = file_name
            .trim()
            .strip_suffix(".png")
            .unwrap_or(file_name)
            .trim();
        let base_stem = if requested_stem.is_empty() {
            sanitize_stem(&card.data.name)
        } else {
            sanitize_stem(requested_stem)
        };
        let safe_name = self.unique_png_filename(&base_stem)?;
        let target = self.characters_dir().join(&safe_name);
        atomic_write(&target, png_bytes)?;
        invalidate_character_summary(&target);

        Ok(CharacterSummary {
            imported_at: self
                .remember_import(&safe_name, true)
                .unwrap_or_else(|_| card_created_ms(&self.characters_dir().join(&safe_name))),
            ..self.summarize_character(safe_name, &card, png_bytes)
        })
    }

    /// Imports a JSON character card using `base_png` as its portrait image.
    pub fn import_character_json(
        &self,
        base_png: &[u8],
        json_str: &str,
    ) -> Result<CharacterSummary, StorageError> {
        let card = CharacterCard::from_card_json(json_str)?;
        self.create_character_png(base_png, &card)
    }

    /// Creates a new PNG character card from metadata + a base PNG image.
    pub fn create_character_png(
        &self,
        base_png: &[u8],
        card: &CharacterCard,
    ) -> Result<CharacterSummary, StorageError> {
        let encoded = write_card_to_png(base_png, card)?;
        let stem = sanitize_stem(&card.data.name);
        let safe_name = self.unique_png_filename(&stem)?;
        let target = self.characters_dir().join(&safe_name);
        atomic_write(&target, &encoded)?;
        invalidate_character_summary(&target);
        Ok(CharacterSummary {
            imported_at: self
                .remember_import(&safe_name, true)
                .unwrap_or_else(|_| card_created_ms(&self.characters_dir().join(&safe_name))),
            ..self.summarize_character(safe_name, card, &encoded)
        })
    }

    /// Returns raw PNG bytes or serialized V3 JSON for exporting a character card.
    pub fn export_character(&self, file_name: &str, format: &str) -> Result<Vec<u8>, StorageError> {
        let safe_name = sanitize_segment(file_name)?;
        let png_bytes = fs::read(self.characters_dir().join(&safe_name))?;
        if format.eq_ignore_ascii_case("json") {
            let card = read_card_from_png(&png_bytes)?;
            let json = card.to_v3_json()?;
            return Ok(json.into_bytes());
        }
        Ok(png_bytes)
    }

    fn unique_png_filename(&self, stem: &str) -> Result<String, StorageError> {
        let base = sanitize_stem(stem);
        let first = sanitize_segment(&format!("{base}.png"))?;
        if !self.characters_dir().join(&first).exists() {
            return Ok(first);
        }
        for i in 2..1000 {
            let candidate = sanitize_segment(&format!("{base}_{i}.png"))?;
            if !self.characters_dir().join(&candidate).exists() {
                return Ok(candidate);
            }
        }
        Err(StorageError::InvalidPath(format!(
            "could not allocate unique filename for {base}"
        )))
    }

    /// Lists global lorebook JSON files in `worlds/` and parses them into `CharacterBook`s.
    pub fn load_all_worlds(&self) -> Result<Vec<CharacterBook>, StorageError> {
        self.load_worlds_filtered(None)
    }

    /// Lists explicitly enabled global lorebook JSON files in `worlds/` (`enabled_worlds` in `ui_state`).
    pub fn load_active_worlds(&self) -> Result<Vec<CharacterBook>, StorageError> {
        let enabled = self
            .load_ui_state()
            .map(|u| u.prefs.enabled_worlds)
            .unwrap_or_default();
        if enabled.is_empty() {
            return Ok(Vec::new());
        }
        self.load_worlds_filtered(Some(&enabled))
    }

    /// Loads specific standalone lorebooks from `worlds/` by filename along with their display names.
    pub fn load_worlds_named(
        &self,
        file_names: &[String],
    ) -> Result<Vec<(String, CharacterBook)>, StorageError> {
        let mut out = Vec::new();
        for raw_name in file_names {
            let Ok(safe) = sanitize_segment(raw_name) else {
                continue;
            };
            let path = self.worlds_dir().join(&safe);
            if !path.exists() {
                continue;
            }
            if let Ok(raw) = fs::read_to_string(&path)
                && let Ok(world) = serde_json::from_str::<WorldInfoBook>(&raw)
            {
                let display = world
                    .name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| safe.strip_suffix(".json").unwrap_or(&safe).to_string());
                let entries = world.entries.values().map(Into::into).collect();
                out.push((
                    display,
                    CharacterBook {
                        name: world.name,
                        scan_depth: world
                            .extra
                            .get("scan_depth")
                            .and_then(Value::as_u64)
                            .and_then(|v| v.try_into().ok()),
                        token_budget: world
                            .extra
                            .get("token_budget")
                            .and_then(Value::as_u64)
                            .and_then(|v| v.try_into().ok()),
                        recursive_scanning: world
                            .extra
                            .get("recursive_scanning")
                            .and_then(Value::as_bool),
                        entries,
                        extensions: world.extensions,
                        extra: world.extra,
                        ..Default::default()
                    },
                ));
            }
        }
        Ok(out)
    }

    fn load_worlds_filtered(
        &self,
        enabled_only: Option<&[String]>,
    ) -> Result<Vec<CharacterBook>, StorageError> {
        let mut books = Vec::new();
        for entry in fs::read_dir(self.worlds_dir())? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            if let Some(allowed) = enabled_only
                && !allowed.iter().any(|w| w == &file_name)
            {
                continue;
            }
            let raw = fs::read_to_string(&path)?;
            if let Ok(world) = serde_json::from_str::<WorldInfoBook>(&raw) {
                let entries = world.entries.values().map(Into::into).collect();
                books.push(CharacterBook {
                    name: world.name,
                    scan_depth: world
                        .extra
                        .get("scan_depth")
                        .and_then(Value::as_u64)
                        .and_then(|v| v.try_into().ok()),
                    token_budget: world
                        .extra
                        .get("token_budget")
                        .and_then(Value::as_u64)
                        .and_then(|v| v.try_into().ok()),
                    recursive_scanning: world
                        .extra
                        .get("recursive_scanning")
                        .and_then(Value::as_bool),
                    entries,
                    extensions: world.extensions,
                    extra: world.extra,
                    ..Default::default()
                });
            }
        }
        Ok(books)
    }

    /// Lists summary metadata for standalone World Info files in `worlds/`.
    pub fn list_worlds(&self) -> Result<Vec<WorldSummary>, StorageError> {
        let enabled = self
            .load_ui_state()
            .map(|u| u.prefs.enabled_worlds)
            .unwrap_or_default();
        let mut out = Vec::new();
        for entry in fs::read_dir(self.worlds_dir())? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let raw = fs::read_to_string(&path)?;
            if let Ok(world) = serde_json::from_str::<WorldInfoBook>(&raw) {
                let fallback_name = file_name.strip_suffix(".json").unwrap_or(&file_name);
                let active_entry_count = world
                    .entries
                    .values()
                    .filter(|e| !e.disable && !e.content.trim().is_empty())
                    .count();
                let constant_count = world
                    .entries
                    .values()
                    .filter(|e| !e.disable && e.constant)
                    .count();
                let token_estimate: usize = world
                    .entries
                    .values()
                    .filter(|e| !e.disable)
                    .map(|e| st_domain::estimate_tokens(&e.content))
                    .sum();
                out.push(WorldSummary {
                    file_name: file_name.clone(),
                    name: world.name.unwrap_or_else(|| fallback_name.to_string()),
                    entry_count: world.entries.len(),
                    enabled: enabled.iter().any(|w| w == &file_name),
                    active_entry_count,
                    constant_count,
                    token_estimate,
                });
            }
        }
        out.sort_by_key(|a| a.name.to_lowercase());
        Ok(out)
    }

    /// Reads a standalone World Info book by filename (`worlds/<file_name>`).
    pub fn get_world(&self, file_name: &str) -> Result<WorldInfoBook, StorageError> {
        let safe = sanitize_segment(file_name)?;
        let raw = fs::read_to_string(self.worlds_dir().join(safe))?;
        Ok(serde_json::from_str(&raw)?)
    }

    /// Creates or saves a standalone World Info book inside `worlds/`.
    pub fn save_world(
        &self,
        file_name: &str,
        book: &WorldInfoBook,
    ) -> Result<WorldSummary, StorageError> {
        let trimmed = file_name.trim();
        let stem = trimmed.strip_suffix(".json").unwrap_or(trimmed);
        let safe = sanitize_segment(&format!("{}.json", sanitize_stem(stem)))?;
        let json = serde_json::to_string_pretty(book)?;
        atomic_write(&self.worlds_dir().join(&safe), json.as_bytes())?;
        self.list_worlds()?
            .into_iter()
            .find(|w| w.file_name == safe)
            .ok_or(StorageError::InvalidPath(safe))
    }

    /// Imports a World Info JSON string into `worlds/` (kept disabled until explicitly toggled ON).
    pub fn import_world_json(
        &self,
        file_name: &str,
        json_str: &str,
    ) -> Result<WorldSummary, StorageError> {
        let mut book: WorldInfoBook = serde_json::from_str(json_str)?;
        let stem = file_name
            .trim()
            .strip_suffix(".json")
            .unwrap_or(file_name.trim());
        if book.name.as_deref().is_none_or(|n| n.trim().is_empty()) && !stem.is_empty() {
            book.name = Some(stem.to_string());
        }
        let target_base = book
            .name
            .as_deref()
            .filter(|n| !n.trim().is_empty())
            .unwrap_or(stem);
        self.save_world(target_base, &book)
    }

    /// Disables all globally enabled lorebooks.
    pub fn disable_all_worlds(&self) -> Result<(), StorageError> {
        let mut ui = self.load_ui_state()?;
        ui.prefs.enabled_worlds.clear();
        self.save_ui_state(&ui)?;
        Ok(())
    }

    /// Deletes a standalone World Info file from `worlds/`.
    pub fn delete_world(&self, file_name: &str) -> Result<(), StorageError> {
        let safe = sanitize_segment(file_name)?;
        let path = self.worlds_dir().join(&safe);
        if path.exists() {
            fs::remove_file(path)?;
        }
        let _ = self.toggle_world_global(&safe, false);
        Ok(())
    }

    /// Enables or disables a global lorebook across all characters & profiles.
    pub fn toggle_world_global(&self, file_name: &str, enabled: bool) -> Result<(), StorageError> {
        let safe = sanitize_segment(file_name)?;
        let mut ui = self.load_ui_state()?;
        ui.prefs.disabled_worlds.retain(|w| w != &safe);
        if enabled {
            if !ui.prefs.enabled_worlds.iter().any(|w| w == &safe) {
                ui.prefs.enabled_worlds.push(safe);
            }
        } else {
            ui.prefs.enabled_worlds.retain(|w| w != &safe);
        }
        self.save_ui_state(&ui)?;
        Ok(())
    }

    /// Converts a character card's embedded `character_book` into a standalone World Info
    /// file in `worlds/` (if needed) and links `data.extensions.world` on the card.
    pub fn import_and_link_character_lorebook(
        &self,
        file_name: &str,
        enable: bool,
    ) -> Result<CharacterSummary, StorageError> {
        let mut card = self.get_character(file_name)?;
        if enable {
            if let Some(book) = &card.data.character_book {
                let book_name = book
                    .name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| format!("{}'s Lorebook", card.data.name));

                let world_file = format!("{}.json", sanitize_stem(&book_name));
                let world_path = self.worlds_dir().join(&world_file);
                if !world_path.exists() {
                    let mut entries = BTreeMap::new();
                    for (idx, e) in book.entries.iter().enumerate() {
                        let uid = e.id.unwrap_or(idx as i64);
                        entries.insert(
                            idx.to_string(),
                            WorldInfoEntryJson {
                                uid,
                                key: e.keys.clone(),
                                keysecondary: e.secondary_keys.clone().unwrap_or_default(),
                                comment: e
                                    .comment
                                    .clone()
                                    .or_else(|| e.name.clone())
                                    .unwrap_or_default(),
                                content: e.content.clone(),
                                constant: e.constant.unwrap_or(false),
                                selective: e.selective.unwrap_or(false),
                                order: e.insertion_order,
                                position: if e.position.as_deref() == Some("after_char") {
                                    1
                                } else {
                                    0
                                },
                                disable: !e.enabled,
                                case_sensitive: e.case_sensitive,
                                extra: e.extra.clone(),
                            },
                        );
                    }
                    let mut extra = book.extra.clone();
                    if let Some(depth) = book.scan_depth {
                        extra.insert("scan_depth".into(), depth.into());
                    }
                    if let Some(budget) = book.token_budget {
                        extra.insert("token_budget".into(), budget.into());
                    }
                    if let Some(recursive) = book.recursive_scanning {
                        extra.insert("recursive_scanning".into(), recursive.into());
                    }
                    let world = WorldInfoBook {
                        name: Some(book_name.clone()),
                        entries,
                        extensions: book.extensions.clone(),
                        extra,
                    };
                    let json = serde_json::to_string_pretty(&world)?;
                    atomic_write(&world_path, json.as_bytes())?;
                }
                card.data
                    .extensions
                    .insert("world".to_string(), Value::String(book_name));
            }
        } else {
            card.data
                .extensions
                .insert("world".to_string(), Value::String(String::new()));
            if let Some(book) = &card.data.character_book {
                let book_name = book
                    .name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| format!("{}'s Lorebook", card.data.name));
                let world_file = format!("{}.json", sanitize_stem(&book_name));
                let _ = self.toggle_world_global(&world_file, false);
            }
        }
        self.save_character(file_name, &card)
    }

    /// Lists `.jsonl` chats for a character (`chats/<character_stem>/`).
    pub fn list_chats(&self, character_file: &str) -> Result<Vec<ChatSummary>, StorageError> {
        self.session_summaries(self.character_chat_dir(character_file)?)
    }
    fn session_summaries(&self, char_dir: PathBuf) -> Result<Vec<ChatSummary>, StorageError> {
        if !char_dir.exists() {
            return Ok(Vec::new());
        }

        let mut summaries = Vec::new();
        for entry in fs::read_dir(char_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("jsonl") {
                continue;
            }
            let modified_ms = file_modified_ms(&path);
            let file_size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            if let Ok(JsonlSummary {
                title,
                message_count,
                token_count,
                preview,
                participants,
                cast,
            }) = summarize_jsonl_file(&path)
            {
                summaries.push(ChatSummary {
                    participants,
                    cast,
                    file_name: entry.file_name().to_string_lossy().into_owned(),
                    title,
                    message_count,
                    preview,
                    last_mes: modified_ms,
                    token_count,
                    file_size_bytes,
                });
            }
        }
        summaries.sort_by(|a, b| {
            b.last_mes
                .cmp(&a.last_mes)
                .then_with(|| b.file_name.cmp(&a.file_name))
        });
        Ok(summaries)
    }

    /// Lists all recent chats across all characters for the Main Menu hub view
    /// without re-encoding PNG portraits (UI resolves portraits from loaded characters).
    pub fn list_all_recent_chats(&self) -> Result<Vec<RecentChatEntry>, StorageError> {
        let mut all = Vec::new();
        for entry in fs::read_dir(self.characters_dir())? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("png") {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let Ok(chat_dir) = self.character_chat_dir(&file_name) else {
                continue;
            };
            if !chat_dir.exists() {
                continue;
            }
            let chats = self.list_chats(&file_name)?;
            if chats.is_empty() {
                continue;
            }
            let character_name = fs::read(&path)
                .ok()
                .and_then(|b| read_card_from_png(&b).ok())
                .map(|c| c.data.name)
                .unwrap_or_else(|| {
                    file_name
                        .strip_suffix(".png")
                        .unwrap_or(&file_name)
                        .to_string()
                });
            for chat in chats {
                all.push(RecentChatEntry {
                    participants: chat.participants,
                    cast: chat.cast,
                    character_file: file_name.clone(),
                    character_name: character_name.clone(),
                    avatar_data_url: String::new(),
                    file_name: chat.file_name,
                    title: chat.title,
                    message_count: chat.message_count,
                    preview: chat.preview,
                    last_mes: chat.last_mes,
                    token_count: chat.token_count,
                    file_size_bytes: chat.file_size_bytes,
                });
            }
        }
        all.sort_by_key(|a| std::cmp::Reverse(a.last_mes));
        Ok(all)
    }

    /// Creates a new `.jsonl` chat seeded with the character's `first_mes`.
    pub fn create_chat(
        &self,
        character_file: &str,
        user_name: &str,
    ) -> Result<(String, ChatTranscript), StorageError> {
        let card = self.get_character(character_file)?;
        let char_dir = self.character_chat_dir(character_file)?;
        fs::create_dir_all(&char_dir)?;

        let stamp = chrono::Utc::now()
            .format("%Y-%m-%d_%H-%M-%S_%9f")
            .to_string();
        let file_name = format!("{}_{}.jsonl", sanitize_stem(&card.data.name), stamp);

        let macro_ctx = MacroContext::from_card(&card, user_name, "");
        let mut messages = Vec::new();
        if !card.data.first_mes.trim().is_empty() {
            let expanded_first = substitute_macros(&card.data.first_mes, &macro_ctx);
            let mut first =
                ChatMessage::new(MessageRole::Assistant, &card.data.name, expanded_first);
            for alt in &card.data.alternate_greetings {
                if !alt.trim().is_empty() {
                    first.swipes.push(substitute_macros(alt, &macro_ctx));
                }
            }
            messages.push(first);
        }

        let transcript = ChatTranscript {
            header: ChatHeader {
                user_name: user_name.to_string(),
                character_name: card.data.name.clone(),
                create_date: chrono::Utc::now().to_rfc3339(),
                ..Default::default()
            },
            messages,
        };

        self.save_chat(character_file, &file_name, &transcript)?;
        Ok((file_name, transcript))
    }

    /// Renames a chat `.jsonl` file inside the character's chat folder.
    pub fn rename_chat(
        &self,
        character_file: &str,
        old_file: &str,
        new_name: &str,
    ) -> Result<String, StorageError> {
        let dir = self.character_chat_dir(character_file)?;
        let safe_old = sanitize_segment(old_file)?;
        let clean_stem = new_name
            .trim()
            .strip_suffix(".jsonl")
            .unwrap_or(new_name.trim());
        let safe_new = sanitize_segment(&format!("{}.jsonl", sanitize_stem(clean_stem)))?;
        let old_path = dir.join(&safe_old);
        let new_path = dir.join(&safe_new);
        if old_path.exists() && old_path != new_path {
            if new_path.exists() {
                return Err(StorageError::InvalidPath(safe_new));
            }
            let mut entries = self.archive_entries()?;
            let mut changed = false;
            for r in &mut entries {
                if !r.session.group
                    && r.session.owner == character_file
                    && r.session.file == safe_old
                {
                    r.session.file = safe_new.clone();
                    changed = true;
                }
            }
            fs::rename(&old_path, &new_path)?;
            if let Err(e) = self.rename_story_ref(character_file, &safe_old, &safe_new) {
                fs::rename(&new_path, &old_path)?;
                return Err(e);
            }
            if changed && let Err(e) = self.write_archive(entries) {
                self.rename_story_ref(character_file, &safe_new, &safe_old)?;
                fs::rename(new_path, old_path)?;
                return Err(e);
            }
        }
        Ok(safe_new)
    }

    /// Deletes a single `.jsonl` chat file for a character.
    pub fn delete_chat(&self, character_file: &str, chat_file: &str) -> Result<(), StorageError> {
        let dir = self.character_chat_dir(character_file)?;
        let path = dir.join(sanitize_segment(chat_file)?);
        self.forget_sessions(false, character_file, Some(chat_file))?;
        if path.exists() {
            fs::remove_file(&path)?;
        }
        invalidate_chat_summary(&path);
        Ok(())
    }

    /// Loads a `.jsonl` chat transcript for a character.
    pub fn load_chat(
        &self,
        character_file: &str,
        chat_file: &str,
    ) -> Result<ChatTranscript, StorageError> {
        let path = self
            .character_chat_dir(character_file)?
            .join(sanitize_segment(chat_file)?);
        let raw = fs::read_to_string(path)?;
        self.story_load(
            false,
            character_file,
            chat_file,
            ChatTranscript::from_jsonl(&raw)?,
        )
    }

    /// Atomically saves a `.jsonl` chat transcript.
    pub fn save_chat(
        &self,
        character_file: &str,
        chat_file: &str,
        transcript: &ChatTranscript,
    ) -> Result<(), StorageError> {
        let char_dir = self.character_chat_dir(character_file)?;
        fs::create_dir_all(&char_dir)?;
        let path = char_dir.join(sanitize_segment(chat_file)?);
        if !path.exists() {
            self.register_chapter(false, character_file, chat_file, transcript)?;
        }
        let jsonl = transcript.to_jsonl()?;
        atomic_write(&path, jsonl.as_bytes())?;
        invalidate_chat_summary(&path);
        Ok(())
    }

    /// Lists image gallery items for a character from `images/<char_name>/` and V3 `data.assets`.
    pub fn list_character_gallery(
        &self,
        file_name: &str,
    ) -> Result<Vec<GalleryItem>, StorageError> {
        let card = self.get_character(file_name)?;
        let mut items = Vec::new();
        let safe_folder = sanitize_stem(&card.data.name);
        let folder_path = self.images_dir().join(&safe_folder);
        if folder_path.exists() {
            for entry in fs::read_dir(folder_path)? {
                let entry = entry?;
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().into_owned();
                if let Some(mime) = image_mime_for_path(&path) {
                    let bytes = fs::read(&path)?;
                    items.push(GalleryItem {
                        src: format!("data:{mime};base64,{}", BASE64.encode(bytes)),
                        title: name,
                        is_video: false,
                    });
                }
            }
        }
        if let Some(assets) = card
            .data
            .extensions
            .get("assets")
            .and_then(|v| v.as_array())
        {
            for asset in assets {
                if let Some(uri) = asset.get("uri").and_then(|v| v.as_str())
                    && (uri.starts_with("http://")
                        || uri.starts_with("https://")
                        || uri.starts_with("data:"))
                {
                    let title = asset
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Card Asset")
                        .to_string();
                    let lower = uri.to_ascii_lowercase();
                    let is_video = lower.ends_with(".mp4") || lower.ends_with(".webm");
                    items.push(GalleryItem {
                        src: uri.to_string(),
                        title,
                        is_video,
                    });
                }
            }
        }
        Ok(items)
    }

    /// Saves an image into `data/<handle>/images/<char_name>/` for character gallery use.
    pub fn upload_character_gallery_image(
        &self,
        file_name: &str,
        image_name: &str,
        bytes: &[u8],
    ) -> Result<GalleryItem, StorageError> {
        let card = self.get_character(file_name)?;
        let safe_folder = sanitize_stem(&card.data.name);
        let dir = self.images_dir().join(&safe_folder);
        fs::create_dir_all(&dir)?;
        let clean = sanitize_image_filename(image_name, "gallery.png")?;
        let target = dir.join(&clean);
        atomic_write(&target, bytes)?;
        let mime = image_mime_for_path(&target).unwrap_or("image/png");
        Ok(GalleryItem {
            src: format!("data:{mime};base64,{}", BASE64.encode(bytes)),
            title: clean,
            is_video: false,
        })
    }

    /// Deletes a local gallery image file from `data/<handle>/images/<char_name>/`.
    pub fn delete_character_gallery_image(
        &self,
        file_name: &str,
        image_name: &str,
    ) -> Result<(), StorageError> {
        let card = self.get_character(file_name)?;
        let safe_folder = sanitize_stem(&card.data.name);
        let safe_img = sanitize_segment(image_name)?;
        let path = self.images_dir().join(safe_folder).join(safe_img);
        if path.exists() {
            fs::remove_file(path)?;
        }
        Ok(())
    }

    /// Saves an embedded chat image into `data/<handle>/images/chat/` and returns its data URL + filename.
    pub fn save_embedded_image(
        &self,
        subfolder: &str,
        image_name: &str,
        bytes: &[u8],
    ) -> Result<GalleryItem, StorageError> {
        // `subfolder` is a relative path such as `chat-attachments/<character>`.
        let dir = self.images_dir().join(sanitize_rel_path(subfolder)?);
        fs::create_dir_all(&dir)?;
        let stamp = chrono::Utc::now().format("%Y%m%d_%H%M%S_%3f").to_string();
        let base_clean = sanitize_image_filename(image_name, "image.png")?;
        let unique_name = format!("{stamp}_{base_clean}");
        let target = dir.join(&unique_name);
        atomic_write(&target, bytes)?;
        let mime = image_mime_for_path(&target).unwrap_or("image/png");
        Ok(GalleryItem {
            src: format!("data:{mime};base64,{}", BASE64.encode(bytes)),
            title: unique_name,
            is_video: false,
        })
    }

    /// Lists all backgrounds in `data/<handle>/backgrounds/`.
    pub fn list_backgrounds(&self) -> Result<Vec<BackgroundSummary>, StorageError> {
        let mut items = Vec::new();
        for entry in fs::read_dir(self.backgrounds_dir())? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            if let Some(mime) = image_mime_for_path(&path) {
                let file_name = entry.file_name().to_string_lossy().into_owned();
                let bytes = fs::read(&path)?;
                items.push(BackgroundSummary {
                    file_name,
                    data_url: format!("data:{mime};base64,{}", BASE64.encode(bytes)),
                });
            }
        }
        items.sort_by_key(|a| a.file_name.to_lowercase());
        Ok(items)
    }

    /// Saves a new background image into `data/<handle>/backgrounds/`.
    pub fn upload_background(
        &self,
        file_name: &str,
        bytes: &[u8],
    ) -> Result<BackgroundSummary, StorageError> {
        let clean = sanitize_image_filename(file_name, "background.png")?;
        let target = self.backgrounds_dir().join(&clean);
        atomic_write(&target, bytes)?;
        let mime = image_mime_for_path(&target).unwrap_or("image/png");
        Ok(BackgroundSummary {
            file_name: clean,
            data_url: format!("data:{mime};base64,{}", BASE64.encode(bytes)),
        })
    }

    /// Deletes a background image from `data/<handle>/backgrounds/`.
    pub fn delete_background(&self, file_name: &str) -> Result<(), StorageError> {
        let safe = sanitize_segment(file_name)?;
        let path = self.backgrounds_dir().join(safe);
        if path.exists() {
            fs::remove_file(path)?;
        }
        Ok(())
    }

    /// Lists personas, seeding a default persona from `settings.json` if none exist yet.
    pub fn list_personas(
        &self,
        fallback_avatar_png: &[u8],
    ) -> Result<Vec<PersonaSummary>, StorageError> {
        let mut ui = self.load_ui_state()?;
        if ui.personas.is_empty() {
            let settings = self.load_settings()?;
            let avatar_id = "user-default.png".to_string();
            let avatar_path = self.personas_dir().join(&avatar_id);
            if !avatar_path.exists() {
                atomic_write(&avatar_path, fallback_avatar_png)?;
            }
            ui.personas.push(PersonaProfile {
                avatar_id: avatar_id.clone(),
                name: settings.user_name,
                description: settings.persona_description,
                ..Default::default()
            });
            ui.active_persona = Some(avatar_id.clone());
            ui.default_persona = Some(avatar_id);
            self.save_ui_state(&ui)?;
        }

        let active = ui.active_persona.as_deref();
        let default = ui.default_persona.as_deref();
        let mut out = Vec::with_capacity(ui.personas.len());
        for p in &ui.personas {
            let avatar_data_url = self
                .read_persona_avatar_data_url(&p.avatar_id)
                .unwrap_or_else(|| {
                    format!(
                        "data:image/png;base64,{}",
                        BASE64.encode(fallback_avatar_png)
                    )
                });
            out.push(PersonaSummary {
                avatar_id: p.avatar_id.clone(),
                name: p.name.clone(),
                title: p.title.clone(),
                description: p.description.clone(),
                position: p.position,
                depth: p.depth,
                role: p.role,
                lorebook: p.lorebook.clone(),
                connections: p.connections.clone(),
                avatar_data_url,
                is_active: active == Some(p.avatar_id.as_str()),
                is_default: default == Some(p.avatar_id.as_str()),
            });
        }
        Ok(out)
    }

    /// Creates or updates a persona profile and syncs active persona into `settings.json`.
    pub fn save_persona(
        &self,
        profile: PersonaProfile,
        avatar_bytes: Option<&[u8]>,
        fallback_avatar_png: &[u8],
    ) -> Result<PersonaSummary, StorageError> {
        let safe_id = sanitize_image_filename(&profile.avatar_id, "persona.png")?;
        let avatar_path = self.personas_dir().join(&safe_id);
        if let Some(bytes) = avatar_bytes {
            atomic_write(&avatar_path, bytes)?;
        } else if !avatar_path.exists() {
            atomic_write(&avatar_path, fallback_avatar_png)?;
        }

        let mut ui = self.load_ui_state()?;
        let mut stored = profile;
        stored.avatar_id = safe_id.clone();

        if let Some(existing) = ui.personas.iter_mut().find(|p| p.avatar_id == safe_id) {
            *existing = stored.clone();
        } else {
            ui.personas.push(stored.clone());
        }

        let is_active = ui.active_persona.as_deref() == Some(safe_id.as_str());
        if is_active {
            let mut settings = self.load_settings()?;
            settings.user_name = stored.name.clone();
            settings.persona_description = stored.description.clone();
            self.save_settings(&settings)?;
        }

        self.save_ui_state(&ui)?;
        let list = self.list_personas(fallback_avatar_png)?;
        list.into_iter()
            .find(|p| p.avatar_id == safe_id)
            .ok_or(StorageError::InvalidPath(safe_id))
    }

    /// Sets the active persona and updates `settings.json` `user_name` & `persona_description`.
    pub fn set_active_persona(&self, avatar_id: &str) -> Result<(), StorageError> {
        let safe_id = sanitize_segment(avatar_id)?;
        let mut ui = self.load_ui_state()?;
        let Some(persona) = ui.personas.iter().find(|p| p.avatar_id == safe_id).cloned() else {
            return Err(StorageError::InvalidPath(safe_id));
        };
        ui.active_persona = Some(safe_id);
        self.save_ui_state(&ui)?;

        let mut settings = self.load_settings()?;
        settings.user_name = persona.name;
        settings.persona_description = persona.description;
        self.save_settings(&settings)?;
        Ok(())
    }

    /// Deletes a persona profile and its avatar image.
    pub fn delete_persona(&self, avatar_id: &str) -> Result<(), StorageError> {
        let safe_id = sanitize_segment(avatar_id)?;
        let path = self.personas_dir().join(&safe_id);
        if path.exists() {
            fs::remove_file(path)?;
        }
        let mut ui = self.load_ui_state()?;
        ui.personas.retain(|p| p.avatar_id != safe_id);
        let was_active = ui.active_persona.as_deref() == Some(safe_id.as_str());
        if was_active {
            ui.active_persona = ui.personas.first().map(|p| p.avatar_id.clone());
        }
        if ui.default_persona.as_deref() == Some(safe_id.as_str()) {
            ui.default_persona = None;
        }
        ui.prefs.persona_dialogue_colors.remove(&safe_id);
        self.save_ui_state(&ui)?;

        if was_active {
            let mut settings = self.load_settings()?;
            if let Some(next_p) = ui
                .active_persona
                .as_deref()
                .and_then(|id| ui.personas.iter().find(|p| p.avatar_id == id))
            {
                settings.user_name = next_p.name.clone();
                settings.persona_description = next_p.description.clone();
            } else {
                settings.persona_description.clear();
            }
            self.save_settings(&settings)?;
        }
        Ok(())
    }

    fn read_persona_avatar_data_url(&self, avatar_id: &str) -> Option<String> {
        let safe = sanitize_segment(avatar_id).ok()?;
        let path = self.personas_dir().join(safe);
        let bytes = fs::read(&path).ok()?;
        let mime = image_mime_for_path(&path).unwrap_or("image/png");
        Some(format!("data:{mime};base64,{}", BASE64.encode(bytes)))
    }

    fn character_chat_dir(&self, character_file: &str) -> Result<PathBuf, StorageError> {
        let safe_file = sanitize_segment(character_file)?;
        let stem = safe_file.strip_suffix(".png").unwrap_or(&safe_file);
        Ok(self.chats_dir().join(stem))
    }

    fn group_chat_dir(&self, group_id: &str) -> Result<PathBuf, StorageError> {
        let safe = sanitize_segment(group_id)?;
        let stem = safe.strip_suffix(".json").unwrap_or(&safe);
        Ok(self.chats_dir().join("_groups").join(stem))
    }

    /// Lists all saved multi-character Group Chat profiles.
    pub fn list_groups(&self) -> Result<Vec<GroupProfile>, StorageError> {
        let dir = self.groups_dir();
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            if let Ok(raw) = fs::read_to_string(&path)
                && let Ok(mut g) = serde_json::from_str::<GroupProfile>(&raw)
            {
                if g.id.is_empty() {
                    g.id = entry.file_name().to_string_lossy().into_owned();
                }
                out.push(g);
            }
        }
        out.sort_by(|a, b| {
            b.created_ms
                .cmp(&a.created_ms)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(out)
    }

    /// Loads a single `GroupProfile` by `id`.
    pub fn get_group(&self, id: &str) -> Result<GroupProfile, StorageError> {
        let safe = sanitize_segment(id)?;
        let file_name = if safe.ends_with(".json") {
            safe
        } else {
            format!("{safe}.json")
        };
        let raw = fs::read_to_string(self.groups_dir().join(file_name))?;
        Ok(serde_json::from_str(&raw)?)
    }

    /// Creates or updates a `GroupProfile`.
    pub fn save_group(&self, mut group: GroupProfile) -> Result<GroupProfile, StorageError> {
        fs::create_dir_all(self.groups_dir())?;
        if group.name.trim().is_empty() {
            group.name = "Group Chat".to_string();
        }
        if group.created_ms == 0 {
            group.created_ms = chrono::Utc::now().timestamp_millis();
        }
        let id_clean = if group.id.trim().is_empty() {
            format!(
                "{}_{}.json",
                sanitize_stem(&group.name),
                chrono::Utc::now().timestamp()
            )
        } else {
            let s = sanitize_segment(&group.id)?;
            if s.ends_with(".json") {
                s
            } else {
                format!("{s}.json")
            }
        };
        group.id = id_clean.clone();
        let json = serde_json::to_string_pretty(&group)?;
        atomic_write(&self.groups_dir().join(id_clean), json.as_bytes())?;
        Ok(group)
    }

    /// Deletes a `GroupProfile` and its chat folder.
    pub fn delete_group(&self, id: &str) -> Result<(), StorageError> {
        let safe = sanitize_segment(id)?;
        let file_name = if safe.ends_with(".json") {
            safe.clone()
        } else {
            format!("{safe}.json")
        };
        self.forget_sessions(true, &file_name, None)?;
        let path = self.groups_dir().join(&file_name);
        if path.exists() {
            fs::remove_file(path)?;
        }
        if let Ok(dir) = self.group_chat_dir(&file_name)
            && dir.exists()
        {
            let _ = fs::remove_dir_all(dir);
        }
        Ok(())
    }

    /// Creates a new `.jsonl` chat for a group, seeding member greetings if available.
    pub fn create_group_chat(
        &self,
        group_id: &str,
        user_name: &str,
    ) -> Result<(String, ChatTranscript), StorageError> {
        let mut group = self.get_group(group_id)?;
        let dir = self.group_chat_dir(&group.id)?;
        fs::create_dir_all(&dir)?;

        let stamp = chrono::Utc::now()
            .format("%Y-%m-%d_%H-%M-%S_%9f")
            .to_string();
        let file_name = format!("{}_{}.jsonl", sanitize_stem(&group.name), stamp);

        let mut messages = Vec::new();
        for member_file in &group.members {
            if let Ok(card) = self.get_character(member_file)
                && !card.data.first_mes.trim().is_empty()
            {
                let macro_ctx = MacroContext::from_card(&card, user_name, "");
                let greeting = substitute_macros(&card.data.first_mes, &macro_ctx);
                let mut msg = ChatMessage::new(MessageRole::Assistant, &card.data.name, greeting);
                msg.extra.insert(
                    "character_file".to_string(),
                    Value::String(member_file.clone()),
                );
                messages.push(msg);
            }
        }

        let transcript = ChatTranscript {
            header: ChatHeader {
                user_name: user_name.to_string(),
                character_name: group.name.clone(),
                create_date: chrono::Utc::now().to_rfc3339(),
                chat_metadata: BTreeMap::new(),
            },
            messages,
        };
        self.save_group_chat(&group.id, &file_name, &transcript)?;
        group.chat_file = file_name.clone();
        let _ = self.save_group(group);
        Ok((file_name, transcript))
    }

    /// Loads a `.jsonl` transcript belonging to a Group Chat.
    pub fn load_group_chat(
        &self,
        group_id: &str,
        chat_file: &str,
    ) -> Result<ChatTranscript, StorageError> {
        let dir = self.group_chat_dir(group_id)?;
        let safe_chat = sanitize_segment(chat_file)?;
        let path = dir.join(safe_chat);
        let raw = fs::read_to_string(path)?;
        self.story_load(true, group_id, chat_file, ChatTranscript::from_jsonl(&raw)?)
    }

    /// Saves a `.jsonl` transcript belonging to a Group Chat.
    pub fn save_group_chat(
        &self,
        group_id: &str,
        chat_file: &str,
        transcript: &ChatTranscript,
    ) -> Result<(), StorageError> {
        let dir = self.group_chat_dir(group_id)?;
        fs::create_dir_all(&dir)?;
        let safe_chat = sanitize_segment(chat_file)?;
        let serialized = transcript.to_jsonl()?;
        let path = dir.join(safe_chat);
        if !path.exists() {
            self.register_chapter(true, group_id, chat_file, transcript)?;
        }
        atomic_write(&path, serialized.as_bytes())?;
        invalidate_chat_summary(&path);
        Ok(())
    }
}

/// Avatar data URLs are heavy (a full PNG in base64 per card), so summaries are memoized per
/// `(path, mtime, size)`; a card that is rewritten (favourite, avatar, import) is invalidated
/// explicitly and also misses on mtime/size.
type CharacterSummaryEntry = (std::time::SystemTime, u64, CharacterSummary);
static CHARACTER_SUMMARY_CACHE: LazyLock<Mutex<HashMap<PathBuf, CharacterSummaryEntry>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

const CHARACTER_SUMMARY_CACHE_LIMIT: usize = 4096;

fn cached_character_summary(path: &Path) -> Option<CharacterSummary> {
    let stamp = file_stamp(path);
    let cache = CHARACTER_SUMMARY_CACHE.lock().ok()?;
    let (cached_stamp, cached_size, summary) = cache.get(path)?;
    if *cached_stamp == stamp.0 && *cached_size == stamp.1 {
        return Some(summary.clone());
    }
    None
}

fn store_character_summary(path: &Path, summary: &CharacterSummary) {
    let (stamp, size) = file_stamp(path);
    if let Ok(mut cache) = CHARACTER_SUMMARY_CACHE.lock() {
        if cache.len() >= CHARACTER_SUMMARY_CACHE_LIMIT {
            cache.clear();
        }
        cache.insert(path.to_path_buf(), (stamp, size, summary.clone()));
    }
}

#[cfg(test)]
fn character_summary_is_cached(path: &Path) -> bool {
    CHARACTER_SUMMARY_CACHE
        .lock()
        .map(|c| c.contains_key(path))
        .unwrap_or(false)
}

fn invalidate_character_summary(path: &Path) {
    if let Ok(mut cache) = CHARACTER_SUMMARY_CACHE.lock() {
        cache.remove(path);
    }
}

const CHARACTER_THUMB_WIDTH: u32 = 384;
const CHARACTER_THUMB_QUALITY: u8 = 80;

fn build_character_thumb(png_bytes: &[u8]) -> Option<Vec<u8>> {
    let img = image::load_from_memory(png_bytes).ok()?;
    let (width, height) = (img.width(), img.height());
    if width == 0 || height == 0 {
        return None;
    }
    let target_w = width.min(CHARACTER_THUMB_WIDTH);
    let target_h = ((height as u64 * target_w as u64) / width as u64).max(1) as u32;
    let resized = if target_w < width {
        img.thumbnail(target_w, target_h)
    } else {
        img
    };
    let rgb = resized.to_rgb8();
    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut out);
    let mut encoder =
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut cursor, CHARACTER_THUMB_QUALITY);
    encoder.encode_image(&rgb).ok()?;
    Some(out)
}

impl UserStore {
    fn summarize_character(
        &self,
        file_name: String,
        card: &CharacterCard,
        png_bytes: &[u8],
    ) -> CharacterSummary {
        summarize_character(self, file_name, card, png_bytes)
    }
}

fn summarize_character(
    store: &UserStore,
    file_name: String,
    card: &CharacterCard,
    png_bytes: &[u8],
) -> CharacterSummary {
    let fav = card
        .data
        .extensions
        .get("fav")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let linked_world = card
        .data
        .extensions
        .get("world")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let has_lorebook = card
        .data
        .character_book
        .as_ref()
        .is_some_and(|b| !b.entries.is_empty());

    let avatar_data_url = store.character_avatar_thumb_data_url(&file_name, png_bytes);
    CharacterSummary {
        imported_at: card_created_ms(&store.characters_dir().join(&file_name)),
        file_name,
        name: card.data.name.clone(),
        description: card.data.description.clone(),
        first_mes: card.data.first_mes.clone(),
        tags: card.data.tags.clone(),
        spec: card.spec,
        avatar_data_url,
        fav,
        creator: card.data.creator.clone(),
        character_version: card.data.character_version.clone(),
        has_lorebook,
        linked_world,
    }
}

/// Cached metadata for one `.jsonl` chat, keyed by `(path, mtime, size)` so a file rewritten
/// from outside the store (sync client, hand edit) is re-parsed instead of served stale.
#[derive(Clone)]
struct JsonlSummary {
    participants: Vec<(String, String)>,
    pub cast: Vec<(String, String)>,
    title: String,
    message_count: usize,
    token_count: usize,
    preview: String,
}

type ChatSummaryEntry = (std::time::SystemTime, u64, JsonlSummary);
static CHAT_SUMMARY_CACHE: LazyLock<Mutex<HashMap<PathBuf, ChatSummaryEntry>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

const CHAT_SUMMARY_CACHE_LIMIT: usize = 4096;

/// Lists a chat file's title, message count, token estimate and preview without re-reading an
/// unchanged transcript: results are memoized per `(mtime, size)`.
fn summarize_jsonl_file(path: &Path) -> Result<JsonlSummary, StorageError> {
    let (stamp, size) = file_stamp(path);

    if let Ok(cache) = CHAT_SUMMARY_CACHE.lock()
        && let Some((cached_stamp, cached_size, summary)) = cache.get(path)
        && *cached_stamp == stamp
        && *cached_size == size
    {
        return Ok(summary.clone());
    }

    let summary = parse_jsonl_summary(path)?;
    if let Ok(mut cache) = CHAT_SUMMARY_CACHE.lock() {
        if cache.len() >= CHAT_SUMMARY_CACHE_LIMIT {
            cache.clear();
        }
        cache.insert(path.to_path_buf(), (stamp, size, summary.clone()));
    }
    Ok(summary)
}

fn invalidate_chat_summary(path: &Path) {
    if let Ok(mut cache) = CHAT_SUMMARY_CACHE.lock() {
        cache.remove(path);
    }
}

fn parse_jsonl_summary(path: &Path) -> Result<JsonlSummary, StorageError> {
    let file = fs::File::open(path)?;
    let mut reader = BufReader::new(file);
    let mut line = String::new();
    let mut saw_header = false;
    let mut participants = Vec::new();
    let mut cast = Vec::new();
    let mut title = String::new();
    let mut count = 0usize;
    let mut token_count = 0usize;
    let mut last_line = String::new();

    loop {
        line.clear();
        let read = reader.read_line(&mut line)?;
        if read == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !saw_header {
            let header = serde_json::from_str::<ChatHeader>(trimmed).map_err(|e| {
                StorageError::Domain(DomainError::InvalidChatLine {
                    line: 1,
                    message: e.to_string(),
                })
            })?;
            if let Some(entries) = header
                .chat_metadata
                .get("side_characters")
                .and_then(|v| v.as_array())
            {
                for entry in entries {
                    if let Some(name) = entry["name"]
                        .as_str()
                        .map(str::trim)
                        .filter(|n| !n.is_empty())
                    {
                        let photo = entry["photo"]
                            .as_str()
                            .filter(|v| v.starts_with("data:image/jpeg;base64,"))
                            .unwrap_or_default();
                        cast.push((name.to_owned(), photo.to_owned()));
                    }
                }
            }
            title = header
                .chat_metadata
                .get("chat_title")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            saw_header = true;
            continue;
        }
        if let Ok(msg) = serde_json::from_str::<ChatMessage>(trimmed) {
            if msg.is_user {
                let id = msg
                    .extra
                    .get("persona_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();
                if !participants.iter().any(|(key, name): &(String, String)| {
                    key == id && (!id.is_empty() || name == &msg.name)
                }) {
                    participants.push((id.to_owned(), msg.name.clone()));
                }
            }
            if !msg.is_hidden() {
                let clean = strip_reasoning_blocks(&msg.mes, "", "");
                token_count += estimate_tokens(&clean);
            }
            count += 1;
            last_line.clear();
            last_line.push_str(trimmed);
        }
    }

    if count == 0 {
        return Ok(JsonlSummary {
            participants,
            cast,
            title,
            message_count: 0,
            token_count: 0,
            preview: String::new(),
        });
    }
    let last_msg: ChatMessage = serde_json::from_str(&last_line).map_err(|e| {
        StorageError::Domain(DomainError::InvalidChatLine {
            line: count + 1,
            message: e.to_string(),
        })
    })?;
    let clean_preview = strip_reasoning_blocks(&last_msg.mes, "", "");
    let preview = clean_preview.trim().chars().take(240).collect();
    Ok(JsonlSummary {
        participants,
        cast,
        title,
        message_count: count,
        token_count,
        preview,
    })
}

/// Full-precision `(modified, size)` stamp for the metadata caches. Milliseconds were too
/// coarse: two writes inside the same millisecond with the same length looked unchanged.
fn file_stamp(path: &Path) -> (std::time::SystemTime, u64) {
    match fs::metadata(path) {
        Ok(meta) => (meta.modified().unwrap_or(UNIX_EPOCH), meta.len()),
        Err(_) => (UNIX_EPOCH, 0),
    }
}

fn card_created_ms(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|m| m.created().or_else(|_| m.modified()))
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn file_modified_ms(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn image_mime_for_path(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        _ => None,
    }
}

/// Sanitizes a relative path made of one or more segments (`chat-attachments/<char>`) by
/// validating each segment with [`sanitize_segment`]. Absolute paths, drive prefixes, empty
/// segments and `.`/`..` traversal are rejected, so the result can be joined under a store
/// directory safely.
fn sanitize_rel_path(path: &str) -> Result<PathBuf, StorageError> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(StorageError::InvalidPath(path.to_string()));
    }
    let starts_absolute = trimmed.starts_with('/') || trimmed.starts_with('\\');
    if starts_absolute || trimmed.contains(':') {
        return Err(StorageError::InvalidPath(path.to_string()));
    }
    let mut out = PathBuf::new();
    for segment in trimmed.split(['/', '\\']) {
        let segment = segment.trim();
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(StorageError::InvalidPath(path.to_string()));
        }
        out.push(sanitize_segment(segment)?);
    }
    Ok(out)
}

fn sanitize_segment(segment: &str) -> Result<String, StorageError> {
    let trimmed = segment.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
    {
        return Err(StorageError::InvalidPath(segment.to_string()));
    }
    Ok(trimmed.to_string())
}

fn sanitize_stem(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "character".to_string()
    } else {
        cleaned
    }
}

fn sanitize_image_filename(requested: &str, fallback: &str) -> Result<String, StorageError> {
    let trimmed = requested.trim();
    let path = Path::new(trimmed);
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif"))
        .unwrap_or_else(|| "png".to_string());
    let stem_raw = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(fallback.strip_suffix(".png").unwrap_or("image"));
    let stem = sanitize_stem(stem_raw);
    sanitize_segment(&format!("{stem}.{ext}"))
}

/// Monotonic suffix so two writers targeting the same file never share a temp file.
static TMP_SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), StorageError> {
    let parent = target
        .parent()
        .ok_or_else(|| StorageError::InvalidPath(target.display().to_string()))?;
    fs::create_dir_all(parent)?;
    let file_name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "write".to_string());
    // Sibling temp file in the same directory so the rename never crosses a filesystem,
    // and a dot-prefixed unique-ish name so two files with the same stem cannot collide.
    let tmp = parent.join(format!(
        ".{}.{}.{}.tmp",
        file_name,
        std::process::id(),
        TMP_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        // Flush the payload before it becomes visible under the real name.
        file.sync_all()?;
    }
    if let Err(err) = replace_file(&tmp, target) {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    sync_dir(parent);
    Ok(())
}

/// Renames `tmp` over `target`. `fs::rename` replaces an existing destination on Unix and on
/// Windows, but Windows routinely refuses while another process (indexer, antivirus) holds
/// either file open, so back off and retry before giving up.
fn replace_file(tmp: &Path, target: &Path) -> std::io::Result<()> {
    const BACKOFF_MS: [u64; 5] = [10, 20, 40, 80, 160];
    let mut last_err = None;
    for (attempt, delay) in BACKOFF_MS.iter().enumerate() {
        match fs::rename(tmp, target) {
            Ok(()) => return Ok(()),
            Err(err) => {
                last_err = Some(err);
                if attempt + 1 < BACKOFF_MS.len() {
                    std::thread::sleep(std::time::Duration::from_millis(*delay));
                }
            }
        }
    }
    if target.is_file()
        && let Ok(()) = fs::remove_file(target)
        && let Ok(()) = fs::rename(tmp, target)
    {
        return Ok(());
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::other("rename failed")))
}

/// Best-effort directory fsync so the rename itself is durable on Unix. Windows has no
/// portable directory handle, so it is skipped there.
fn sync_dir(dir: &Path) {
    #[cfg(unix)]
    {
        if let Ok(handle) = fs::File::open(dir) {
            let _ = handle.sync_all();
        }
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
    }
}

fn current_machine_name() -> String {
    if let Ok(custom) = std::env::var("RUSTYTAVERN_MACHINE_ID")
        && !custom.trim().is_empty()
    {
        return custom.trim().to_string();
    }
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "local-machine".to_string())
}

fn current_machine_id() -> String {
    if let Ok(custom) = std::env::var("RUSTYTAVERN_MACHINE_ID")
        && !custom.trim().is_empty()
    {
        return sanitize_stem(custom.trim()).to_ascii_lowercase();
    }
    let host = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "local".to_string());
    let domain = std::env::var("USERDOMAIN").unwrap_or_default();
    let user = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_default();
    machine_id_from_parts(
        &host,
        &domain,
        &user,
        std::env::consts::OS,
        std::env::consts::ARCH,
    )
}

fn machine_id_from_parts(host: &str, domain: &str, user: &str, os: &str, arch: &str) -> String {
    let slug = sanitize_stem(host)
        .to_ascii_lowercase()
        .chars()
        .take(18)
        .collect::<String>();
    let fingerprint = format!("{host}|{domain}|{user}|{os}|{arch}");
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in fingerprint.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{slug}-{:08x}", (hash & 0xffff_ffff) as u32)
}

fn read_dev_secret_override(provider: &str) -> Option<String> {
    let norm = sanitize_stem(provider).to_ascii_uppercase();
    let env_candidates = [
        format!("RUSTYTAVERN_API_KEY_{norm}"),
        format!("{norm}_API_KEY"),
    ];
    for var in &env_candidates {
        if let Ok(val) = std::env::var(var)
            && !val.trim().is_empty()
        {
            return Some(val.trim().to_string());
        }
    }

    let dev_file = std::env::var("RUSTYTAVERN_DEV_SECRETS")
        .ok()
        .map(PathBuf::from)
        .filter(|p| p.exists())
        .or_else(|| {
            std::env::current_dir()
                .ok()
                .map(|cwd| cwd.join("secrets.local.json"))
                .filter(|p| p.exists())
        });

    if let Some(path) = dev_file {
        return read_secret_from_local_file(&path, provider);
    }
    None
}

fn read_secret_from_local_file(path: &Path, provider: &str) -> Option<String> {
    let raw = fs::read_to_string(path).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    if let Some(key) = val
        .get("api_keys")
        .and_then(|m| m.get(provider))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        return Some(key.trim().to_string());
    }
    val.get(provider)
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_icons_roundtrip_and_default_for_legacy_profiles() {
        let mut prefs: UiPrefs = serde_json::from_str("{}").unwrap();
        assert!(prefs.model_icons.is_empty());
        let icon = ModelIcon::Mono {
            letters: "MR".into(),
            color: 2,
        };
        prefs.model_icons.insert("demo".into(), icon.clone());
        let json = serde_json::to_string(&prefs).unwrap();
        let restored: UiPrefs = serde_json::from_str(&json).unwrap();
        assert_eq!(restored.model_icons["demo"], icon);
    }

    #[test]
    fn collection_names_are_optional_and_survive_reload() {
        let mut legacy = serde_json::to_value(UiPrefs::default()).unwrap();
        legacy
            .as_object_mut()
            .unwrap()
            .remove("chat_collection_names");
        let mut prefs: UiPrefs = serde_json::from_value(legacy).unwrap();
        assert!(prefs.chat_collection_names.is_empty());
        prefs
            .chat_collection_names
            .insert("luna.png".into(), "Harbor".into());
        let json = serde_json::to_string(&prefs).unwrap();
        let restored: UiPrefs = serde_json::from_str(&json).unwrap();
        assert_eq!(restored.chat_collection_names["luna.png"], "Harbor");
        assert!(restored.last_opened_chats.is_empty());
    }

    fn minimal_png() -> Vec<u8> {
        let mut png = vec![137, 80, 78, 71, 13, 10, 26, 10];
        let ihdr_data = [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0];
        let mut crc = crc32fast::Hasher::new();
        crc.update(b"IHDR");
        crc.update(&ihdr_data);
        png.extend_from_slice(&(ihdr_data.len() as u32).to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&ihdr_data);
        png.extend_from_slice(&crc.finalize().to_be_bytes());

        let mut iend_crc = crc32fast::Hasher::new();
        iend_crc.update(b"IEND");
        png.extend_from_slice(&0u32.to_be_bytes());
        png.extend_from_slice(b"IEND");
        png.extend_from_slice(&iend_crc.finalize().to_be_bytes());
        png
    }

    #[test]
    fn accessibility_defaults_and_profile_round_trip() {
        let mut prefs: UiPrefs = serde_json::from_str("{}").unwrap();
        assert_eq!(
            (prefs.interface_scale, prefs.chat_scale, prefs.bubble_scale),
            (100, 100, 100)
        );
        assert!(!prefs.review_before_send);
        prefs.interface_scale = 125;
        prefs.chat_scale = 180;
        prefs.bubble_scale = 90;
        prefs.review_before_send = true;
        let saved: UiPrefs = serde_json::from_value(serde_json::to_value(prefs).unwrap()).unwrap();
        assert_eq!(
            (saved.interface_scale, saved.chat_scale, saved.bubble_scale),
            (125, 180, 90)
        );
        assert!(saved.review_before_send);
    }

    #[test]
    fn settings_theme_defaults_to_midnight_and_round_trips() {
        let mut raw = serde_json::to_value(AppSettings::default()).unwrap();
        raw.as_object_mut().unwrap().remove("theme");
        let loaded: AppSettings = serde_json::from_value(raw).unwrap();
        assert_eq!(loaded.theme, "midnight");

        let picked = AppSettings {
            theme: "daylight".to_string(),
            ..Default::default()
        };
        let round: AppSettings =
            serde_json::from_str(&serde_json::to_string(&picked).unwrap()).unwrap();
        assert_eq!(round.theme, "daylight");
    }

    #[test]
    fn themes_and_session_order_belong_to_individual_profiles() {
        let root = std::env::temp_dir().join(format!(
            "rt_profile_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        for (user, theme, first) in [("a", "ember", "chapter"), ("b", "fjord", "fork")] {
            let store = UserStore::open(&root, user).unwrap();
            store
                .save_settings(&AppSettings {
                    theme: theme.into(),
                    ..Default::default()
                })
                .unwrap();
            let mut ui = store.load_ui_state().unwrap();
            ui.prefs
                .fork_order
                .insert("solo:demo.png".into(), vec![first.into()]);
            store.save_ui_state(&ui).unwrap();
        }
        for (user, theme, first) in [("a", "ember", "chapter"), ("b", "fjord", "fork")] {
            let store = UserStore::open(&root, user).unwrap();
            assert_eq!(store.load_settings().unwrap().theme, theme);
            assert_eq!(
                store.load_ui_state().unwrap().prefs.fork_order["solo:demo.png"],
                [first]
            );
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn creates_character_and_chat_lifecycle() {
        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_test_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let store = UserStore::open(&temp_root, "default-user").unwrap();
        let mut card = CharacterCard::new("Nova", "AI assistant", "Hello!", CardSpec::V3).unwrap();
        let summary = store.create_character_png(&minimal_png(), &card).unwrap();
        assert_eq!(summary.name, "Nova");

        card.data.personality = "Curious and concise".to_string();
        let updated = store.save_character(&summary.file_name, &card).unwrap();
        assert_eq!(updated.name, "Nova");

        let fav_updated = store
            .set_character_favorite(&summary.file_name, true)
            .unwrap();
        assert!(fav_updated.fav);
        assert!(summary.imported_at > 0);
        assert_eq!(fav_updated.imported_at, summary.imported_at);
        assert_eq!(
            store.list_characters().unwrap()[0].imported_at,
            summary.imported_at
        );

        let dup = store.duplicate_character(&summary.file_name).unwrap();
        assert!(dup.name.contains("(Copy)"));

        store.set_api_key("openai", "sk-test-123").unwrap();
        assert_eq!(store.get_api_key("openai").unwrap(), "sk-test-123");

        let (chat_file, transcript) = store.create_chat(&summary.file_name, "User").unwrap();
        assert_eq!(transcript.messages.len(), 1);

        let mut loaded = store.load_chat(&summary.file_name, &chat_file).unwrap();
        assert_eq!(loaded.messages[0].mes, "Hello!");
        loaded
            .messages
            .push(ChatMessage::new(MessageRole::User, "User", "Second line"));
        store
            .save_chat(&summary.file_name, &chat_file, &loaded)
            .unwrap();

        let recent = store.list_all_recent_chats().unwrap();
        assert_eq!(recent.len(), 1);
        assert_eq!(recent[0].character_name, "Nova");
        assert_eq!(recent[0].message_count, 2);
        assert_eq!(recent[0].preview, "Second line");

        let renamed = store
            .rename_chat(&summary.file_name, &chat_file, "Renamed Chat")
            .unwrap();
        assert_eq!(renamed, "Renamed_Chat.jsonl");
        store.delete_chat(&summary.file_name, &renamed).unwrap();
        assert!(store.list_chats(&summary.file_name).unwrap().is_empty());

        let world_json =
            r#"{"entries":{"0":{"uid":0,"key":["tavern"],"content":"A warm hearth."}}}"#;
        let w = store
            .import_world_json("TestWorld.json", world_json)
            .unwrap();
        assert!(!w.enabled);
        assert!(store.load_active_worlds().unwrap().is_empty());
        store.toggle_world_global(&w.file_name, true).unwrap();
        assert_eq!(store.load_active_worlds().unwrap().len(), 1);
        store.disable_all_worlds().unwrap();
        assert!(store.load_active_worlds().unwrap().is_empty());

        store.delete_character(&dup.file_name, true).unwrap();
        let _ = fs::remove_dir_all(temp_root);
    }

    #[test]
    fn manages_personas_backgrounds_and_ui_state() {
        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_ui_test_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let store = UserStore::open(&temp_root, "default-user").unwrap();
        let personas = store.list_personas(&minimal_png()).unwrap();
        assert_eq!(personas.len(), 1);
        assert!(personas[0].is_active);

        let new_p = PersonaProfile {
            avatar_id: "knight.png".to_string(),
            name: "Sir Roland".to_string(),
            title: "Paladin".to_string(),
            description: "Stalwart defender".to_string(),
            ..Default::default()
        };
        let saved = store.save_persona(new_p, None, &minimal_png()).unwrap();
        assert_eq!(saved.name, "Sir Roland");
        store.set_active_persona(&saved.avatar_id).unwrap();
        assert_eq!(store.load_settings().unwrap().user_name, "Sir Roland");

        let bg = store
            .upload_background("tavern.png", &minimal_png())
            .unwrap();
        assert_eq!(bg.file_name, "tavern.png");
        assert_eq!(store.list_backgrounds().unwrap().len(), 1);
        store.delete_background(&bg.file_name).unwrap();

        let _ = fs::remove_dir_all(temp_root);
    }

    #[test]
    fn seeds_and_parses_all_bundled_st_presets() {
        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_presets_test_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let store = UserStore::open(&temp_root, "default-user").unwrap();
        let ctx_list = store.list_presets("context").unwrap();
        let inst_list = store.list_presets("instruct").unwrap();
        let sys_list = store.list_presets("sysprompt").unwrap();
        let rsn_list = store.list_presets("reasoning").unwrap();
        let txt_list = store.list_presets("textgen").unwrap();

        assert!(ctx_list.contains(&"Llama 3 Instruct".to_string()));
        assert!(inst_list.contains(&"ChatML".to_string()));
        assert!(sys_list.contains(&"Roleplay - Immersive".to_string()));
        assert!(rsn_list.contains(&"DeepSeek".to_string()));
        assert!(txt_list.contains(&"Universal-Creative".to_string()));

        let fmt = store.load_formatting().unwrap();
        assert_eq!(fmt.instruct.name, "ChatML");
        assert_eq!(fmt.chat_preset, "Rusty-Tavern-AI-Guidance");
        assert!(
            fmt.chat_prompts
                .iter()
                .any(|p| p.identifier == "main" && p.enabled && p.content.contains("Guidance V2"))
        );
        assert!(
            !store
                .list_presets("openai")
                .unwrap()
                .contains(&"Default".to_owned())
        );
        store
            .save_preset("openai", "Default", &serde_json::json!({"custom":true}))
            .unwrap();
        assert!(
            store
                .list_presets("openai")
                .unwrap()
                .contains(&"Default".to_owned())
        );

        let _ = fs::remove_dir_all(temp_root);
    }

    #[test]
    fn isolates_secrets_per_machine_and_supports_local_dev_file() {
        let m1 = machine_id_from_parts("WORKSTATION-A", "CORP", "alice", "windows", "x86_64");
        let m2 = machine_id_from_parts("LAPTOP-B", "HOME", "alice", "windows", "x86_64");
        assert_ne!(m1, m2);

        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_secrets_test_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let store = UserStore::open(&temp_root, "default-user").unwrap();
        store.set_api_key("deepseek", "sk-ds-machine").unwrap();
        assert_eq!(store.get_api_key("deepseek").unwrap(), "sk-ds-machine");
        assert!(store.secrets_path().starts_with(store.machine_dir()));

        let info = store.get_machine_secrets_info().unwrap();
        assert!(info.configured_providers.contains(&"deepseek".to_string()));
        assert!(!info.machine_id.is_empty());

        let dev_path = temp_root.join("secrets.local.json");
        fs::write(&dev_path, r#"{"deepseek":"sk-dev-override"}"#).unwrap();
        assert_eq!(
            read_secret_from_local_file(&dev_path, "deepseek").as_deref(),
            Some("sk-dev-override")
        );

        let _ = fs::remove_dir_all(temp_root);
    }

    #[test]
    fn saves_embedded_lorebook_edits_through_png_roundtrip() {
        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_lore_test_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let store = UserStore::open(&temp_root, "default-user").unwrap();

        let mut card =
            CharacterCard::new("Nova", "Keeper of the archive.", "Hello!", CardSpec::V3).unwrap();
        card.data
            .extensions
            .insert("world".to_string(), serde_json::json!("Nova Lore"));
        card.data
            .extensions
            .insert("custom_flag".to_string(), serde_json::json!(true));
        let mut first_entry = st_domain::CharacterBookEntry {
            keys: vec!["vault".to_string()],
            content: "The vault holds the brass key.".to_string(),
            insertion_order: 100,
            comment: Some("Vault".to_string()),
            ..Default::default()
        };
        first_entry
            .extensions
            .insert("entry_meta".to_string(), serde_json::json!({"keep": 1}));
        card.data.character_book = Some(CharacterBook {
            name: Some("Nova Lore".to_string()),
            description: Some("House lore".to_string()),
            scan_depth: Some(4),
            token_budget: Some(3000),
            recursive_scanning: Some(false),
            entries: vec![first_entry],
            ..Default::default()
        });

        let summary = store.create_character_png(&minimal_png(), &card).unwrap();
        assert!(summary.has_lorebook);
        assert_eq!(summary.linked_world, "Nova Lore");

        let mut loaded = store.get_character(&summary.file_name).unwrap();
        let book = loaded.data.character_book.as_mut().unwrap();
        book.name = Some("Nova Lore v2".to_string());
        book.entries[0].content = "The vault now holds two keys.".to_string();
        book.entries[0].keys = vec!["vault".to_string(), "keys".to_string()];
        book.entries[0].enabled = false;
        book.entries[0].insertion_order = 42;
        book.entries.push(st_domain::CharacterBookEntry {
            keys: vec!["garden".to_string()],
            content: "Roses bloom along the wall.".to_string(),
            comment: Some("Garden".to_string()),
            enabled: true,
            position: Some("after_char".to_string()),
            ..Default::default()
        });

        let updated = store.save_character(&summary.file_name, &loaded).unwrap();
        assert!(updated.has_lorebook);
        assert_eq!(updated.linked_world, "Nova Lore");

        let reread = store.get_character(&summary.file_name).unwrap();
        let book = reread
            .data
            .character_book
            .expect("embedded lorebook survives save");
        assert_eq!(book.name.as_deref(), Some("Nova Lore v2"));
        assert_eq!(book.description.as_deref(), Some("House lore"));
        assert_eq!(book.scan_depth, Some(4));
        assert_eq!(book.entries.len(), 2);
        assert_eq!(book.entries[0].content, "The vault now holds two keys.");
        assert_eq!(
            book.entries[0].keys,
            vec!["vault".to_string(), "keys".to_string()]
        );
        assert!(!book.entries[0].enabled);
        assert_eq!(book.entries[0].insertion_order, 42);
        assert_eq!(book.entries[0].comment.as_deref(), Some("Vault"));
        assert_eq!(
            book.entries[0].extensions.get("entry_meta"),
            Some(&serde_json::json!({"keep": 1}))
        );
        assert_eq!(book.entries[1].content, "Roses bloom along the wall.");
        assert_eq!(book.entries[1].position.as_deref(), Some("after_char"));

        assert_eq!(
            reread.data.extensions.get("world").and_then(|v| v.as_str()),
            Some("Nova Lore")
        );
        assert_eq!(
            reread
                .data
                .extensions
                .get("custom_flag")
                .and_then(|v| v.as_bool()),
            Some(true)
        );
        assert_eq!(reread.data.name, "Nova");
        assert_eq!(reread.data.description, "Keeper of the archive.");
        assert_eq!(reread.spec, CardSpec::V3);
        store
            .import_and_link_character_lorebook(&summary.file_name, true)
            .unwrap();
        let worlds = store.load_all_worlds().unwrap();
        let linked = worlds
            .iter()
            .find(|w| w.name.as_deref() == Some("Nova Lore v2"))
            .unwrap();
        assert_eq!(linked.scan_depth, Some(4));
        assert_eq!(linked.token_budget, Some(3000));
        assert_eq!(linked.recursive_scanning, Some(false));

        let _ = fs::remove_dir_all(temp_root);
    }

    #[test]
    fn preserves_unknown_card_and_world_fields_through_disk_roundtrip() {
        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_unknown_fields_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let store = UserStore::open(&temp_root, "default-user").unwrap();

        let raw = r#"{
            "spec": "chara_card_v3",
            "spec_version": "3.0",
            "creation_date": 1600000000,
            "data": {
                "name": "Kaja",
                "description": "Cartographer.",
                "first_mes": "Hi.",
                "nickname": "Kae",
                "group_only_greetings": ["Hello travellers."],
                "extensions": {"world": "Kaja Lore", "talkativeness": "0.5"},
                "character_book": {
                    "name": "Kaja Lore",
                    "unknown_book_key": {"nested": [1, 2]},
                    "entries": [
                        {
                            "keys": ["map"],
                            "content": "Maps everywhere.",
                            "enabled": true,
                            "use_regex": true,
                            "match_whole_words": true,
                            "group": "geo",
                            "probability": 90,
                            "extensions": {"entry_meta": {"keep": true}}
                        }
                    ]
                }
            }
        }"#;
        let card = st_domain::CharacterCard::from_card_json(raw).unwrap();
        let summary = store.create_character_png(&minimal_png(), &card).unwrap();

        // Saving a favorite rewrites the whole PNG card — the path that used to drop fields.
        store
            .set_character_favorite(&summary.file_name, true)
            .unwrap();
        let after_fav = store.get_character(&summary.file_name).unwrap();
        assert_eq!(
            after_fav.data.extra.get("nickname"),
            Some(&serde_json::json!("Kae"))
        );
        assert_eq!(
            after_fav.data.extra.get("group_only_greetings"),
            Some(&serde_json::json!(["Hello travellers."]))
        );
        assert_eq!(
            after_fav.extra.get("creation_date"),
            Some(&serde_json::json!(1600000000))
        );
        assert_eq!(
            after_fav.data.extensions.get("talkativeness"),
            Some(&serde_json::json!("0.5"))
        );

        // Saving the embedded lorebook through save_character keeps unknown keys too.
        let mut edited = after_fav.clone();
        let book = edited.data.character_book.as_mut().unwrap();
        book.entries[0].content = "Maps, maps, maps.".to_string();
        store.save_character(&summary.file_name, &edited).unwrap();

        let reloaded = store.get_character(&summary.file_name).unwrap();
        let book = reloaded.data.character_book.as_ref().unwrap();
        assert_eq!(book.entries[0].content, "Maps, maps, maps.");
        assert_eq!(
            book.extra.get("unknown_book_key"),
            Some(&serde_json::json!({"nested": [1, 2]}))
        );
        let entry = &book.entries[0];
        assert_eq!(entry.extra.get("use_regex"), Some(&serde_json::json!(true)));
        assert_eq!(
            entry.extra.get("match_whole_words"),
            Some(&serde_json::json!(true))
        );
        assert_eq!(entry.extra.get("group"), Some(&serde_json::json!("geo")));
        assert_eq!(entry.extra.get("probability"), Some(&serde_json::json!(90)));
        assert_eq!(
            entry.extensions.get("entry_meta"),
            Some(&serde_json::json!({"keep": true}))
        );
        assert_eq!(
            reloaded.data.extra.get("nickname"),
            Some(&serde_json::json!("Kae"))
        );
        assert_eq!(
            reloaded.extra.get("creation_date"),
            Some(&serde_json::json!(1600000000))
        );

        // Worlds keep unknown book and entry keys through save_world → get_world.
        let world = st_domain::WorldInfoBook {
            name: Some("Kaja Lore".to_string()),
            entries: [(
                "0".to_string(),
                st_domain::lorebook::WorldInfoEntryJson {
                    uid: 0,
                    key: vec!["map".to_string()],
                    content: "Maps everywhere.".to_string(),
                    extra: [
                        ("use_regex".to_string(), serde_json::json!(true)),
                        ("match_whole_words".to_string(), serde_json::json!(true)),
                        ("selectiveLogic".to_string(), serde_json::json!(1)),
                        ("depth".to_string(), serde_json::json!(3)),
                    ]
                    .into_iter()
                    .collect(),
                    ..Default::default()
                },
            )]
            .into_iter()
            .collect(),
            extensions: [("x".to_string(), serde_json::json!(1))]
                .into_iter()
                .collect(),
            extra: [("wacky_book_key".to_string(), serde_json::json!("keep"))]
                .into_iter()
                .collect(),
        };
        let saved_world = store.save_world("Kaja Lore.json", &world).unwrap();
        let world_back = store.get_world(&saved_world.file_name).unwrap();
        assert_eq!(
            world_back.extra.get("wacky_book_key"),
            Some(&serde_json::json!("keep"))
        );
        assert_eq!(
            world_back.entries["0"].extra.get("selectiveLogic"),
            Some(&serde_json::json!(1))
        );
        assert_eq!(
            world_back.entries["0"].extra.get("match_whole_words"),
            Some(&serde_json::json!(true))
        );
        assert_eq!(world_back.entries["0"].content, "Maps everywhere.");

        // Reading the same world into a CharacterBook keeps the entry extras for prompts.
        let loaded = store
            .load_worlds_named(std::slice::from_ref(&saved_world.file_name))
            .unwrap();
        assert_eq!(
            loaded[0].1.entries[0].extra.get("depth"),
            Some(&serde_json::json!(3))
        );

        let _ = fs::remove_dir_all(temp_root);
    }

    #[test]
    fn atomic_write_overwrites_without_losing_the_target_and_cleans_up() {
        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_atomic_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let dir = temp_root.join("nested").join("deeper");
        let target = dir.join("chat.jsonl");

        // Creates missing parents.
        atomic_write(&target, b"first").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "first");

        // Overwrites in place and leaves no temp file behind.
        atomic_write(&target, b"second, longer payload").unwrap();
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            "second, longer payload"
        );
        let leftovers: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".tmp"))
            .collect();
        assert!(
            leftovers.is_empty(),
            "temp files left behind: {leftovers:?}"
        );

        // Same stem, different extensions must not share a temp file.
        let png = dir.join("album.png");
        let json = dir.join("album.json");
        atomic_write(&png, b"png-bytes").unwrap();
        atomic_write(&json, b"json-bytes").unwrap();
        assert_eq!(fs::read(&png).unwrap(), b"png-bytes");
        assert_eq!(fs::read(&json).unwrap(), b"json-bytes");

        // A failing rename surfaces an error and cleans the temp file up.
        let blocked = dir.join("blocked");
        fs::create_dir_all(&blocked).unwrap();
        assert!(atomic_write(&blocked, b"nope").is_err());
        assert!(
            fs::read_dir(&dir)
                .unwrap()
                .filter_map(|e| e.ok())
                .all(|e| { !e.file_name().to_string_lossy().ends_with(".tmp") })
        );

        let _ = fs::remove_dir_all(temp_root);
    }

    #[test]
    fn saves_embedded_images_into_a_subfolder_and_refuses_traversal() {
        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_images_test_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let store = UserStore::open(&temp_root, "default-user").unwrap();

        // The shape the desktop commands pass: a two-segment relative folder.
        let item = store
            .save_embedded_image("chat-attachments/ann.png", "pic.png", b"PNG-BYTES")
            .expect("chat attachment subfolder is accepted");
        assert!(item.src.starts_with("data:image/png;base64,"));
        let saved = store
            .images_dir()
            .join("chat-attachments")
            .join("ann.png")
            .join(&item.title);
        assert!(
            saved.is_file(),
            "image written under images/chat-attachments/<char>/"
        );
        assert_eq!(fs::read(&saved).unwrap(), b"PNG-BYTES");

        // Backslashes are accepted as separators too (Windows-style input).
        let item2 = store
            .save_embedded_image("chat-attachments\\bob.png", "pic.png", b"X")
            .expect("backslash separators are normalised");
        assert!(
            store
                .images_dir()
                .join("chat-attachments")
                .join("bob.png")
                .join(&item2.title)
                .is_file()
        );

        // Traversal and absolute paths stay refused.
        for bad in [
            "../escape",
            "chat-attachments/../../escape",
            "chat-attachments//nested",
            "/etc/passwd",
            "C:\\Windows\\system32",
            "",
        ] {
            assert!(
                store.save_embedded_image(bad, "pic.png", b"X").is_err(),
                "expected {bad:?} to be rejected"
            );
        }
        assert!(!temp_root.join("default-user").join("escape").exists());

        let _ = fs::remove_dir_all(temp_root);
    }

    #[test]
    fn chat_listing_reuses_cached_metadata_and_notices_external_edits() {
        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_chat_cache_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let store = UserStore::open(&temp_root, "default-user").unwrap();
        let card = CharacterCard::new("Cass", "Archivist.", "Hello!", CardSpec::V3).unwrap();
        let summary = store.create_character_png(&minimal_png(), &card).unwrap();
        let (chat_file, mut transcript) = store.create_chat(&summary.file_name, "User").unwrap();
        transcript.messages.push(ChatMessage::new(
            MessageRole::User,
            "User",
            "First question",
        ));
        transcript.messages.push(ChatMessage::new(
            MessageRole::Assistant,
            "Cass",
            "First answer",
        ));
        store
            .save_chat(&summary.file_name, &chat_file, &transcript)
            .unwrap();

        let first = store.list_chats(&summary.file_name).unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].message_count, 3);
        assert_eq!(first[0].preview, "First answer");

        // Repeated listing returns identical summaries (served from the cache).
        let second = store.list_chats(&summary.file_name).unwrap();
        assert_eq!(second[0].message_count, first[0].message_count);
        assert_eq!(second[0].token_count, first[0].token_count);
        assert_eq!(second[0].preview, first[0].preview);
        assert_eq!(second[0].last_mes, first[0].last_mes);

        // Same-length rewrite through the store: invalidation must not depend on size or clock.
        let mut same_len = transcript.clone();
        same_len.messages.pop();
        same_len.messages.pop();
        same_len.messages.push(ChatMessage::new(
            MessageRole::User,
            "User",
            "First question",
        ));
        same_len.messages.push(ChatMessage::new(
            MessageRole::Assistant,
            "Cass",
            "Second answe",
        ));
        store
            .save_chat(&summary.file_name, &chat_file, &same_len)
            .unwrap();
        let same_len_listing = store.list_chats(&summary.file_name).unwrap();
        assert_eq!(
            same_len_listing[0].preview, "Second answe",
            "a same-length rewrite must not be served from cache"
        );

        // An external rewrite (different size + mtime) must invalidate the entry.
        let path = store
            .character_chat_dir(&summary.file_name)
            .unwrap()
            .join(&chat_file);
        let mut grown = transcript.clone();
        grown.messages.push(ChatMessage::new(
            MessageRole::User,
            "User",
            "A much longer external edit",
        ));
        grown.messages.push(ChatMessage::new(
            MessageRole::Assistant,
            "Cass",
            "Edited from outside the store",
        ));
        fs::write(&path, grown.to_jsonl().unwrap()).unwrap();

        let third = store.list_chats(&summary.file_name).unwrap();
        assert_eq!(third[0].message_count, 5);
        assert_eq!(third[0].preview, "Edited from outside the store");

        // Deleting the chat leaves nothing behind in the listing.
        store.delete_chat(&summary.file_name, &chat_file).unwrap();
        assert!(store.list_chats(&summary.file_name).unwrap().is_empty());

        let _ = fs::remove_dir_all(temp_root);
    }

    #[test]
    fn caches_character_summaries_and_invalidates_on_change() {
        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_char_cache_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let store = UserStore::open(&temp_root, "default-user").unwrap();
        let card = CharacterCard::new("Wren", "Scout.", "Hello!", CardSpec::V3).unwrap();
        let created = store.create_character_png(&minimal_png(), &card).unwrap();
        let card_path = store.characters_dir().join(&created.file_name);
        assert!(
            !character_summary_is_cached(&card_path),
            "cache starts empty for a new card"
        );

        let listed = store.list_characters().unwrap();
        assert_eq!(listed.len(), 1);
        assert!(listed[0].avatar_data_url.starts_with("data:image/"));
        let full_avatar = store.character_avatar_data_url(&created.file_name).unwrap();
        assert!(full_avatar.starts_with("data:image/png;base64,"));
        assert!(
            listed[0].avatar_data_url.len() < full_avatar.len() + 64,
            "summary carries a thumbnail, not the full PNG"
        );
        assert!(
            character_summary_is_cached(&card_path),
            "summary memoized for this card"
        );

        // Second listing is served from the cache and identical.
        let again = store.list_characters().unwrap();
        assert_eq!(again[0].avatar_data_url, listed[0].avatar_data_url);
        assert_eq!(again[0].description, "Scout.");

        // Saving the card invalidates it, so the new description shows up.
        let mut edited = store.get_character(&created.file_name).unwrap();
        edited.data.description = "Lookout.".to_string();
        store.save_character(&created.file_name, &edited).unwrap();
        let after_save = store.list_characters().unwrap();
        assert_eq!(after_save[0].description, "Lookout.");

        // A rewrite from outside the store (different bytes/size) also refreshes it.
        let renamed =
            CharacterCard::new("Wren II", "Changed outside.", "Hi!", CardSpec::V3).unwrap();
        let png_path = store.characters_dir().join(&created.file_name);
        let external_png = write_card_to_png(&minimal_png(), &renamed).unwrap();
        fs::write(&png_path, external_png).unwrap();
        let after_external = store.list_characters().unwrap();
        assert_eq!(after_external[0].name, "Wren II");
        assert_eq!(after_external[0].description, "Changed outside.");

        let _ = fs::remove_dir_all(temp_root);
    }

    #[test]
    fn character_thumbnail_is_small_and_reused_from_disk() {
        use image::ImageEncoder as _;
        let temp_root = std::env::temp_dir().join(format!(
            "rustytavern_char_thumb_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let store = UserStore::open(&temp_root, "default-user").unwrap();
        let (w, h) = (600u32, 1200u32);
        let mut base = image::RgbImage::new(w, h);
        for (x, y, px) in base.enumerate_pixels_mut() {
            let n = (x.wrapping_mul(7919) ^ y.wrapping_mul(104729)) as u8;
            *px = image::Rgb([n, n.wrapping_mul(3), n.wrapping_add(97)]);
        }
        let mut png = Vec::new();
        image::codecs::png::PngEncoder::new(&mut png)
            .write_image(base.as_raw(), w, h, image::ExtendedColorType::Rgb8)
            .unwrap();
        let card = CharacterCard::new("Iris", "Pilot.", "Hi!", CardSpec::V3).unwrap();
        let created = store.create_character_png(&png, &card).unwrap();
        assert!(
            created
                .avatar_data_url
                .starts_with("data:image/jpeg;base64,")
        );
        let thumb_bytes = BASE64
            .decode(
                created
                    .avatar_data_url
                    .trim_start_matches("data:image/jpeg;base64,"),
            )
            .unwrap();
        let decoded = image::load_from_memory(&thumb_bytes).unwrap();
        assert!(decoded.width() <= 384);
        assert!(decoded.height() <= 768);
        assert!(
            thumb_bytes.len() * 4 < png.len(),
            "thumbnail ({} bytes) should be far smaller than the PNG ({} bytes)",
            thumb_bytes.len(),
            png.len()
        );
        let full = store.character_avatar_data_url(&created.file_name).unwrap();
        assert!(full.starts_with("data:image/png;base64,"));
        let listed = store.list_characters().unwrap();
        assert_eq!(listed[0].avatar_data_url, created.avatar_data_url);
        assert!(store.character_thumb_dir().exists());
        let _ = fs::remove_dir_all(temp_root);
    }
}
