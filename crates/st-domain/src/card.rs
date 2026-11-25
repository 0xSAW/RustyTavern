//! SillyTavern-compatible V1, V2, and V3 Character Card models.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::DomainError;

/// Supported character card specification versions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CardSpec {
    V1,
    V2,
    V3,
}

/// Optional embedded lorebook inside a V2/V3 character card.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct CharacterBook {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scan_depth: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_budget: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recursive_scanning: Option<bool>,
    #[serde(default)]
    pub extensions: BTreeMap<String, Value>,
    #[serde(default)]
    pub entries: Vec<CharacterBookEntry>,
}

/// A single World Info / CharacterBook entry.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CharacterBookEntry {
    #[serde(default)]
    pub keys: Vec<String>,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub extensions: BTreeMap<String, Value>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub insertion_order: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub case_sensitive: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selective: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secondary_keys: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub constant: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<String>,
}

impl Default for CharacterBookEntry {
    fn default() -> Self {
        Self {
            keys: Vec::new(),
            content: String::new(),
            extensions: BTreeMap::new(),
            enabled: true,
            insertion_order: 0,
            case_sensitive: None,
            name: None,
            priority: None,
            id: None,
            comment: None,
            selective: None,
            secondary_keys: None,
            constant: None,
            position: None,
        }
    }
}

fn default_true() -> bool {
    true
}

/// Core V2/V3 character card payload fields (`TavernCardV2.data`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct CharacterCardData {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub personality: String,
    #[serde(default)]
    pub scenario: String,
    #[serde(default)]
    pub first_mes: String,
    #[serde(default)]
    pub mes_example: String,
    #[serde(default)]
    pub creator_notes: String,
    #[serde(default)]
    pub system_prompt: String,
    #[serde(default)]
    pub post_history_instructions: String,
    #[serde(default)]
    pub alternate_greetings: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_book: Option<CharacterBook>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub creator: String,
    #[serde(default)]
    pub character_version: String,
    #[serde(default)]
    pub extensions: BTreeMap<String, Value>,
}

/// Wire/PNG JSON representation supporting V1 (flat), V2 (`chara_card_v2`), and V3 (`chara_card_v3`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum TavernCardEnvelope {
    V2OrV3 {
        spec: String,
        spec_version: String,
        data: CharacterCardData,
    },
    V1(CharacterCardData),
}

/// Normalized internal character card representation used across RustyTavern.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CharacterCard {
    pub spec: CardSpec,
    pub data: CharacterCardData,
}

impl CharacterCard {
    /// Creates a new validated character card.
    pub fn new(
        name: impl Into<String>,
        description: impl Into<String>,
        first_message: impl Into<String>,
        spec: CardSpec,
    ) -> Result<Self, DomainError> {
        let name = name.into();
        if name.trim().is_empty() {
            return Err(DomainError::EmptyCharacterName);
        }

        Ok(Self {
            spec,
            data: CharacterCardData {
                name,
                description: description.into(),
                first_mes: first_message.into(),
                ..Default::default()
            },
        })
    }

    /// Parses raw JSON from a PNG `chara` or `ccv3` chunk (V1, V2, or V3).
    pub fn from_card_json(json_str: &str) -> Result<Self, DomainError> {
        let envelope: TavernCardEnvelope = serde_json::from_str(json_str)?;
        let card = match envelope {
            TavernCardEnvelope::V2OrV3 { spec, data, .. } => {
                let parsed_spec = if spec == "chara_card_v3" {
                    CardSpec::V3
                } else {
                    CardSpec::V2
                };
                Self {
                    spec: parsed_spec,
                    data,
                }
            }
            TavernCardEnvelope::V1(data) => Self {
                spec: CardSpec::V1,
                data,
            },
        };

        if card.data.name.trim().is_empty() {
            return Err(DomainError::EmptyCharacterName);
        }

        Ok(card)
    }

    /// Serializes this card as a SillyTavern-compatible V2 JSON envelope.
    pub fn to_v2_json(&self) -> Result<String, DomainError> {
        let envelope = TavernCardEnvelope::V2OrV3 {
            spec: "chara_card_v2".to_string(),
            spec_version: "2.0".to_string(),
            data: self.data.clone(),
        };
        Ok(serde_json::to_string(&envelope)?)
    }

    /// Serializes this card as a SillyTavern-compatible V3 JSON envelope.
    pub fn to_v3_json(&self) -> Result<String, DomainError> {
        let envelope = TavernCardEnvelope::V2OrV3 {
            spec: "chara_card_v3".to_string(),
            spec_version: "3.0".to_string(),
            data: self.data.clone(),
        };
        Ok(serde_json::to_string(&envelope)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_valid_character_card() {
        let card = CharacterCard::new("Seraphina", "An archivist.", "Welcome.", CardSpec::V2)
            .expect("valid character card");
        assert_eq!(card.data.name, "Seraphina");
        assert_eq!(card.spec, CardSpec::V2);
    }

    #[test]
    fn rejects_empty_character_name() {
        let err = CharacterCard::new("   ", "Desc", "Hi", CardSpec::V3).unwrap_err();
        assert!(matches!(err, DomainError::EmptyCharacterName));
    }

    #[test]
    fn parses_v1_v2_and_v3_json() {
        let v1 = r#"{"name":"Alice","description":"Curious","first_mes":"Hello!"}"#;
        let parsed_v1 = CharacterCard::from_card_json(v1).unwrap();
        assert_eq!(parsed_v1.spec, CardSpec::V1);
        assert_eq!(parsed_v1.data.first_mes, "Hello!");

        let v3_json = parsed_v1.to_v3_json().unwrap();
        let parsed_v3 = CharacterCard::from_card_json(&v3_json).unwrap();
        assert_eq!(parsed_v3.spec, CardSpec::V3);
        assert_eq!(parsed_v3.data.name, "Alice");
    }
}
