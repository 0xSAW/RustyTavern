//! Token counting backed by Hugging Face `tokenizers` (`tokenizer.json` BPE / Unigram / WordPiece)
//! with calibrated per-family fallback estimation when a model's `tokenizer.json` is not cached.
//!
//! Aligns SillyTavern's `power_user.tokenizer` numeric codes:
//! - `0` => None / Heuristic Estimate (`chars / 4 + 2`)
//! - `1` => GPT-2 / OpenAI (`o200k` / `cl100k`)
//! - `12` => Llama 3 (`128k` BPE)
//! - `13` => Gemma / Gemini (`256k` SentencePiece / Unigram)
//! - `15` => Qwen2 / Qwen3 (`151k` BPE)
//! - `17` => Mistral Nemo (`131k` Tekken BPE)
//! - `18` => DeepSeek V3 (`128k` BPE)
//! - `99` => Best match (auto-detects from active model ID)

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::{Arc, OnceLock, RwLock};

use serde::Serialize;
use tokenizers::Tokenizer;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenizerKind {
    Estimated = 0,
    OpenAi = 1,
    Llama3 = 12,
    Gemma = 13,
    Qwen = 15,
    MistralNemo = 17,
    DeepSeekV3 = 18,
    BestMatch = 99,
}

#[derive(Clone)]
struct CachedHfTokenizer {
    tokenizer: Arc<Tokenizer>,
    vocab_size: usize,
    source: String,
}

/// Summary of a Hugging Face tokenizer slot cached in memory or available on HF Hub.
#[derive(Debug, Clone, Serialize)]
pub struct HfTokenizerStatus {
    pub code: i32,
    pub slug: String,
    pub display_name: String,
    pub hf_repo: String,
    pub loaded: bool,
    pub vocab_size: usize,
    pub source: String,
}

/// Detailed token count result returned to UI and trace badges.
#[derive(Debug, Clone, Serialize)]
pub struct TokenCountResult {
    pub tokens: usize,
    pub tokenizer_code: i32,
    pub resolved_slug: String,
    pub tokenizer_name: String,
    pub hf_exact: bool,
    pub vocab_size: usize,
}

static HF_REGISTRY: OnceLock<RwLock<HashMap<TokenizerKind, CachedHfTokenizer>>> = OnceLock::new();

fn registry() -> &'static RwLock<HashMap<TokenizerKind, CachedHfTokenizer>> {
    HF_REGISTRY.get_or_init(|| RwLock::new(HashMap::new()))
}

impl TokenizerKind {
    /// All Hugging Face downloadable/cacheable model tokenizer families.
    pub const ALL_HF_KINDS: [TokenizerKind; 6] = [
        TokenizerKind::Llama3,
        TokenizerKind::Gemma,
        TokenizerKind::Qwen,
        TokenizerKind::MistralNemo,
        TokenizerKind::DeepSeekV3,
        TokenizerKind::OpenAi,
    ];

    /// Converts SillyTavern's `tokenizer` integer selector into a `TokenizerKind`.
    pub fn from_code(code: i32) -> Self {
        match code {
            0 => Self::Estimated,
            1..=3 => Self::OpenAi,
            4..=8 | 12 | 16 => Self::Llama3,
            9 | 13 => Self::Gemma,
            14 | 15 => Self::Qwen,
            10 | 17 => Self::MistralNemo,
            18 => Self::DeepSeekV3,
            _ => Self::BestMatch,
        }
    }

    /// Numeric code matching UI `<select id="af-tokenizer">` options.
    pub fn code(self) -> i32 {
        self as i32
    }

