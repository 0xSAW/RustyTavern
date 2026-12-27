//! World Info / Lorebook scanner with keyword,
//! selective-logic, regex, recursion, and token-budget rules.

use std::collections::{BTreeMap, HashSet};

use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::card::{CharacterBook, CharacterBookEntry};
use crate::prompt::estimate_tokens;

/// Where activated lorebook content should be injected in the prompt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum LorebookPosition {
    #[default]
    BeforeChar,
    AfterChar,
}

/// Standalone `worlds/*.json` lorebook file schema.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct WorldInfoBook {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default)]
    pub entries: BTreeMap<String, WorldInfoEntryJson>,
    #[serde(default)]
    pub extensions: BTreeMap<String, Value>,
    /// Unknown book-level keys carried through verbatim for SillyTavern compatibility.
    #[serde(default, flatten)]
    pub extra: BTreeMap<String, Value>,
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
    /// Unknown entry keys (`use_regex`, `match_whole_words`, `group`, `selectiveLogic`,
    /// `probability`, `depth`, `role`, …) carried through verbatim.
    #[serde(default, flatten)]
    pub extra: BTreeMap<String, Value>,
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
            extra: entry.extra.clone(),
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
    let detailed = scan_lorebooks_detailed(
        books,
        recent_texts,
        default_token_budget,
        recursive,
        &HashSet::new(),
        false,
    );
    let mut result = LorebookScanResult {
        used_tokens: detailed.used_tokens,
        ..Default::default()
    };
    for entry in detailed.activated {
        match entry.position {
            LorebookPosition::AfterChar => result.after_char.push(entry.text),
            LorebookPosition::BeforeChar => result.before_char.push(entry.text),
        }
    }
    result
}

/// Why an entry ended up in the prompt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoreSource {
    /// A primary/secondary key matched the recent conversation.
    Keyword,
    /// The entry is flagged `constant` and fires on every turn.
    Constant,
    /// Activated by text injected earlier in the same scan (recursive scan).
    Recursive,
    /// Added by the hybrid semantic pass.
    Semantic,
}

impl LoreSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Keyword => "keyword",
            Self::Constant => "constant",
            Self::Recursive => "recursive",
            Self::Semantic => "semantic",
        }
    }
}

/// One entry that was activated for this prompt, with the data the context trace needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActivatedLoreEntry {
    pub book_index: usize,
    pub entry_index: usize,
    pub entry_uid: i64,
    pub title: String,
    /// Text as it will be injected (shortened when a repeat was suppressed).
    pub text: String,
    pub source: LoreSource,
    pub position: LorebookPosition,
    pub tokens: usize,
    pub shortened: bool,
    /// Insertion order of the source entry, used to keep prompt order predictable.
    pub insertion_order: i32,
}

/// An entry that matched but did not fit the token budget.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DroppedLoreEntry {
    pub book_index: usize,
    pub title: String,
    pub tokens: usize,
    pub reason: String,
}

/// Full scan result with per-entry provenance.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DetailedLoreScan {
    pub activated: Vec<ActivatedLoreEntry>,
    pub dropped: Vec<DroppedLoreEntry>,
    pub used_tokens: usize,
    pub budget_tokens: usize,
}

/// Display identity for an entry: its comment, falling back to its name.
pub fn lore_entry_title(entry: &CharacterBookEntry) -> String {
    entry
        .comment
        .clone()
        .or_else(|| entry.name.clone())
        .map(|t| t.trim().to_string())
        .unwrap_or_default()
}

