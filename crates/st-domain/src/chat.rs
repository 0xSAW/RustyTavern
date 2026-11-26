//! SillyTavern-compatible `.jsonl` chat transcript parser and serializer.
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

/// Metadata header on line 0 of a SillyTavern `.jsonl` chat file.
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

/// A single message entry in a SillyTavern `.jsonl` chat history.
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
            swipe_id: if !is_user && !is_system { Some(0) } else { None },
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

    /// Parses a SillyTavern `.jsonl` string into a `ChatTranscript`.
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

    /// Serializes the transcript back into SillyTavern-compatible `.jsonl`.
    pub fn to_jsonl(&self) -> Result<String, DomainError> {
        let mut out = String::new();
        out.push_str(&serde_json::to_string(&self.header)?);
        for msg in &self.messages {
            out.push('\n');
            out.push_str(&serde_json::to_string(msg)?);
        }
        Ok(out)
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
                character_name: "Seraphina".to_string(),
                create_date: "2026-11-24T22:00:00Z".to_string(),
                chat_metadata: BTreeMap::new(),
            },
            messages: vec![
                ChatMessage::new(MessageRole::Assistant, "Seraphina", "Welcome back."),
                ChatMessage::new(MessageRole::User, "User", "Good to be here."),
            ],
        };

        let jsonl = transcript.to_jsonl().unwrap();
        let parsed = ChatTranscript::from_jsonl(&jsonl).unwrap();

        assert_eq!(parsed.header.character_name, "Seraphina");
        assert_eq!(parsed.messages.len(), 2);
        assert_eq!(parsed.messages[0].role(), MessageRole::Assistant);
        assert_eq!(parsed.messages[1].role(), MessageRole::User);
    }
}