    /// Stable filesystem slug used inside `data/tokenizers/<slug>.json`.
    pub fn slug(self) -> &'static str {
        match self {
            Self::Estimated => "estimated",
            Self::OpenAi => "openai",
            Self::Llama3 => "llama3",
            Self::Gemma => "gemma",
            Self::Qwen => "qwen",
            Self::MistralNemo => "mistral-nemo",
            Self::DeepSeekV3 => "deepseek-v3",
            Self::BestMatch => "custom",
        }
    }

    /// Parses a filesystem slug back into a `TokenizerKind`.
    pub fn from_slug(slug: &str) -> Option<Self> {
        match slug {
            "openai" => Some(Self::OpenAi),
            "llama3" => Some(Self::Llama3),
            "gemma" => Some(Self::Gemma),
            "qwen" => Some(Self::Qwen),
            "mistral-nemo" => Some(Self::MistralNemo),
            "deepseek-v3" => Some(Self::DeepSeekV3),
            "custom" => Some(Self::BestMatch),
            _ => None,
        }
    }

    /// Human-readable display label.
    pub fn display_name(self) -> &'static str {
        match self {
            Self::Estimated => "None / Heuristic",
            Self::OpenAi => "GPT-4o / OpenAI",
            Self::Llama3 => "Llama 3",
            Self::Gemma => "Gemma / Gemini",
            Self::Qwen => "Qwen 2.5 / 3",
            Self::MistralNemo => "Mistral Nemo",
            Self::DeepSeekV3 => "DeepSeek V3 / R1",
            Self::BestMatch => "Custom HF Tokenizer",
        }
    }

    /// Default public, ungated Hugging Face Hub repository containing `tokenizer.json`.
    pub fn default_hf_repo(self) -> Option<&'static str> {
        match self {
            Self::OpenAi => Some("Xenova/gpt-4o"),
            Self::Llama3 => Some("unsloth/Llama-3.3-70B-Instruct"),
            Self::Gemma => Some("unsloth/gemma-2-9b-it"),
            Self::Qwen => Some("Qwen/Qwen2.5-7B-Instruct"),
            Self::MistralNemo => Some("mistralai/Mistral-Nemo-Instruct-2407"),
            Self::DeepSeekV3 => Some("deepseek-ai/DeepSeek-V3"),
            Self::Estimated | Self::BestMatch => None,
        }
    }

    /// Resolves `BestMatch` (code 99) using the active model identifier string.
    pub fn resolve(code: i32, model_id: &str) -> Self {
        let explicit = Self::from_code(code);
        if explicit != Self::BestMatch {
            return explicit;
        }
        let m = model_id.to_lowercase();
        if m.contains("deepseek") {
            Self::DeepSeekV3
        } else if m.contains("qwen") || m.contains("qwq") {
            Self::Qwen
        } else if m.contains("gemma") || m.contains("gemini") {
            Self::Gemma
        } else if m.contains("mistral") || m.contains("nemo") || m.contains("mixtral") {
            Self::MistralNemo
        } else if m.contains("llama") || m.contains("hermes") || m.contains("dolphin") {
            Self::Llama3
        } else {
            Self::OpenAi
        }
    }
}

/// Validates and caches a Hugging Face `tokenizer.json` payload in memory for `kind`.
/// Returns the tokenizer vocabulary size on success.
pub fn register_hf_tokenizer_bytes(
    kind: TokenizerKind,
    bytes: &[u8],
    source: &str,
) -> Result<usize, String> {
    let tok = Tokenizer::from_bytes(bytes)
        .map_err(|err| format!("Invalid Hugging Face tokenizer.json: {err}"))?;
    let vocab_size = tok.get_vocab_size(true);
    let mut guard = registry()
        .write()
        .map_err(|_| "tokenizer registry lock poisoned".to_string())?;
    guard.insert(
        kind,
        CachedHfTokenizer {
            tokenizer: Arc::new(tok),
            vocab_size,
            source: source.to_string(),
        },
    );
    Ok(vocab_size)
}

/// Loads a Hugging Face `tokenizer.json` file from disk into the global cache.
pub fn register_hf_tokenizer_file(kind: TokenizerKind, path: &Path) -> Result<usize, String> {
    let bytes =
        fs::read(path).map_err(|err| format!("Failed to read {}: {err}", path.display()))?;
    let source = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("tokenizer.json");
    register_hf_tokenizer_bytes(kind, &bytes, source)
}

