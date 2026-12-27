use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// How long a HuggingFace lineage answer stays valid before it is looked up again.
pub const LINEAGE_CACHE_TTL_SECS: u64 = 30 * 24 * 60 * 60;

/// What a model was trained from, and where the answer came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct LineageInfo {
    /// The id the caller asked about.
    pub model: String,
    /// The model this one was derived from, when known.
    #[serde(default)]
    pub base_model: Option<String>,
    /// Publisher of `base_model` (the org segment of the id), when known.
    #[serde(default)]
    pub base_org: Option<String>,
    /// Architecture, e.g. `LlamaForCausalLM`.
    #[serde(default)]
    pub architecture: Option<String>,
    /// `hf` | `cache` | `gguf` | `none`.
    #[serde(default = "default_source")]
    pub source: String,
}

fn default_source() -> String {
    "none".to_string()
}

/// One cached HuggingFace answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct LineageCacheEntry {
    #[serde(default)]
    pub base_model: Option<String>,
    #[serde(default)]
    pub architecture: Option<String>,
    #[serde(default)]
    pub fetched_at: u64,
}

/// On-disk cache: model id to its last HuggingFace answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct LineageCache {
    #[serde(default)]
    pub models: BTreeMap<String, LineageCacheEntry>,
}

/// Facts read from a HuggingFace model page: what it was trained from and its architecture.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct HfModelFacts {
    #[serde(default)]
    pub base_model: Option<String>,
    #[serde(default)]
    pub architecture: Option<String>,
}

/// Facts the local engine reported for the model it has loaded (llama.cpp `/props` metadata).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct GgufLineage {
    #[serde(default)]
    pub base_model: Option<String>,
    #[serde(default)]
    pub architecture: Option<String>,
}

impl LineageCache {
    /// Cached answer for `model`, ignoring entries older than the TTL.
    pub fn get_fresh(&self, model: &str, now: u64) -> Option<&LineageCacheEntry> {
        let entry = self.models.get(model)?;
        if entry.fetched_at > now || now - entry.fetched_at > LINEAGE_CACHE_TTL_SECS {
            return None;
        }
        Some(entry)
    }

    pub fn insert(&mut self, model: &str, entry: LineageCacheEntry) {
        self.models.insert(model.to_string(), entry);
    }

    pub fn from_json(raw: &str) -> Self {
        serde_json::from_str(raw).unwrap_or_default()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(self).unwrap_or_else(|_| "{\"models\":{}}".to_string())
    }
}

/// The org segment of `org/name`, when the id has one.
pub fn model_org(model: &str) -> Option<String> {
    let (org, name) = model.trim().split_once('/')?;
    if org.is_empty() || name.is_empty() {
        return None;
    }
    Some(org.to_string())
}

/// True for a plausible HuggingFace model id: `org/name`, no scheme, no query or fragment, no
/// whitespace, and nothing else that could steer the request somewhere other than the model page.
pub fn hf_model_id(model: &str) -> Option<String> {
    let trimmed = model.trim();
    if trimmed.is_empty() || trimmed.len() > 160 {
        return None;
    }
    if trimmed.contains(['?', '#', '&', '=', '%', '\\', ' ', ':', '"', '\'', '<', '>']) {
        return None;
    }
    if trimmed.starts_with('/') || trimmed.ends_with('/') || trimmed.contains("//") {
        return None;
    }
    let parts: Vec<&str> = trimmed.split('/').collect();
    if parts.len() != 2 || parts[0].is_empty() || parts[1].is_empty() {
        return None;
    }
    let allowed = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+');
    if !parts.iter().all(|p| p.chars().all(allowed)) {
        return None;
    }
    Some(trimmed.to_string())
}

fn json_string(value: &serde_json::Value) -> Option<String> {
    let text = value.as_str()?.trim();
    if text.is_empty() {
        None
    } else {
        Some(text.to_string())
    }
}

fn first_string_field(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::String(_) => json_string(value),
        serde_json::Value::Array(items) => items.iter().find_map(json_string),
        _ => None,
    }
}

