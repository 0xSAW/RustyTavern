//! Standard `.jsonl` chat transcript parser and serializer.
//!
//! Line 0 stores `ChatHeader` (`chat_metadata`, `user_name`, `character_name`).
//! Lines 1..N store `ChatMessage` records.

use std::collections::BTreeMap;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::DomainError;

/// Role of a participant in a chat transcript.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MessageRole {
    System,
    User,
    Assistant,
}

/// A priority Quick-Memory note attached to a specific chat transcript.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuickMemoryItem {
    #[serde(default)]
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub lock_from_compact: bool,
}

impl QuickMemoryItem {
    /// Optional narrative visibility marker, preserved verbatim in existing JSONL.
    pub fn private_to(&self) -> Option<&str> {
        self.text
            .trim()
            .strip_prefix("[private:")?
            .split_once(']')
            .map(|(name, _)| name.trim())
    }
}

/// Metadata header on line 0 of a `.jsonl` chat file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct ChatHeader {
    #[serde(default)]
    pub user_name: String,
    #[serde(default)]
    pub character_name: String,
    #[serde(default)]
    pub create_date: String,
    #[serde(default)]
    pub chat_metadata: BTreeMap<String, Value>,
}

/// A single message entry in a `.jsonl` chat history.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChatMessage {
    pub name: String,
    #[serde(default)]
    pub is_user: bool,
    #[serde(default)]
    pub is_system: bool,
    #[serde(default)]
    pub send_date: String,
    #[serde(default)]
    pub mes: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub swipes: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swipe_id: Option<usize>,
    #[serde(default)]
    pub extra: BTreeMap<String, Value>,
}

impl ChatMessage {
    /// Creates a new chat message stamped with the current UTC ISO-8601 timestamp.
    pub fn new(role: MessageRole, name: impl Into<String>, content: impl Into<String>) -> Self {
        let mes = content.into();
        let is_user = matches!(role, MessageRole::User);
        let is_system = matches!(role, MessageRole::System);
        Self {
            name: name.into(),
            is_user,
            is_system,
            send_date: Utc::now().to_rfc3339(),
            swipes: if !is_user && !is_system {
                vec![mes.clone()]
            } else {
                Vec::new()
            },
            swipe_id: if !is_user && !is_system {
                Some(0)
            } else {
                None
            },
            mes,
            extra: BTreeMap::new(),
        }
    }

    /// Returns the semantic role derived from `is_user` / `is_system`.
    pub fn role(&self) -> MessageRole {
        if self.is_system {
            MessageRole::System
        } else if self.is_user {
            MessageRole::User
        } else {
            MessageRole::Assistant
        }
    }

    /// Returns true if this message is excluded from AI prompt context (e.g. summarized/hidden).
    pub fn is_hidden(&self) -> bool {
        self.extra
            .get("is_hidden")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
    }

    /// Marks or unmarks this message as excluded from AI prompt context.
    pub fn set_hidden(&mut self, hidden: bool) {
        if hidden {
            self.extra
                .insert("is_hidden".to_string(), Value::Bool(true));
        } else {
            self.extra.remove("is_hidden");
        }
    }
}

/// Full in-memory representation of a `.jsonl` chat transcript.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct ChatTranscript {
    pub header: ChatHeader,
    pub messages: Vec<ChatMessage>,
}

