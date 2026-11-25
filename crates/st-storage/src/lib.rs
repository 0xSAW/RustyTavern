//! SillyTavern-compatible filesystem storage for RustyTavern.
//!
//! Manages `data/<user>/characters`, `data/<user>/chats`, `data/<user>/worlds`,
//! `settings.json`, and `secrets.json` with atomic writes and path-traversal guards.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde::{Deserialize, Serialize};
use st_domain::{
    CardSpec, CharacterBook, CharacterCard, ChatHeader, ChatMessage, ChatTranscript, DomainError,
    MessageRole, WorldInfoBook,
    png::{read_card_from_png, write_card_to_png},
};
use thiserror::Error;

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
    pub file_name: String,
    pub name: String,
    pub description: String,
    pub first_mes: String,
    pub tags: Vec<String>,
    pub spec: CardSpec,
    pub avatar_data_url: String,
}

/// Summary metadata for a chat file on disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSummary {
    pub file_name: String,
    pub message_count: usize,
    pub preview: String,
}

/// Runtime settings stored in `data/<handle>/settings.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub user_name: String,
    #[serde(default)]
    pub persona_description: String,
    pub api_provider: String,
    pub api_endpoint: String,
    pub model: String,
    pub system_prompt: String,
    pub temperature: f32,
    #[serde(default = "default_max_context")]
    pub max_context_tokens: usize,
    pub max_tokens: u32,
}

fn default_max_context() -> usize {
    4096
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            user_name: "User".to_string(),
            persona_description: String::new(),
            api_provider: "openai-compatible".to_string(),
            api_endpoint: "http://127.0.0.1:11434/v1".to_string(),
            model: "llama3.2".to_string(),
            system_prompt: "Write the next reply in this roleplay chat.".to_string(),
            temperature: 0.8,
            max_context_tokens: 4096,
            max_tokens: 512,
        }
    }
}

/// Secret API credentials stored separately in `data/<handle>/secrets.json`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SecretsMap {
    #[serde(default)]
    pub api_keys: BTreeMap<String, String>,
}

