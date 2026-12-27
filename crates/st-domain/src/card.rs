//! Standard V1, V2, and V3 Character Card models.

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
    /// Unknown keys carried through verbatim so third-party cards survive a round-trip.
    #[serde(default, flatten)]
    pub extra: BTreeMap<String, Value>,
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
    /// Unknown keys carried through verbatim (e.g. `use_regex`, `match_whole_words`, `group`).
    #[serde(default, flatten)]
    pub extra: BTreeMap<String, Value>,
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
            extra: BTreeMap::new(),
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
    /// Unknown `data.*` keys (V3 `group_only_greetings`, `nickname`, `assets`, …) kept verbatim.
    #[serde(default, flatten)]
    pub extra: BTreeMap<String, Value>,
}

/// Wire/PNG JSON representation supporting V1 (flat), V2 (`chara_card_v2`), and V3 (`chara_card_v3`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum TavernCardEnvelope {
    V2OrV3 {
        spec: String,
        spec_version: String,
        data: CharacterCardData,
        /// Unknown envelope keys (outside `data`) kept verbatim.
        #[serde(default, flatten)]
        extra: BTreeMap<String, Value>,
    },
    V1(CharacterCardData),
}

/// Normalized internal character card representation used across RustyTavern.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CharacterCard {
    pub spec: CardSpec,
    pub data: CharacterCardData,
    /// Unknown envelope keys (outside `data`) kept verbatim across load/save.
    #[serde(default, flatten)]
    pub extra: BTreeMap<String, Value>,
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
            extra: BTreeMap::new(),
        })
    }

    /// Parses raw JSON from a PNG `chara` or `ccv3` chunk (V1, V2, or V3).
    pub fn from_card_json(json_str: &str) -> Result<Self, DomainError> {
        // Fast path: try strict schema
        if let Ok(envelope) = serde_json::from_str::<TavernCardEnvelope>(json_str) {
            let card = match envelope {
                TavernCardEnvelope::V2OrV3 {
                    spec, data, extra, ..
                } => {
                    let parsed_spec = if spec == "chara_card_v3" {
                        CardSpec::V3
                    } else {
                        CardSpec::V2
                    };
                    Self {
                        spec: parsed_spec,
                        data,
                        extra,
                    }
                }
                TavernCardEnvelope::V1(data) => Self {
                    spec: CardSpec::V1,
                    data,
                    extra: BTreeMap::new(),
                },
            };

            if !card.data.name.trim().is_empty() {
                return Ok(card);
            }
        }

        // Permissive fallback: handles Chub.ai, Venus, SillyTavern, Jan cards
        // with explicit null fields, non-string position/id, array extensions, numeric spec_version, etc.
        let val: Value = serde_json::from_str(json_str)?;
        Self::from_value_permissive(&val)
    }

    /// Permissively extracts a `CharacterCard` from a dynamic JSON value.
    pub fn from_value_permissive(val: &Value) -> Result<Self, DomainError> {
        let root_spec = val.get("spec").and_then(|v| v.as_str()).unwrap_or("");
        let is_v3 = root_spec.eq_ignore_ascii_case("chara_card_v3");
        let has_data_obj = val.get("data").is_some_and(|d| d.is_object());

        let spec = if is_v3 {
            CardSpec::V3
        } else if has_data_obj || root_spec.eq_ignore_ascii_case("chara_card_v2") {
            CardSpec::V2
        } else {
            CardSpec::V1
        };

        let data_val = if has_data_obj {
            val.get("data").unwrap()
        } else {
            val
        };

        let name = val_opt_str(data_val.get("name"))
            .or_else(|| val_opt_str(val.get("name")))
            .or_else(|| val_opt_str(data_val.get("char_name")))
            .or_else(|| val_opt_str(val.get("char_name")))
            .unwrap_or_default();

        if name.trim().is_empty() {
            return Err(DomainError::EmptyCharacterName);
        }

        let description = val_opt_str(data_val.get("description"))
            .or_else(|| val_opt_str(data_val.get("char_persona")))
            .unwrap_or_default();

        let personality = val_opt_str(data_val.get("personality")).unwrap_or_default();

        let scenario = val_opt_str(data_val.get("scenario"))
            .or_else(|| val_opt_str(data_val.get("world_scenario")))
            .unwrap_or_default();

        let first_mes = val_opt_str(data_val.get("first_mes"))
            .or_else(|| val_opt_str(data_val.get("char_greeting")))
            .unwrap_or_default();

        let mes_example = val_opt_str(data_val.get("mes_example"))
            .or_else(|| val_opt_str(data_val.get("example_dialogue")))
            .unwrap_or_default();

        let creator_notes = val_opt_str(data_val.get("creator_notes")).unwrap_or_default();
        let system_prompt = val_opt_str(data_val.get("system_prompt")).unwrap_or_default();
        let post_history_instructions =
            val_opt_str(data_val.get("post_history_instructions")).unwrap_or_default();
        let alternate_greetings = val_vec_str(data_val.get("alternate_greetings"));
        let tags = val_vec_str(data_val.get("tags"));
        let creator = val_opt_str(data_val.get("creator")).unwrap_or_default();
        let character_version = val_opt_str(data_val.get("character_version")).unwrap_or_default();
        let extensions = val_extensions(data_val.get("extensions"));

        let book_val = data_val
            .get("character_book")
            .or_else(|| val.get("character_book"));
        let character_book = book_val.and_then(parse_character_book_permissive);

        let data_extra = val_extra(Some(data_val), CARD_DATA_KEYS);
        let root_extra = if has_data_obj {
            val_extra(Some(val), &["spec", "spec_version", "data"])
        } else {
            BTreeMap::new()
        };

        Ok(Self {
            spec,
            extra: root_extra,
            data: CharacterCardData {
                name,
                description,
                personality,
                scenario,
                first_mes,
                mes_example,
                creator_notes,
                system_prompt,
                post_history_instructions,
                alternate_greetings,
                character_book,
                tags,
                creator,
                character_version,
                extensions,
                extra: data_extra,
            },
        })
    }

    /// Serializes this card as a V2 JSON envelope.
    pub fn to_v2_json(&self) -> Result<String, DomainError> {
        let envelope = TavernCardEnvelope::V2OrV3 {
            spec: "chara_card_v2".to_string(),
            spec_version: "2.0".to_string(),
            data: self.data.clone(),
            extra: self.extra.clone(),
        };
        Ok(serde_json::to_string(&envelope)?)
    }

    /// Serializes this card as a V3 JSON envelope.
    pub fn to_v3_json(&self) -> Result<String, DomainError> {
        let envelope = TavernCardEnvelope::V2OrV3 {
            spec: "chara_card_v3".to_string(),
            spec_version: "3.0".to_string(),
            data: self.data.clone(),
            extra: self.extra.clone(),
        };
        Ok(serde_json::to_string(&envelope)?)
    }
}