/// Removes a cached Hugging Face tokenizer from memory.
pub fn clear_hf_tokenizer(kind: TokenizerKind) {
    if let Ok(mut guard) = registry().write() {
        guard.remove(&kind);
    }
}

/// Preloads all cached `<slug>.json` Hugging Face tokenizers from `dir` (non-fatal on errors).
pub fn preload_hf_tokenizers_dir(dir: &Path) -> usize {
    if !dir.is_dir() {
        return 0;
    }
    let mut loaded = 0usize;
    for kind in TokenizerKind::ALL_HF_KINDS
        .into_iter()
        .chain(std::iter::once(TokenizerKind::BestMatch))
    {
        let path = dir.join(format!("{}.json", kind.slug()));
        if path.is_file() {
            match register_hf_tokenizer_file(kind, &path) {
                Ok(vocab) => {
                    loaded += 1;
                    eprintln!(
                        "[Tokenizer] Loaded HuggingFace `{}` (vocab={}, file={})",
                        kind.slug(),
                        vocab,
                        path.display()
                    );
                }
                Err(err) => {
                    eprintln!("[Tokenizer] Skipped {}: {}", path.display(), err);
                }
            }
        }
    }
    loaded
}

/// Lists status (loaded/unloaded, vocab size, default HF Hub repo) for all tokenizer families.
pub fn hf_tokenizer_status_list() -> Vec<HfTokenizerStatus> {
    let guard = registry().read().ok();
    let mut out: Vec<HfTokenizerStatus> = TokenizerKind::ALL_HF_KINDS
        .into_iter()
        .map(|kind| {
            let entry = guard.as_ref().and_then(|map| map.get(&kind));
            HfTokenizerStatus {
                code: kind.code(),
                slug: kind.slug().to_string(),
                display_name: kind.display_name().to_string(),
                hf_repo: kind.default_hf_repo().unwrap_or_default().to_string(),
                loaded: entry.is_some(),
                vocab_size: entry.map(|e| e.vocab_size).unwrap_or(0),
                source: entry.map(|e| e.source.clone()).unwrap_or_default(),
            }
        })
        .collect();

    if let Some(custom) = guard.as_ref().and_then(|map| map.get(&TokenizerKind::BestMatch)) {
        out.push(HfTokenizerStatus {
            code: TokenizerKind::BestMatch.code(),
            slug: TokenizerKind::BestMatch.slug().to_string(),
            display_name: TokenizerKind::BestMatch.display_name().to_string(),
            hf_repo: String::new(),
            loaded: true,
            vocab_size: custom.vocab_size,
            source: custom.source.clone(),
        });
    }
    out
}

fn lookup_cached_tokenizer(
    tokenizer_code: i32,
    model_id: &str,
) -> (TokenizerKind, Option<(Arc<Tokenizer>, usize)>) {
    let resolved = TokenizerKind::resolve(tokenizer_code, model_id);
    if resolved == TokenizerKind::Estimated {
        return (resolved, None);
    }
    if let Ok(guard) = registry().read() {
        // When user explicitly selected BestMatch (99) and uploaded a custom tokenizer.json, prefer it.
        if TokenizerKind::from_code(tokenizer_code) == TokenizerKind::BestMatch
            && let Some(custom) = guard.get(&TokenizerKind::BestMatch)
        {
            return (
                TokenizerKind::BestMatch,
                Some((Arc::clone(&custom.tokenizer), custom.vocab_size)),
            );
        }
        if let Some(cached) = guard.get(&resolved) {
            return (
                resolved,
                Some((Arc::clone(&cached.tokenizer), cached.vocab_size)),
            );
        }
    }
    (resolved, None)
}

/// Returns `true` when an exact Hugging Face tokenizer is loaded for `(tokenizer_code, model_id)`.
pub fn is_hf_tokenizer_active(tokenizer_code: i32, model_id: &str) -> bool {
    lookup_cached_tokenizer(tokenizer_code, model_id).1.is_some()
}