impl ChatTranscript {
    /// Returns custom display title stored in `chat_metadata["chat_title"]`.
    pub fn chat_title(&self) -> &str {
        self.header
            .chat_metadata
            .get("chat_title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
    }

    /// Updates or clears `chat_metadata["chat_title"]`.
    pub fn set_chat_title(&mut self, title: &str) {
        let trimmed = title.trim();
        if trimmed.is_empty() {
            self.header.chat_metadata.remove("chat_title");
        } else {
            self.header
                .chat_metadata
                .insert("chat_title".to_string(), Value::String(trimmed.to_string()));
        }
    }

    /// Returns true if the character card's embedded lorebook is disabled for this chat.
    pub fn is_char_lorebook_disabled(&self) -> bool {
        self.header
            .chat_metadata
            .get("disable_char_lorebook")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
    }

    /// Enables or disables the character card's embedded lorebook strictly for this chat.
    pub fn set_char_lorebook_disabled(&mut self, disabled: bool) {
        if disabled {
            self.header
                .chat_metadata
                .insert("disable_char_lorebook".to_string(), Value::Bool(true));
        } else {
            self.header.chat_metadata.remove("disable_char_lorebook");
        }
    }

    /// Returns standalone lorebook filenames scoped strictly to this chat (`chat_metadata["chat_lorebooks"]`).
    pub fn chat_lorebooks(&self) -> Vec<String> {
        self.header
            .chat_metadata
            .get("chat_lorebooks")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(str::trim))
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Updates or clears per-chat standalone lorebook filenames (`chat_metadata["chat_lorebooks"]`).
    pub fn set_chat_lorebooks(&mut self, books: Vec<String>) {
        let cleaned: Vec<Value> = books
            .into_iter()
            .map(|b| b.trim().to_string())
            .filter(|b| !b.is_empty())
            .map(Value::String)
            .collect();
        if cleaned.is_empty() {
            self.header.chat_metadata.remove("chat_lorebooks");
        } else {
            self.header
                .chat_metadata
                .insert("chat_lorebooks".to_string(), Value::Array(cleaned));
        }
    }

    /// Returns the stored chat summary memory (if any) from `chat_metadata["summary"]`.
    pub fn summary(&self) -> &str {
        self.header
            .chat_metadata
            .get("summary")
            .and_then(|v| v.as_str())
            .unwrap_or("")
    }

    /// Updates or clears `chat_metadata["summary"]`.
    pub fn set_summary(&mut self, summary: &str) {
        self.header
            .chat_metadata
            .insert("rt_summary_end".into(), self.messages.len().into());
        let trimmed = summary.trim();
        if trimmed.is_empty() {
            self.header.chat_metadata.remove("summary");
        } else {
            self.header
                .chat_metadata
                .insert("summary".to_string(), Value::String(trimmed.to_string()));
        }
    }

    /// Returns pinned specific memories stored in `chat_metadata["pinned_memories"]`.
    pub fn pinned_memories(&self) -> Vec<String> {
        self.header
            .chat_metadata
            .get("pinned_memories")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(str::trim))
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Updates or clears `chat_metadata["pinned_memories"]`.
    pub fn set_pinned_memories(&mut self, memories: Vec<String>) {
        let cleaned: Vec<Value> = memories
            .into_iter()
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty())
            .map(Value::String)
            .collect();
        if cleaned.is_empty() {
            self.header.chat_metadata.remove("pinned_memories");
        } else {
            self.header
                .chat_metadata
                .insert("pinned_memories".to_string(), Value::Array(cleaned));
        }
    }

    /// Returns Quick-Memory items from `chat_metadata["quick_memories"]`,
    /// falling back seamlessly to legacy `pinned_memories` if present.
    pub fn quick_memories(&self) -> Vec<QuickMemoryItem> {
        if let Some(arr) = self
            .header
            .chat_metadata
            .get("quick_memories")
            .and_then(|v| v.as_array())
        {
            return arr
                .iter()
                .enumerate()
                .filter_map(|(i, val)| {
                    if let Some(text) = val.as_str() {
                        let t = text.trim();
                        if t.is_empty() {
                            return None;
                        }
                        return Some(QuickMemoryItem {
                            id: format!("qm_{i}"),
                            text: t.to_string(),
                            lock_from_compact: false,
                        });
                    }
                    let obj = val.as_object()?;
                    let text = obj
                        .get("text")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if text.is_empty() {
                        return None;
                    }
                    let id = obj
                        .get("id")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(ToOwned::to_owned)
                        .unwrap_or_else(|| format!("qm_{i}"));
                    let lock_from_compact = obj
                        .get("lock_from_compact")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    Some(QuickMemoryItem {
                        id,
                        text: text.to_string(),
                        lock_from_compact,
                    })
                })
                .collect();
        }
        self.pinned_memories()
            .into_iter()
            .enumerate()
            .map(|(i, text)| QuickMemoryItem {
                id: format!("qm_legacy_{i}"),
                text,
                lock_from_compact: false,
            })
            .collect()
    }

    /// Updates or clears `chat_metadata["quick_memories"]` (migrating legacy `pinned_memories`).
    pub fn set_quick_memories(&mut self, items: Vec<QuickMemoryItem>) {
        let old = self.quick_memories();
        let mut points = serde_json::Map::new();
        let mut cleaned_items = Vec::new();
        for (i, item) in items.into_iter().enumerate() {
            let text = item.text.trim().to_string();
            if text.is_empty() {
                continue;
            }
            let id = if item.id.trim().is_empty() {
                format!("qm_{}_{}", Utc::now().timestamp_millis(), i)
            } else {
                item.id.trim().to_string()
            };
            let prior = self
                .header
                .chat_metadata
                .get("rt_memory_points")
                .and_then(|v| v.get(&id))
                .filter(|_| old.iter().any(|x| x.id == id && x.text == text));
            points.insert(
                id.clone(),
                prior.cloned().unwrap_or_else(|| self.messages.len().into()),
            );
            cleaned_items.push(QuickMemoryItem {
                id,
                text,
                lock_from_compact: item.lock_from_compact,
            });
        }
        self.header.chat_metadata.remove("pinned_memories");
        self.header
            .chat_metadata
            .insert("rt_memory_points".into(), Value::Object(points));
        if cleaned_items.is_empty() {
            self.header.chat_metadata.remove("quick_memories");
        } else if let Ok(val) = serde_json::to_value(&cleaned_items) {
            self.header
                .chat_metadata
                .insert("quick_memories".to_string(), val);
        }
    }

