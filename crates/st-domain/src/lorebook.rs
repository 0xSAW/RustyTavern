//! World Info / Lorebook scanner matching SillyTavern's keyword,
//! selective-logic, regex, recursion, and token-budget rules.

use std::collections::{BTreeMap, HashSet};

use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::card::{CharacterBook, CharacterBookEntry};
use crate::tokenizer::count_tokens_for;

/// Where activated lorebook content should be injected in the prompt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum LorebookPosition {
    #[default]
    BeforeChar,
    AfterChar,
}

/// Standalone SillyTavern `worlds/*.json` lorebook file schema.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct WorldInfoBook {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default)]
    pub entries: BTreeMap<String, WorldInfoEntryJson>,
    #[serde(default)]
    pub extensions: BTreeMap<String, Value>,
}

/// Entry schema inside standalone `worlds/*.json` files.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct WorldInfoEntryJson {
    #[serde(default)]
    pub uid: i64,
    #[serde(default)]
    pub key: Vec<String>,
    #[serde(default)]
    pub keysecondary: Vec<String>,
    #[serde(default)]
    pub comment: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub constant: bool,
    #[serde(default)]
    pub selective: bool,
    #[serde(default)]
    pub order: i32,
    #[serde(default)]
    pub position: i32,
    #[serde(default)]
    pub disable: bool,
    #[serde(default)]
    pub case_sensitive: Option<bool>,
}

impl From<&WorldInfoEntryJson> for CharacterBookEntry {
    fn from(entry: &WorldInfoEntryJson) -> Self {
        Self {
            keys: entry.key.clone(),
            secondary_keys: if entry.keysecondary.is_empty() {
                None
            } else {
                Some(entry.keysecondary.clone())
            },
            content: entry.content.clone(),
            enabled: !entry.disable,
            insertion_order: entry.order,
            case_sensitive: entry.case_sensitive,
            id: Some(entry.uid),
            comment: Some(entry.comment.clone()),
            selective: Some(entry.selective),
            constant: Some(entry.constant),
            position: Some(if entry.position == 1 {
                "after_char".to_string()
            } else {
                "before_char".to_string()
            }),
            ..Default::default()
        }
    }
}

/// Activated lorebook text partitioned by insertion position.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LorebookScanResult {
    pub before_char: Vec<String>,
    pub after_char: Vec<String>,
    pub used_tokens: usize,
}

/// Scans character + global lorebook entries against recent messages,
/// supporting constant entries, primary/secondary keys, `/regex/flags`,
/// recursive activation, insertion ordering, and token budget capping.
pub fn scan_lorebooks(
    books: &[&CharacterBook],
    recent_texts: &[&str],
    default_token_budget: usize,
    recursive: bool,
) -> LorebookScanResult {
    scan_lorebooks_with_tokenizer(books, recent_texts, default_token_budget, recursive, 99, "")
}

/// Scans one or more World Info books against recent messages using the active Hugging Face
/// tokenizer (or fallback) for entry budget accounting.
pub fn scan_lorebooks_with_tokenizer(
    books: &[&CharacterBook],
    recent_texts: &[&str],
    default_token_budget: usize,
    recursive: bool,
    tokenizer_code: i32,
    model_id: &str,
) -> LorebookScanResult {
    let mut all_entries: Vec<(&CharacterBookEntry, bool, usize)> = Vec::new();
    let mut budget = default_token_budget;

    for (book_idx, book) in books.iter().enumerate() {
        if let Some(book_budget) = book.token_budget {
            budget = budget.min(book_budget as usize);
        }
        let book_recursive = book.recursive_scanning.unwrap_or(recursive);
        for (entry_idx, entry) in book.entries.iter().enumerate() {
            if entry.enabled && !entry.content.trim().is_empty() {
                all_entries.push((entry, book_recursive, (book_idx << 20) + entry_idx));
            }
        }
    }

    // Higher insertion_order / priority gets placed later or prioritized deterministically;
    // SillyTavern sorts higher order first when budgeting.
    all_entries.sort_by(|a, b| {
        b.0.insertion_order
            .cmp(&a.0.insertion_order)
            .then_with(|| a.2.cmp(&b.2))
    });

    let mut scan_haystack = recent_texts.join("\n");
    let mut activated_ids: HashSet<usize> = HashSet::new();
    let mut activated_entries: Vec<&CharacterBookEntry> = Vec::new();
    let mut used_tokens = 0usize;

    let max_passes = if all_entries.iter().any(|(_, r, _)| *r) {
        4
    } else {
        1
    };

    for pass in 0..max_passes {
        let mut newly_activated_text = String::new();

        for &(entry, _, unique_id) in &all_entries {
            if activated_ids.contains(&unique_id) {
                continue;
            }

            let is_match = if entry.constant.unwrap_or(false) {
                pass == 0
            } else {
                entry_matches(entry, &scan_haystack)
            };

            if !is_match {
                continue;
            }

            let cost = count_tokens_for(&entry.content, tokenizer_code, model_id);
            if budget > 0 && used_tokens + cost > budget {
                continue;
            }

            used_tokens += cost;
            activated_ids.insert(unique_id);
            activated_entries.push(entry);
            newly_activated_text.push('\n');
            newly_activated_text.push_str(&entry.content);
        }

        if newly_activated_text.is_empty() {
            break;
        }
        scan_haystack.push_str(&newly_activated_text);
    }

    // Re-sort activated entries by ascending insertion_order so prompt order is predictable.
    activated_entries.sort_by_key(|e| e.insertion_order);

    let mut result = LorebookScanResult {
        used_tokens,
        ..Default::default()
    };

    for entry in activated_entries {
        match entry.position.as_deref() {
            Some("after_char") => result.after_char.push(entry.content.clone()),
            _ => result.before_char.push(entry.content.clone()),
        }
    }

    result
}