/// Counts tokens using loaded Hugging Face `tokenizer.json` when cached, otherwise falls back to
/// calibrated family segmentation. Never allocates when `text` is empty.
pub fn count_tokens_detailed(
    text: &str,
    tokenizer_code: i32,
    model_id: &str,
) -> TokenCountResult {
    let (resolved, cached) = lookup_cached_tokenizer(tokenizer_code, model_id);
    if text.is_empty() {
        return TokenCountResult {
            tokens: 0,
            tokenizer_code: resolved.code(),
            resolved_slug: resolved.slug().to_string(),
            tokenizer_name: resolved.display_name().to_string(),
            hf_exact: cached.is_some(),
            vocab_size: cached.as_ref().map(|(_, v)| *v).unwrap_or(0),
        };
    }

    if let Some((tok, vocab_size)) = cached
        && let Ok(enc) = tok.encode_fast(text, false)
    {
        return TokenCountResult {
            tokens: enc.len().max(1),
            tokenizer_code: resolved.code(),
            resolved_slug: resolved.slug().to_string(),
            tokenizer_name: resolved.display_name().to_string(),
            hf_exact: true,
            vocab_size,
        };
    }

    let tokens = estimate_tokens_heuristic(text, resolved);
    TokenCountResult {
        tokens,
        tokenizer_code: resolved.code(),
        resolved_slug: resolved.slug().to_string(),
        tokenizer_name: resolved.display_name().to_string(),
        hf_exact: false,
        vocab_size: 0,
    }
}

/// Counts tokens for `text` using the active Hugging Face tokenizer or calibrated fallback.
pub fn count_tokens_for(text: &str, tokenizer_code: i32, model_id: &str) -> usize {
    count_tokens_detailed(text, tokenizer_code, model_id).tokens
}