/// Normalized title used to recognize an entry across turns in context traces.
pub fn normalize_lore_title(title: &str) -> String {
    title
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

/// First-sentence variant of an entry, capped at roughly 40 tokens (160 chars).
/// Never returns an empty string for non-empty input; returns the text unchanged when it is
/// already a single sentence.
pub fn shorten_lore_text(text: &str) -> String {
    const MAX_CHARS: usize = 160;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let mut cut = None;
    for (idx, ch) in trimmed.char_indices() {
        if matches!(ch, '.' | '!' | '?' | '\n') {
            let end = idx + ch.len_utf8();
            if trimmed[..end].chars().count() <= MAX_CHARS {
                cut = Some(end);
                break;
            }
        }
    }
    if let Some(end) = cut {
        return trimmed[..end].trim_end().to_string();
    }
    let mut out: String = trimmed.chars().take(MAX_CHARS).collect();
    if let Some(pos) = out.rfind(' ')
        && pos > MAX_CHARS / 2
    {
        out.truncate(pos);
    }
    format!("{}…", out.trim_end())
}

/// Scans character + global lorebook entries and reports each activation with its source,
/// position and cost. `recent_titles` holds normalized titles injected in the last few turns:
/// when `shorten_repeats` is set they are injected as a first-sentence summary instead of the
/// full text.
#[allow(clippy::too_many_arguments)]
pub fn scan_lorebooks_detailed(
    books: &[&CharacterBook],
    recent_texts: &[&str],
    default_token_budget: usize,
    recursive: bool,
    recent_titles: &HashSet<String>,
    shorten_repeats: bool,
) -> DetailedLoreScan {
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

    all_entries.sort_by(|a, b| {
        b.0.insertion_order
            .cmp(&a.0.insertion_order)
            .then_with(|| a.2.cmp(&b.2))
    });

    let mut scan_haystack = recent_texts.join("\n");
    let mut activated_ids: HashSet<usize> = HashSet::new();
    let mut activated: Vec<ActivatedLoreEntry> = Vec::new();
    let mut dropped: Vec<DroppedLoreEntry> = Vec::new();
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

            let is_constant = entry.constant.unwrap_or(false);
            let is_match = if is_constant {
                pass == 0
            } else {
                entry_matches(entry, &scan_haystack)
            };

            if !is_match {
                continue;
            }

            let title = lore_entry_title(entry);
            let repeat = shorten_repeats
                && !title.is_empty()
                && recent_titles.contains(&normalize_lore_title(&title));
            let (text, shortened) = if repeat {
                let short = shorten_lore_text(&entry.content);
                if short.chars().count() < entry.content.trim().chars().count() {
                    (short, true)
                } else {
                    (entry.content.clone(), false)
                }
            } else {
                (entry.content.clone(), false)
            };
            let cost = estimate_tokens(&text);
            if budget > 0 && used_tokens + cost > budget {
                if !dropped
                    .iter()
                    .any(|d| d.book_index == (unique_id >> 20) && d.title == title)
                {
                    dropped.push(DroppedLoreEntry {
                        book_index: unique_id >> 20,
                        title,
                        tokens: cost,
                        reason: "budget".to_string(),
                    });
                }
                continue;
            }

            used_tokens += cost;
            activated_ids.insert(unique_id);
            activated.push(ActivatedLoreEntry {
                book_index: unique_id >> 20,
                entry_index: unique_id & 0xfffff,
                entry_uid: entry.id.unwrap_or((unique_id & 0xfffff) as i64),
                title,
                text: text.clone(),
                source: if is_constant {
                    LoreSource::Constant
                } else if pass == 0 {
                    LoreSource::Keyword
                } else {
                    LoreSource::Recursive
                },
                position: if entry.position.as_deref() == Some("after_char") {
                    LorebookPosition::AfterChar
                } else {
                    LorebookPosition::BeforeChar
                },
                tokens: cost,
                shortened,
                insertion_order: entry.insertion_order,
            });
            newly_activated_text.push('\n');
            newly_activated_text.push_str(&text);
        }

        if newly_activated_text.is_empty() {
            break;
        }
        scan_haystack.push_str(&newly_activated_text);
    }

    // Stable, predictable prompt order: ascending insertion order, ties by book/entry position.
    activated.sort_by(|a, b| {
        a.insertion_order
            .cmp(&b.insertion_order)
            .then_with(|| a.book_index.cmp(&b.book_index))
            .then_with(|| a.entry_index.cmp(&b.entry_index))
    });

    DetailedLoreScan {
        activated,
        dropped,
        used_tokens,
        budget_tokens: budget,
    }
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

    // Support `/pattern/flags` regex keys.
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