fn entry_matches(entry: &CharacterBookEntry, haystack: &str) -> bool {
    let case_sensitive = entry.case_sensitive.unwrap_or(false);
    let primary_hit = entry
        .keys
        .iter()
        .filter(|k| !k.trim().is_empty())
        .any(|key| key_matches(key, haystack, case_sensitive));

    if !primary_hit {
        return false;
    }

    if entry.selective.unwrap_or(false)
        && let Some(secondary) = &entry.secondary_keys
    {
        let non_empty: Vec<&String> = secondary.iter().filter(|k| !k.trim().is_empty()).collect();
        if !non_empty.is_empty() {
            return non_empty
                .iter()
                .any(|key| key_matches(key, haystack, case_sensitive));
        }
    }

    true
}

fn key_matches(raw_key: &str, haystack: &str, case_sensitive: bool) -> bool {
    let trimmed = raw_key.trim();
    if trimmed.is_empty() {
        return false;
    }

    // Support SillyTavern `/pattern/flags` regex keys.
    if let Some(rest) = trimmed.strip_prefix('/')
        && let Some((pattern, flags)) = rest.rsplit_once('/')
    {
        let ci = flags.contains('i') || !case_sensitive;
        if let Ok(re) = RegexBuilder::new(pattern).case_insensitive(ci).build() {
            return re.is_match(haystack);
        }
    }

    if case_sensitive {
        haystack.contains(trimmed)
    } else {
        haystack
            .to_ascii_lowercase()
            .contains(&trimmed.to_ascii_lowercase())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_keys_with_recursion_and_position() {
        let book = CharacterBook {
            recursive_scanning: Some(true),
            token_budget: Some(500),
            entries: vec![
                CharacterBookEntry {
                    keys: vec!["citadel".to_string()],
                    content: "The Obsidian Citadel sits atop Mount Ash.".to_string(),
                    insertion_order: 10,
                    position: Some("before_char".to_string()),
                    ..Default::default()
                },
                CharacterBookEntry {
                    keys: vec!["Mount Ash".to_string()],
                    content: "Mount Ash is an active volcano.".to_string(),
                    insertion_order: 20,
                    position: Some("after_char".to_string()),
                    ..Default::default()
                },
            ],
            ..Default::default()
        };

        let result = scan_lorebooks(&[&book], &["Tell me about the citadel."], 500, true);
        assert_eq!(
            result.before_char,
            vec!["The Obsidian Citadel sits atop Mount Ash."]
        );
        assert_eq!(result.after_char, vec!["Mount Ash is an active volcano."]);
    }

    #[test]
    fn respects_selective_secondary_keys_and_regex() {
        let book = CharacterBook {
            entries: vec![CharacterBookEntry {
                keys: vec!["/dragon(s)?/i".to_string()],
                secondary_keys: Some(vec!["fire".to_string()]),
                selective: Some(true),
                content: "Dragons breathe ancient fire.".to_string(),
                ..Default::default()
            }],
            ..Default::default()
        };

        let miss = scan_lorebooks(&[&book], &["I saw a dragon flying."], 500, false);
        assert!(miss.before_char.is_empty());

        let hit = scan_lorebooks(&[&book], &["The dragon breathed fire."], 500, false);
        assert_eq!(hit.before_char.len(), 1);
    }
}