/// Manages a SillyTavern-compatible `data/<handle>/` directory tree.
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

    pub fn characters_dir(&self) -> PathBuf {
        self.user_root.join("characters")
    }

    pub fn chats_dir(&self) -> PathBuf {
        self.user_root.join("chats")
    }

    pub fn worlds_dir(&self) -> PathBuf {
        self.user_root.join("worlds")
    }

    pub fn settings_path(&self) -> PathBuf {
        self.user_root.join("settings.json")
    }

    pub fn secrets_path(&self) -> PathBuf {
        self.user_root.join("secrets.json")
    }

    fn ensure_directories(&self) -> Result<(), StorageError> {
        fs::create_dir_all(self.characters_dir())?;
        fs::create_dir_all(self.chats_dir())?;
        fs::create_dir_all(self.worlds_dir())?;
        Ok(())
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

    /// Loads an API key for `provider` from `secrets.json`.
    pub fn get_api_key(&self, provider: &str) -> Result<String, StorageError> {
        let path = self.secrets_path();
        if !path.exists() {
            return Ok(String::new());
        }
        let raw = fs::read_to_string(path)?;
        let secrets: SecretsMap = serde_json::from_str(&raw)?;
        Ok(secrets.api_keys.get(provider).cloned().unwrap_or_default())
    }

    /// Saves an API key for `provider` into `secrets.json`.
    pub fn set_api_key(&self, provider: &str, key: &str) -> Result<(), StorageError> {
        let path = self.secrets_path();
        let mut secrets = if path.exists() {
            let raw = fs::read_to_string(&path)?;
            serde_json::from_str::<SecretsMap>(&raw)?
        } else {
            SecretsMap::default()
        };

        if key.trim().is_empty() {
            secrets.api_keys.remove(provider);
        } else {
            secrets
                .api_keys
                .insert(provider.to_string(), key.trim().to_string());
        }

        let json = serde_json::to_string_pretty(&secrets)?;
        atomic_write(&path, json.as_bytes())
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
            let bytes = fs::read(&path)?;
            if let Ok(card) = read_card_from_png(&bytes) {
                let file_name = entry.file_name().to_string_lossy().into_owned();
                let avatar_data_url = format!("data:image/png;base64,{}", BASE64.encode(&bytes));
                results.push(CharacterSummary {
                    file_name,
                    name: card.data.name,
                    description: card.data.description,
                    first_mes: card.data.first_mes,
                    tags: card.data.tags,
                    spec: card.spec,
                    avatar_data_url,
                });
            }
        }
        results.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(results)
    }

    /// Reads a full `CharacterCard` by its PNG filename.
    pub fn get_character(&self, file_name: &str) -> Result<CharacterCard, StorageError> {
        let safe_name = sanitize_segment(file_name)?;
        let bytes = fs::read(self.characters_dir().join(safe_name))?;
        Ok(read_card_from_png(&bytes)?)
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
        atomic_write(&path, &updated_png)?;

        Ok(CharacterSummary {
            file_name: safe_name,
            name: card.data.name.clone(),
            description: card.data.description.clone(),
            first_mes: card.data.first_mes.clone(),
            tags: card.data.tags.clone(),
            spec: card.spec,
            avatar_data_url: format!("data:image/png;base64,{}", BASE64.encode(&updated_png)),
        })
    }

    /// Imports raw PNG bytes containing a `chara`/`ccv3` card into `characters/`.
    pub fn import_character_png(
        &self,
        file_name: &str,
        png_bytes: &[u8],
    ) -> Result<CharacterSummary, StorageError> {
        let card = read_card_from_png(png_bytes)?;
        let safe_name = sanitize_png_name(file_name, &card.data.name)?;
        let target = self.characters_dir().join(&safe_name);
        atomic_write(&target, png_bytes)?;

        Ok(CharacterSummary {
            file_name: safe_name,
            name: card.data.name,
            description: card.data.description,
            first_mes: card.data.first_mes,
            tags: card.data.tags,
            spec: card.spec,
            avatar_data_url: format!("data:image/png;base64,{}", BASE64.encode(png_bytes)),
        })
    }

    /// Creates a new PNG character card from metadata + a base PNG image.
    pub fn create_character_png(
        &self,
        base_png: &[u8],
        card: &CharacterCard,
    ) -> Result<CharacterSummary, StorageError> {
        let encoded = write_card_to_png(base_png, card)?;
        let safe_name = sanitize_png_name(&card.data.name, &card.data.name)?;
        self.import_character_png(&safe_name, &encoded)
    }

    /// Lists global lorebook JSON files in `worlds/` and parses them into `CharacterBook`s.
    pub fn load_all_worlds(&self) -> Result<Vec<CharacterBook>, StorageError> {
        let mut books = Vec::new();
        for entry in fs::read_dir(self.worlds_dir())? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let raw = fs::read_to_string(&path)?;
            if let Ok(world) = serde_json::from_str::<WorldInfoBook>(&raw) {
                let entries = world.entries.values().map(Into::into).collect();
                books.push(CharacterBook {
                    name: world.name,
                    entries,
                    extensions: world.extensions,
                    ..Default::default()
                });
            }
        }
        Ok(books)
    }

    /// Lists `.jsonl` chats for a character (`chats/<character_stem>/`).
    pub fn list_chats(&self, character_file: &str) -> Result<Vec<ChatSummary>, StorageError> {
        let char_dir = self.character_chat_dir(character_file)?;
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
            let raw = fs::read_to_string(&path)?;
            if let Ok(transcript) = ChatTranscript::from_jsonl(&raw) {
                let preview = transcript
                    .messages
                    .last()
                    .map(|m| m.mes.chars().take(120).collect())
                    .unwrap_or_default();
                summaries.push(ChatSummary {
                    file_name: entry.file_name().to_string_lossy().into_owned(),
                    message_count: transcript.messages.len(),
                    preview,
                });
            }
        }
        summaries.sort_by(|a, b| b.file_name.cmp(&a.file_name));
        Ok(summaries)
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

        let stamp = chrono::Utc::now().format("%Y-%m-%d_%H-%M-%S").to_string();
        let file_name = format!("{}_{}.jsonl", sanitize_stem(&card.data.name), stamp);

        let mut messages = Vec::new();
        if !card.data.first_mes.trim().is_empty() {
            let mut first = ChatMessage::new(
                MessageRole::Assistant,
                &card.data.name,
                &card.data.first_mes,
            );
            for alt in &card.data.alternate_greetings {
                if !alt.trim().is_empty() {
                    first.swipes.push(alt.clone());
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
        Ok(ChatTranscript::from_jsonl(&raw)?)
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
        let jsonl = transcript.to_jsonl()?;
        atomic_write(&path, jsonl.as_bytes())
    }

    fn character_chat_dir(&self, character_file: &str) -> Result<PathBuf, StorageError> {
        let safe_file = sanitize_segment(character_file)?;
        let stem = safe_file.strip_suffix(".png").unwrap_or(&safe_file);
        Ok(self.chats_dir().join(stem))
    }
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

fn sanitize_png_name(requested: &str, fallback_name: &str) -> Result<String, StorageError> {
    let stem = requested.trim().strip_suffix(".png").unwrap_or(requested);
    let safe_stem = if stem.is_empty() {
        sanitize_stem(fallback_name)
    } else {
        sanitize_stem(stem)
    };
    sanitize_segment(&format!("{safe_stem}.png"))
}

fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), StorageError> {
    let parent = target
        .parent()
        .ok_or_else(|| StorageError::InvalidPath(target.display().to_string()))?;
    fs::create_dir_all(parent)?;
    let tmp = target.with_extension("tmp");
    fs::write(&tmp, bytes)?;
    if target.exists() {
        fs::remove_file(target)?;
    }
    fs::rename(tmp, target)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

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

        store.set_api_key("openai", "sk-test-123").unwrap();
        assert_eq!(store.get_api_key("openai").unwrap(), "sk-test-123");

        let (chat_file, transcript) = store.create_chat(&summary.file_name, "User").unwrap();
        assert_eq!(transcript.messages.len(), 1);

        let loaded = store.load_chat(&summary.file_name, &chat_file).unwrap();
        assert_eq!(loaded.messages[0].mes, "Hello!");

        let _ = fs::remove_dir_all(temp_root);
    }
}