/// Reads the public HuggingFace model payload into `HfModelFacts`. Unknown or malformed bodies give
/// `None`: nothing here may fail a caller or panic on an unexpected shape.
pub fn parse_hf_model_json(body: &str) -> Option<HfModelFacts> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    let object = value.as_object()?;

    let mut base_model = None;
    let mut architecture = None;

    if let Some(card) = object.get("cardData").and_then(|c| c.as_object()) {
        base_model = base_model.or_else(|| {
            card.get("base_model")
                .and_then(first_string_field)
                .or_else(|| {
                    card.get("base_model")
                        .and_then(|v| v.as_array())
                        .and_then(|items| {
                            items.iter().find_map(|item| {
                                item.get("base_model")
                                    .and_then(first_string_field)
                                    .or_else(|| json_string(item))
                            })
                        })
                })
        });
        architecture =
            architecture.or_else(|| card.get("architectures").and_then(first_string_field));
    }

    if base_model.is_none()
        && let Some(tags) = object.get("tags").and_then(|t| t.as_array())
    {
        for tag in tags.iter().filter_map(json_string) {
            if let Some(rest) = tag.strip_prefix("base_model:") {
                let candidate = rest
                    .strip_prefix("finetune:")
                    .or_else(|| rest.strip_prefix("adapter:"))
                    .unwrap_or(rest)
                    .trim();
                if candidate.contains('/') {
                    base_model = Some(candidate.to_string());
                    break;
                }
            }
        }
    }

    let config = object.get("config");
    architecture = architecture
        .or_else(|| {
            config
                .and_then(|c| c.get("architectures"))
                .and_then(first_string_field)
        })
        .or_else(|| {
            config
                .and_then(|c| c.get("architecture"))
                .and_then(json_string)
        })
        .or_else(|| object.get("architectures").and_then(first_string_field))
        .or_else(|| {
            config
                .and_then(|c| c.get("model_type"))
                .and_then(json_string)
        });

    // Multiple parents do not imply that the first one defines the family.
    if value
        .pointer("/cardData/base_model")
        .and_then(|v| v.as_array())
        .is_some_and(|v| v.len() > 1)
    {
        base_model = None;
        architecture.get_or_insert_with(|| "merge".to_string());
    }
    if base_model.is_none() && architecture.is_none() {
        return None;
    }
    Some(HfModelFacts {
        base_model,
        architecture,
    })
}

/// Reads llama.cpp `/props` style metadata into `GgufLineage`.
pub fn parse_gguf_props_json(body: &str) -> Option<GgufLineage> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    let metadata = value
        .get("model_metadata")
        .or_else(|| value.get("metadata"))
        .unwrap_or(&value);
    let mut base_model = metadata
        .get("general.base_model.0.name")
        .or_else(|| metadata.get("general.base_model.name"))
        .or_else(|| metadata.get("general.base_model.0"))
        .and_then(json_string);
    let mut architecture = metadata
        .get("general.architecture")
        .or_else(|| value.get("architecture"))
        .and_then(json_string);
    if metadata.get("general.base_model.1.name").is_some()
        || metadata
            .get("general.base_model.count")
            .and_then(|v| v.as_u64())
            .unwrap_or(0)
            > 1
    {
        base_model = None;
        architecture.get_or_insert_with(|| "merge".to_string());
    }
    if base_model.is_none() && architecture.is_none() {
        return None;
    }
    Some(GgufLineage {
        base_model,
        architecture,
    })
}

/// Fills the lineage from what is available without touching the network, and reports whether a
/// HuggingFace lookup is still worth doing. Order: local GGUF metadata, then a fresh cache entry.
pub fn resolve_lineage_local(
    model: &str,
    gguf: Option<&GgufLineage>,
    cache: &LineageCache,
    now: u64,
    hf_lookup_enabled: bool,
) -> (LineageInfo, bool) {
    let model = model.trim();
    let mut info = LineageInfo {
        model: model.to_string(),
        source: "none".to_string(),
        ..Default::default()
    };
    if let Some(gguf) = gguf
        && (gguf.base_model.is_some() || gguf.architecture.is_some())
    {
        info.base_model = gguf.base_model.clone();
        info.base_org = gguf.base_model.as_deref().and_then(model_org);
        info.architecture = gguf.architecture.clone();
        info.source = "gguf".to_string();
        return (info, false);
    }
    if let Some(entry) = cache.get_fresh(model, now) {
        info.base_model = entry.base_model.clone();
        info.base_org = entry.base_model.as_deref().and_then(model_org);
        info.architecture = entry.architecture.clone();
        info.source = "cache".to_string();
        return (info, false);
    }
    let wants_lookup = hf_lookup_enabled && hf_model_id(model).is_some();
    (info, wants_lookup)
}

