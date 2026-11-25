//! SillyTavern-compatible `config.yaml` loader, writer, and multi-user profile helpers.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::{StorageError, atomic_write, sanitize_segment, sanitize_stem};

/// Server & multi-user configuration persisted to `config.yaml`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ServerConfig {
    pub data_root: String,
    pub port: u16,
    pub listen: bool,
    pub enable_user_accounts: bool,
    pub active_user: String,
    pub whitelist_mode: bool,
    pub whitelist: Vec<String>,
    pub browser_launch: bool,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            data_root: "./data".to_string(),
            port: 8000,
            listen: false,
            enable_user_accounts: true,
            active_user: "default-user".to_string(),
            whitelist_mode: true,
            whitelist: vec!["::1".to_string(), "127.0.0.1".to_string()],
            browser_launch: true,
        }
    }
}

impl ServerConfig {
    /// Loads `config.yaml` if it exists, or creates a default file on disk.
    pub fn load_or_create(path: &Path) -> Result<Self, StorageError> {
        if !path.exists() {
            let cfg = Self::default();
            cfg.save(path)?;
            return Ok(cfg);
        }
        let raw = fs::read_to_string(path)?;
        Ok(Self::from_yaml_str(&raw))
    }

    /// Parses SillyTavern-style `config.yaml` key/value lines safely with defaults.
    pub fn from_yaml_str(raw: &str) -> Self {
        let mut cfg = Self::default();
        let mut section: Option<&str> = None;
        let mut parsed_whitelist: Vec<String> = Vec::new();
        let mut saw_whitelist = false;

        for raw_line in raw.lines() {
            let line = raw_line.split('#').next().unwrap_or("").trim_end();
            if line.trim().is_empty() {
                continue;
            }
            let indent = line.len() - line.trim_start().len();
            let trimmed = line.trim();

            if indent > 0 && section == Some("whitelist")
                && let Some(item) = trimmed.strip_prefix("- ")
            {
                let cleaned = unquote(item.trim());
                if !cleaned.is_empty() {
                    parsed_whitelist.push(cleaned);
                }
                continue;
            }
            if indent > 0 && section == Some("browserLaunch")
                && let Some((k, v)) = trimmed.split_once(':')
                && k.trim() == "enabled"
            {
                cfg.browser_launch = parse_bool(v, cfg.browser_launch);
                continue;
            }
            if indent > 0 {
                continue;
            }

            let Some((key, val_raw)) = trimmed.split_once(':') else {
                continue;
            };
            let key = key.trim();
            let val = val_raw.trim();
            section = None;

            match key {
                "dataRoot" | "data_root" => {
                    let s = unquote(val);
                    if !s.is_empty() {
                        cfg.data_root = s;
                    }
                }
                "port" => {
                    if let Ok(p) = val.parse::<u16>()
                        && p > 0
                    {
                        cfg.port = p;
                    }
                }
                "listen" => cfg.listen = parse_bool(val, cfg.listen),
                "enableUserAccounts" | "enable_user_accounts" => {
                    cfg.enable_user_accounts = parse_bool(val, cfg.enable_user_accounts);
                }
                "activeUser" | "active_user" | "defaultUser" => {
                    let s = unquote(val);
                    if let Ok(safe) = sanitize_user_handle(&s) {
                        cfg.active_user = safe;
                    }
                }
                "whitelistMode" | "whitelist_mode" => {
                    cfg.whitelist_mode = parse_bool(val, cfg.whitelist_mode);
                }
                "whitelist" => {
                    saw_whitelist = true;
                    section = Some("whitelist");
                }
                "browserLaunch" => {
                    section = Some("browserLaunch");
                }
                _ => {}
            }
        }

        if saw_whitelist && !parsed_whitelist.is_empty() {
            cfg.whitelist = parsed_whitelist;
        }
        cfg
    }

    /// Serializes `ServerConfig` into SillyTavern-compatible `config.yaml` text.
    pub fn to_yaml_string(&self) -> String {
        let wl = if self.whitelist.is_empty() {
            "  - 127.0.0.1".to_string()
        } else {
            self.whitelist
                .iter()
                .map(|w| format!("  - {w}"))
                .collect::<Vec<_>>()
                .join("\n")
        };
        [
            format!("dataRoot: {}", self.data_root),
            format!("port: {}", self.port),
            format!("listen: {}", self.listen),
            "browserLaunch:".to_string(),
            format!("  enabled: {}", self.browser_launch),
            format!("whitelistMode: {}", self.whitelist_mode),
            "whitelist:".to_string(),
            wl,
            format!("enableUserAccounts: {}", self.enable_user_accounts),
            format!("activeUser: {}", self.active_user),
            String::new(),
        ]
        .join("\n")
    }

    /// Atomically writes `config.yaml` to `path`.
    pub fn save(&self, path: &Path) -> Result<(), StorageError> {
        atomic_write(path, self.to_yaml_string().as_bytes())
    }
}

/// Validates and normalizes a multi-user handle (`data/<handle>/`).
pub fn sanitize_user_handle(raw: &str) -> Result<String, StorageError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(StorageError::InvalidPath("empty user handle".into()));
    }
    let slug = sanitize_stem(trimmed);
    sanitize_segment(&slug)
}

/// Lists all user profile handles present under `data_root`.
pub fn list_user_handles(data_root: &Path) -> Result<Vec<String>, StorageError> {
    fs::create_dir_all(data_root)?;
    let mut handles = Vec::new();
    for entry in fs::read_dir(data_root)? {
        let entry = entry?;
        if entry.path().is_dir()
            && let Some(name) = entry.file_name().to_str()
            && !name.starts_with('.')
        {
            handles.push(name.to_string());
        }
    }
    if handles.is_empty() {
        handles.push("default-user".to_string());
    }
    handles.sort_by_key(|a| a.to_lowercase());
    Ok(handles)
}

fn unquote(raw: &str) -> String {
    raw.trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .trim()
        .to_string()
}

fn parse_bool(raw: &str, fallback: bool) -> bool {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "yes" | "1" => true,
        "false" | "no" | "0" => false,
        _ => fallback,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_sillytavern_style_config_yaml() {
        let yaml = r#"
dataRoot: ./data
port: 8123
listen: true
browserLaunch:
  enabled: false
whitelistMode: true
whitelist:
  - ::1
  - 127.0.0.1
enableUserAccounts: true
activeUser: alice
"#;
        let parsed = ServerConfig::from_yaml_str(yaml);
        assert_eq!(parsed.port, 8123);
        assert!(parsed.listen);
        assert!(!parsed.browser_launch);
        assert_eq!(parsed.active_user, "alice");
        assert_eq!(parsed.whitelist, vec!["::1", "127.0.0.1"]);

        let written = parsed.to_yaml_string();
        let reparsed = ServerConfig::from_yaml_str(&written);
        assert_eq!(reparsed, parsed);
    }
}