    /// Parses a `.jsonl` string into a `ChatTranscript`.
    pub fn from_jsonl(input: &str) -> Result<Self, DomainError> {
        let mut lines = input
            .lines()
            .enumerate()
            .filter(|(_, line)| !line.trim().is_empty());

        let Some((_, first_line)) = lines.next() else {
            return Ok(Self::default());
        };

        let header: ChatHeader =
            serde_json::from_str(first_line).map_err(|e| DomainError::InvalidChatLine {
                line: 1,
                message: e.to_string(),
            })?;

        let mut messages = Vec::new();
        for (idx, line) in lines {
            let msg: ChatMessage =
                serde_json::from_str(line).map_err(|e| DomainError::InvalidChatLine {
                    line: idx + 1,
                    message: e.to_string(),
                })?;
            messages.push(msg);
        }

        Ok(Self { header, messages })
    }

    /// Serializes the transcript back into `.jsonl`.
    pub fn to_jsonl(&self) -> Result<String, DomainError> {
        let mut out = String::new();
        let mut header = self.header.clone();
        header.chat_metadata.remove("rt_live_canon");
        out.push_str(&serde_json::to_string(&header)?);
        for msg in &self.messages {
            out.push('\n');
            out.push_str(&serde_json::to_string(msg)?);
        }
        Ok(out)
    }
}

impl ChatTranscript {
    pub fn reset_memory_points(&mut self) {
        let items = self.quick_memories();
        self.header.chat_metadata.remove("rt_memory_points");
        if !items.is_empty() {
            self.set_quick_memories(items);
        }
    }
    pub fn truncate_branch(&mut self, keep: usize) {
        if keep >= self.messages.len() {
            return;
        }
        self.messages.truncate(keep);
        let meta = &self.header.chat_metadata;
        let items = self
            .quick_memories()
            .into_iter()
            .filter(|m| {
                meta.get("rt_memory_points")
                    .and_then(|p| p.get(&m.id))
                    .and_then(Value::as_u64)
                    .is_some_and(|n| n <= keep as u64)
            })
            .collect();
        if meta
            .get("rt_summary_end")
            .and_then(Value::as_u64)
            .is_none_or(|n| n > keep as u64)
        {
            self.set_summary("");
            for message in &mut self.messages {
                if message.extra.remove("rt_summary_hidden") == Some(Value::Bool(true)) {
                    message.set_hidden(false)
                }
            }
        }
        self.set_quick_memories(items);
        self.header.chat_metadata.remove("rt_story_flags");
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_jsonl_transcript() {
        let transcript = ChatTranscript {
            header: ChatHeader {
                user_name: "User".to_string(),
                character_name: "Aria".to_string(),
                create_date: "2026-11-24T22:00:00Z".to_string(),
                chat_metadata: BTreeMap::new(),
            },
            messages: vec![
                ChatMessage::new(MessageRole::Assistant, "Aria", "Welcome back."),
                ChatMessage::new(MessageRole::User, "User", "Good to be here."),
            ],
        };

        let jsonl = transcript.to_jsonl().unwrap();
        let parsed = ChatTranscript::from_jsonl(&jsonl).unwrap();

        assert_eq!(parsed.header.character_name, "Aria");
        assert_eq!(parsed.messages.len(), 2);
        assert_eq!(parsed.messages[0].role(), MessageRole::Assistant);
        assert_eq!(parsed.messages[1].role(), MessageRole::User);
    }

    #[test]
    fn quick_memories_roundtrip_and_legacy_fallback() {
        let mut transcript = ChatTranscript::default();
        transcript.set_pinned_memories(vec!["Legacy memory".to_string()]);
        let migrated = transcript.quick_memories();
        assert_eq!(migrated.len(), 1);
        assert_eq!(migrated[0].text, "Legacy memory");
        assert!(!migrated[0].lock_from_compact);

        transcript.set_quick_memories(vec![
            QuickMemoryItem {
                id: "q1".into(),
                text: "Kept verbatim".into(),
                lock_from_compact: true,
            },
            QuickMemoryItem {
                id: "q2".into(),
                text: "Compactable event".into(),
                lock_from_compact: false,
            },
        ]);
        let jsonl = transcript.to_jsonl().unwrap();
        let reloaded = ChatTranscript::from_jsonl(&jsonl).unwrap();
        let qms = reloaded.quick_memories();
        assert_eq!(qms.len(), 2);
        assert!(qms[0].lock_from_compact);
        assert!(!qms[1].lock_from_compact);
    }
}