fn estimate_tokens_heuristic(text: &str, kind: TokenizerKind) -> usize {
    if text.is_empty() {
        return 0;
    }
    if kind == TokenizerKind::Estimated {
        return text.chars().count().div_ceil(4) + 2;
    }

    // Calibrated per-tokenizer segmentation fallback when HF tokenizer.json isn't cached yet:
    let (latin_chunk, cjk_per_token, num_chunk) = match kind {
        TokenizerKind::OpenAi => (4usize, 1usize, 3usize),
        TokenizerKind::Llama3 => (4, 1, 3),
        TokenizerKind::Gemma => (4, 2, 1),
        TokenizerKind::Qwen => (4, 2, 1),
        TokenizerKind::MistralNemo => (4, 1, 2),
        TokenizerKind::DeepSeekV3 => (4, 2, 1),
        TokenizerKind::Estimated | TokenizerKind::BestMatch => (4, 1, 2),
    };

    let mut total = 0usize;
    let mut latin_run = 0usize;
    let mut digit_run = 0usize;
    let mut cjk_run = 0usize;

    let flush_runs = |latin: &mut usize, digits: &mut usize, cjk: &mut usize, acc: &mut usize| {
        if *latin > 0 {
            *acc += (*latin).div_ceil(latin_chunk);
            *latin = 0;
        }
        if *digits > 0 {
            *acc += (*digits).div_ceil(num_chunk);
            *digits = 0;
        }
        if *cjk > 0 {
            *acc += (*cjk).div_ceil(cjk_per_token);
            *cjk = 0;
        }
    };

    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '\'' || ch == '\u{2019}' {
            if ch.is_ascii_digit() {
                if latin_run > 0 || cjk_run > 0 {
                    flush_runs(&mut latin_run, &mut digit_run, &mut cjk_run, &mut total);
                }
                digit_run += 1;
            } else {
                if digit_run > 0 || cjk_run > 0 {
                    flush_runs(&mut latin_run, &mut digit_run, &mut cjk_run, &mut total);
                }
                latin_run += 1;
            }
        } else if ch == ' ' {
            if latin_run > 0 && latin_run < latin_chunk * 2 {
                latin_run += 1;
            } else {
                flush_runs(&mut latin_run, &mut digit_run, &mut cjk_run, &mut total);
                let mut spaces = 1usize;
                while chars.peek() == Some(&' ') {
                    chars.next();
                    spaces += 1;
                }
                if spaces > 1 {
                    total += spaces.div_ceil(4);
                }
            }
        } else if is_cjk(ch) {
            if latin_run > 0 || digit_run > 0 {
                flush_runs(&mut latin_run, &mut digit_run, &mut cjk_run, &mut total);
            }
            cjk_run += 1;
        } else if ch == '\n' {
            flush_runs(&mut latin_run, &mut digit_run, &mut cjk_run, &mut total);
            let mut newlines = 1usize;
            while chars.peek() == Some(&'\n') {
                chars.next();
                newlines += 1;
            }
            total += newlines.div_ceil(2);
        } else if !ch.is_whitespace() {
            flush_runs(&mut latin_run, &mut digit_run, &mut cjk_run, &mut total);
            total += if ch as u32 <= 0x7F { 1 } else { 2 };
        }
    }
    flush_runs(&mut latin_run, &mut digit_run, &mut cjk_run, &mut total);
    total.max(1)
}

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x4E00..=0x9FFF
            | 0x3400..=0x4DBF
            | 0x3040..=0x309F
            | 0x30A0..=0x30FF
            | 0xAC00..=0xD7AF
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn best_match_resolves_families() {
        assert_eq!(
            TokenizerKind::resolve(99, "deepseek-chat"),
            TokenizerKind::DeepSeekV3
        );
        assert_eq!(TokenizerKind::resolve(99, "qwen-2.5-72b"), TokenizerKind::Qwen);
        assert_eq!(TokenizerKind::resolve(99, "gemini-2.5-flash"), TokenizerKind::Gemma);
        assert_eq!(
            TokenizerKind::resolve(99, "Llama-3.3-70B-Instruct"),
            TokenizerKind::Llama3
        );
        assert_eq!(
            TokenizerKind::resolve(99, "mistral-nemo-12b"),
            TokenizerKind::MistralNemo
        );
        assert_eq!(TokenizerKind::resolve(18, "gpt-4o"), TokenizerKind::DeepSeekV3);
    }

    #[test]
    fn counts_english_and_cjk_reasonably() {
        let en = "Hello, world! This is a roleplay message about dragons and knights.";
        let t_en = count_tokens_for(en, 99, "gpt-4o");
        assert!((12..=22).contains(&t_en), "unexpected en tokens: {t_en}");

        let cjk = "こんにちは世界、今日はいい天気ですね。";
        let t_gemma = count_tokens_for(cjk, 13, "");
        let t_llama = count_tokens_for(cjk, 12, "");
        assert!(t_gemma <= t_llama);
        assert_eq!(count_tokens_for("", 99, "gpt-4o"), 0);
    }

    #[test]
    fn registers_and_uses_huggingface_tokenizer_json() {
        let json = serde_json::json!({
            "version": "1.0",
            "truncation": null,
            "padding": null,
            "added_tokens": [],
            "normalizer": null,
            "pre_tokenizer": { "type": "Whitespace" },
            "post_processor": null,
            "decoder": null,
            "model": {
                "type": "WordLevel",
                "vocab": {
                    "[UNK]": 0,
                    "Hello": 1,
                    "RustyTavern": 2,
                    "world": 3
                },
                "unk_token": "[UNK]"
            }
        })
        .to_string();

        let vocab_size =
            register_hf_tokenizer_bytes(TokenizerKind::MistralNemo, json.as_bytes(), "unit-test")
                .unwrap();
        assert_eq!(vocab_size, 4);

        let detailed = count_tokens_detailed("Hello RustyTavern world", 17, "");
        assert!(detailed.hf_exact);
        assert_eq!(detailed.tokens, 3);
        assert_eq!(detailed.vocab_size, 4);

        clear_hf_tokenizer(TokenizerKind::MistralNemo);
        let fallback = count_tokens_detailed("Hello RustyTavern world", 17, "");
        assert!(!fallback.hf_exact);
        assert!(fallback.tokens >= 3);
    }
}