/// Applies a HuggingFace answer to `info`; leaves it on `source: "none"` when the answer had nothing.
pub fn apply_hf_facts(info: &mut LineageInfo, facts: &HfModelFacts) {
    if facts.base_model.is_none() && facts.architecture.is_none() {
        return;
    }
    info.base_model = facts.base_model.clone();
    info.base_org = facts.base_model.as_deref().and_then(model_org);
    info.architecture = facts.architecture.clone();
    info.source = "hf".to_string();
}

#[cfg(test)]
mod tests {
    use super::*;

    const HF_WITH_BASE: &str = r#"{
        "id": "anubis/dolphin-llama-8b",
        "tags": ["base_model:meta-llama/Llama-3.1-8B", "finetune"],
        "config": {"architectures": ["LlamaForCausalLM"], "model_type": "llama"}
    }"#;

    #[test]
    fn parses_base_model_and_architecture_from_hf_json() {
        let facts = parse_hf_model_json(HF_WITH_BASE).unwrap();
        assert_eq!(facts.base_model.as_deref(), Some("meta-llama/Llama-3.1-8B"));
        assert_eq!(facts.architecture.as_deref(), Some("LlamaForCausalLM"));
        assert_eq!(
            model_org(facts.base_model.as_deref().unwrap()).as_deref(),
            Some("meta-llama")
        );
    }

    #[test]
    fn parses_an_architecture_only_payload() {
        let facts = parse_hf_model_json(
            r#"{"id": "org/base", "config": {"architectures": ["DeepseekV3ForCausalLM"]}}"#,
        )
        .unwrap();
        assert_eq!(facts.base_model, None);
        assert_eq!(facts.architecture.as_deref(), Some("DeepseekV3ForCausalLM"));
    }

    #[test]
    fn parses_card_data_base_model_and_degrades_on_junk() {
        let facts = parse_hf_model_json(
            r#"{"cardData": {"base_model": "deepseek-ai/DeepSeek-R1"}, "config": {"model_type": "deepseek_v3"}}"#,
        )
        .unwrap();
        assert_eq!(facts.base_model.as_deref(), Some("deepseek-ai/DeepSeek-R1"));
        assert_eq!(facts.architecture.as_deref(), Some("deepseek_v3"));

        assert!(parse_hf_model_json("not json").is_none());
        assert!(parse_hf_model_json("[]").is_none());
        assert!(parse_hf_model_json("{}").is_none());
        assert!(parse_hf_model_json(r#"{"id": "org/model"}"#).is_none());
        assert!(parse_gguf_props_json("{").is_none());
    }

    #[test]
    fn merges_do_not_inherit_arbitrary_first_parent() {
        let hf =
            parse_hf_model_json(r#"{"cardData":{"base_model":["org/Llama","org/Qwen"]}}"#).unwrap();
        assert!(hf.base_model.is_none());
        let gguf = parse_gguf_props_json(r#"{"metadata":{"general.base_model.0.name":"A","general.base_model.1.name":"B","general.architecture":"qwen2"}}"#).unwrap();
        assert!(gguf.base_model.is_none());
        assert_eq!(gguf.architecture.as_deref(), Some("qwen2"));
    }

    #[test]
    fn reads_gguf_props_metadata() {
        let facts = parse_gguf_props_json(
            r#"{"model_metadata": {"general.architecture": "llama", "general.base_model.0.name": "meta-llama/Llama-3.1-8B"}}"#,
        )
        .unwrap();
        assert_eq!(facts.base_model.as_deref(), Some("meta-llama/Llama-3.1-8B"));
        assert_eq!(facts.architecture.as_deref(), Some("llama"));
    }

    #[test]
    fn only_org_slash_name_ids_are_looked_up() {
        assert_eq!(
            hf_model_id("meta-llama/Llama-3.1-8B").as_deref(),
            Some("meta-llama/Llama-3.1-8B")
        );
        assert!(hf_model_id("llama3.2").is_none());
        assert!(hf_model_id("").is_none());
        assert!(hf_model_id("https://evil.example/x").is_none());
        assert!(hf_model_id("org/name?x=1").is_none());
        assert!(hf_model_id("org/name#frag").is_none());
        assert!(hf_model_id("org/name/extra").is_none());
        assert!(hf_model_id("org name/model").is_none());
        assert!(hf_model_id("../etc/passwd").is_none());
    }

    #[test]
    fn gguf_metadata_wins_and_a_disabled_lookup_never_asks_for_the_network() {
        let gguf = GgufLineage {
            base_model: Some("meta-llama/Llama-3.1-8B".to_string()),
            architecture: Some("llama".to_string()),
        };
        let cache = LineageCache::default();
        let (info, wants_network) =
            resolve_lineage_local("anubis/dolphin-llama-8b", Some(&gguf), &cache, 100, true);
        assert_eq!(info.source, "gguf");
        assert_eq!(info.base_org.as_deref(), Some("meta-llama"));
        assert!(!wants_network);

        let (info, wants_network) =
            resolve_lineage_local("anubis/dolphin-llama-8b", None, &cache, 100, false);
        assert_eq!(info.source, "none");
        assert!(!wants_network, "lookup disabled must not reach the network");

        let (_, wants_network) = resolve_lineage_local("llama3.2", None, &cache, 100, true);
        assert!(
            !wants_network,
            "a bare local model name has no HuggingFace page"
        );

        let (_, wants_network) =
            resolve_lineage_local("anubis/dolphin-llama-8b", None, &cache, 100, true);
        assert!(wants_network);
    }

    #[test]
    fn cache_answers_during_the_ttl_and_expires_after_it() {
        let mut cache = LineageCache::default();
        let now = 1_700_000_000u64;
        cache.insert(
            "anubis/dolphin-llama-8b",
            LineageCacheEntry {
                base_model: Some("meta-llama/Llama-3.1-8B".to_string()),
                architecture: Some("LlamaForCausalLM".to_string()),
                fetched_at: now,
            },
        );
        let (info, wants_network) =
            resolve_lineage_local("anubis/dolphin-llama-8b", None, &cache, now + 60, true);
        assert_eq!(info.source, "cache");
        assert_eq!(info.base_model.as_deref(), Some("meta-llama/Llama-3.1-8B"));
        assert_eq!(info.base_org.as_deref(), Some("meta-llama"));
        assert!(!wants_network);

        let expired = now + LINEAGE_CACHE_TTL_SECS + 1;
        let (info, wants_network) =
            resolve_lineage_local("anubis/dolphin-llama-8b", None, &cache, expired, true);
        assert_eq!(info.source, "none");
        assert!(wants_network, "an expired entry is a miss");

        // a miss is never written back
        let (info, wants_network) = resolve_lineage_local("other/model", None, &cache, now, true);
        assert_eq!(info.source, "none");
        assert!(wants_network);
        assert!(!cache.models.contains_key("other/model"));
    }

    #[test]
    fn cache_round_trips_through_json() {
        let mut cache = LineageCache::default();
        cache.insert(
            "anubis/dolphin-llama-8b",
            LineageCacheEntry {
                base_model: Some("meta-llama/Llama-3.1-8B".to_string()),
                architecture: None,
                fetched_at: 42,
            },
        );
        let parsed = LineageCache::from_json(&cache.to_json());
        assert_eq!(parsed, cache);
        assert_eq!(LineageCache::from_json("nonsense").models.len(), 0);
    }

    #[test]
    fn applying_facts_sets_source_and_org() {
        let mut info = LineageInfo {
            model: "anubis/dolphin-llama-8b".to_string(),
            source: "none".to_string(),
            ..Default::default()
        };
        apply_hf_facts(
            &mut info,
            &HfModelFacts {
                base_model: Some("meta-llama/Llama-3.1-8B".to_string()),
                architecture: Some("LlamaForCausalLM".to_string()),
            },
        );
        assert_eq!(info.source, "hf");
        assert_eq!(info.base_org.as_deref(), Some("meta-llama"));
        assert_eq!(info.architecture.as_deref(), Some("LlamaForCausalLM"));

        let mut empty = info.clone();
        apply_hf_facts(&mut empty, &HfModelFacts::default());
        assert_eq!(empty.source, "hf");

        let mut none = LineageInfo {
            model: "bare".to_string(),
            source: "none".to_string(),
            ..Default::default()
        };
        apply_hf_facts(&mut none, &HfModelFacts::default());
        assert_eq!(none.source, "none");
    }
}