fn val_str(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn val_opt_str(v: Option<&Value>) -> Option<String> {
    v.and_then(val_str)
}

fn val_vec_str(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|item| match item {
                Value::String(s) => Some(s.clone()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
            .collect(),
        Some(Value::String(s)) if !s.trim().is_empty() => {
            if s.contains(',') {
                s.split(',')
                    .map(|p| p.trim().to_string())
                    .filter(|p| !p.is_empty())
                    .collect()
            } else {
                vec![s.clone()]
            }
        }
        _ => Vec::new(),
    }
}

fn val_extensions(v: Option<&Value>) -> BTreeMap<String, Value> {
    match v {
        Some(Value::Object(map)) => map.clone().into_iter().collect(),
        _ => BTreeMap::new(),
    }
}

/// Collects every key of `obj` that is not in `known`, so the permissive parser keeps
/// third-party fields verbatim instead of dropping them.
fn val_extra(obj: Option<&Value>, known: &[&str]) -> BTreeMap<String, Value> {
    match obj {
        Some(Value::Object(map)) => map
            .iter()
            .filter(|(k, _)| !known.contains(&k.as_str()))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect(),
        _ => BTreeMap::new(),
    }
}

const CARD_DATA_KEYS: &[&str] = &[
    "name",
    "description",
    "personality",
    "scenario",
    "first_mes",
    "mes_example",
    "creator_notes",
    "system_prompt",
    "post_history_instructions",
    "alternate_greetings",
    "character_book",
    "tags",
    "creator",
    "character_version",
    "extensions",
    "char_name",
    "char_persona",
    "world_scenario",
    "char_greeting",
    "example_dialogue",
];

const CARD_BOOK_KEYS: &[&str] = &[
    "name",
    "description",
    "scan_depth",
    "token_budget",
    "recursive_scanning",
    "extensions",
    "entries",
];

const CARD_BOOK_ENTRY_KEYS: &[&str] = &[
    "keys",
    "content",
    "extensions",
    "enabled",
    "insertion_order",
    "case_sensitive",
    "name",
    "priority",
    "id",
    "comment",
    "selective",
    "secondary_keys",
    "constant",
    "position",
];

fn parse_character_book_permissive(v: &Value) -> Option<CharacterBook> {
    let obj = v.as_object()?;
    let name = obj.get("name").and_then(val_str);
    let description = obj.get("description").and_then(val_str);
    let scan_depth = obj.get("scan_depth").and_then(|v| {
        v.as_u64()
            .map(|n| n as u32)
            .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
    });
    let token_budget = obj.get("token_budget").and_then(|v| {
        v.as_u64()
            .map(|n| n as u32)
            .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
    });
    let recursive_scanning = obj
        .get("recursive_scanning")
        .and_then(|v| v.as_bool().or_else(|| v.as_i64().map(|n| n != 0)));
    let extensions = val_extensions(obj.get("extensions"));

    let entries = obj
        .get("entries")
        .and_then(|e| e.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let entry_obj = item.as_object()?;
                    let keys = val_vec_str(entry_obj.get("keys"));
                    let content = val_opt_str(entry_obj.get("content")).unwrap_or_default();
                    let extensions = val_extensions(entry_obj.get("extensions"));
                    let enabled = entry_obj
                        .get("enabled")
                        .and_then(|v| v.as_bool().or_else(|| v.as_i64().map(|n| n != 0)))
                        .unwrap_or(true);
                    let insertion_order = entry_obj
                        .get("insertion_order")
                        .and_then(|v| {
                            v.as_i64()
                                .map(|n| n as i32)
                                .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
                        })
                        .unwrap_or(0);
                    let case_sensitive = entry_obj.get("case_sensitive").and_then(|v| v.as_bool());
                    let name = entry_obj.get("name").and_then(val_str);
                    let priority = entry_obj.get("priority").and_then(|v| {
                        v.as_i64()
                            .map(|n| n as i32)
                            .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
                    });
                    let id = entry_obj.get("id").and_then(|v| {
                        v.as_i64()
                            .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
                    });
                    let comment = entry_obj.get("comment").and_then(val_str);
                    let selective = entry_obj.get("selective").and_then(|v| v.as_bool());
                    let secondary_keys = entry_obj
                        .get("secondary_keys")
                        .map(|sk| val_vec_str(Some(sk)));
                    let constant = entry_obj.get("constant").and_then(|v| v.as_bool());
                    let position = entry_obj.get("position").and_then(|pos| {
                        if let Some(s) = pos.as_str() {
                            Some(s.to_string())
                        } else if let Some(n) = pos.as_i64() {
                            match n {
                                0 => Some("before_char".to_string()),
                                1 => Some("after_char".to_string()),
                                _ => Some(n.to_string()),
                            }
                        } else {
                            None
                        }
                    });

                    Some(CharacterBookEntry {
                        keys,
                        content,
                        extensions,
                        enabled,
                        insertion_order,
                        case_sensitive,
                        name,
                        priority,
                        id,
                        comment,
                        selective,
                        secondary_keys,
                        constant,
                        position,
                        extra: val_extra(Some(item), CARD_BOOK_ENTRY_KEYS),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Some(CharacterBook {
        name,
        description,
        scan_depth,
        token_budget,
        recursive_scanning,
        extensions,
        entries,
        extra: val_extra(Some(v), CARD_BOOK_KEYS),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn creates_valid_character_card() {
        let card = CharacterCard::new("Aria", "An archivist.", "Welcome.", CardSpec::V2)
            .expect("valid character card");
        assert_eq!(card.data.name, "Aria");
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

    #[test]
    fn parses_chub_and_quirky_v2_cards_with_nulls_and_arrays() {
        let quirky_chub_json = r#"{
            "spec": "chara_card_v2",
            "spec_version": 2.0,
            "data": {
                "name": "Vicki",
                "description": "Goth dancer.",
                "personality": null,
                "scenario": null,
                "first_mes": "Hey there...",
                "mes_example": null,
                "creator_notes": null,
                "system_prompt": null,
                "post_history_instructions": null,
                "alternate_greetings": null,
                "tags": null,
                "creator": "chub_user",
                "character_version": 1.0,
                "extensions": [],
                "character_book": {
                    "name": "Vicki Lore",
                    "description": null,
                    "scan_depth": "10",
                    "token_budget": 500,
                    "recursive_scanning": 1,
                    "extensions": [],
                    "entries": [
                        {
                            "keys": "dancer, goth, club",
                            "content": "She works at the club.",
                            "extensions": [],
                            "enabled": 1,
                            "insertion_order": "5",
                            "id": "101",
                            "position": 0,
                            "secondary_keys": null
                        }
                    ]
                }
            }
        }"#;

        let card = CharacterCard::from_card_json(quirky_chub_json)
            .expect("permissive parser should successfully parse Chub card");
        assert_eq!(card.data.name, "Vicki");
        assert_eq!(card.data.description, "Goth dancer.");
        assert_eq!(card.data.personality, "");
        assert_eq!(card.data.alternate_greetings.len(), 0);
        let book = card.data.character_book.expect("has character book");
        assert_eq!(book.scan_depth, Some(10));
        assert_eq!(book.entries.len(), 1);
        let entry = &book.entries[0];
        assert_eq!(entry.keys, vec!["dancer", "goth", "club"]);
        assert_eq!(entry.position, Some("before_char".to_string()));
        assert_eq!(entry.id, Some(101));
        assert_eq!(entry.insertion_order, 5);
        assert!(entry.enabled);
    }

    const KITCHEN_SINK_V3: &str = r#"{
        "spec": "chara_card_v3",
        "spec_version": "3.0",
        "creation_date": 1600000000,
        "data": {
            "name": "Kaja",
            "description": "Cartographer.",
            "first_mes": "Hi.",
            "nickname": "Kae",
            "group_only_greetings": ["Hello travellers."],
            "assets": [{"type": "icon", "uri": "ccdefault:"}],
            "extensions": {"world": "Kaja Lore", "talkativeness": "0.5"},
            "character_book": {
                "name": "Kaja Lore",
                "scan_depth": 4,
                "unknown_book_key": {"nested": [1, 2]},
                "extensions": {"x": 1},
                "entries": [
                    {
                        "keys": ["map"],
                        "content": "Maps everywhere.",
                        "enabled": true,
                        "use_regex": true,
                        "match_whole_words": true,
                        "group": "geo",
                        "selectiveLogic": 1,
                        "probability": 90,
                        "depth": 3,
                        "role": 1,
                        "exclude_recursion": true,
                        "extensions": {"entry_meta": {"keep": true}}
                    }
                ]
            }
        }
    }"#;

    #[test]
    fn preserves_unknown_card_fields_through_json_roundtrip() {
        let card =
            CharacterCard::from_card_json(KITCHEN_SINK_V3).expect("kitchen sink card parses");

        assert_eq!(card.data.extra.get("nickname"), Some(&json!("Kae")));
        assert_eq!(
            card.data.extra.get("group_only_greetings"),
            Some(&json!(["Hello travellers."]))
        );
        assert_eq!(
            card.extra.get("creation_date"),
            Some(&json!(1600000000)),
            "envelope-level keys survive"
        );
        let book = card.data.character_book.as_ref().expect("book parsed");
        assert_eq!(
            book.extra.get("unknown_book_key"),
            Some(&json!({"nested": [1, 2]}))
        );
        let entry = &book.entries[0];
        assert_eq!(entry.extra.get("use_regex"), Some(&json!(true)));
        assert_eq!(entry.extra.get("group"), Some(&json!("geo")));
        assert_eq!(entry.extra.get("probability"), Some(&json!(90)));
        assert_eq!(entry.extra.get("depth"), Some(&json!(3)));
        assert_eq!(
            entry.extensions.get("entry_meta"),
            Some(&json!({"keep": true}))
        );

        let resaved = card.to_v3_json().expect("serializes");
        let reloaded = CharacterCard::from_card_json(&resaved).expect("re-parses");
        assert_eq!(reloaded.extra, card.extra);
        assert_eq!(reloaded.data.extra, card.data.extra);
        assert_eq!(reloaded.data.extensions, card.data.extensions);
        let reloaded_book = reloaded
            .data
            .character_book
            .as_ref()
            .expect("book survives");
        assert_eq!(reloaded_book.extra, book.extra);
        assert_eq!(reloaded_book.entries[0].extra, entry.extra);
        assert_eq!(reloaded_book.entries[0].extensions, entry.extensions);
    }

    #[test]
    fn permissive_parse_keeps_unknown_card_fields() {
        let raw = r#"{
            "name": "Zip",
            "description": "Scout.",
            "extensions": [],
            "nickname": "Zippy",
            "character_book": {
                "name": "Zip Lore",
                "wacky_book_key": "keep",
                "entries": [
                    {"keys": "sentry, watch", "content": "Keeps watch.", "role": 2, "probability": "80"}
                ]
            }
        }"#;
        let card = CharacterCard::from_card_json(raw).expect("permissive parse");
        assert_eq!(card.spec, CardSpec::V1);
        assert_eq!(card.data.extra.get("nickname"), Some(&json!("Zippy")));
        let book = card.data.character_book.as_ref().expect("book parsed");
        assert_eq!(book.extra.get("wacky_book_key"), Some(&json!("keep")));
        assert_eq!(book.entries[0].extra.get("role"), Some(&json!(2)));
        assert_eq!(book.entries[0].extra.get("probability"), Some(&json!("80")));
    }
}
