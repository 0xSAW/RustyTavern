//! Model-family-aware token estimation & tokenizer abstractions.
//!
//! Maps SillyTavern's `tokenizer` selector codes (`0`, `1`, `12`, `13`, `15`, `17`, `18`, `99`)
//! to subword-calibrated segmentation rules without external native tokenizer binaries.

use serde::{Deserialize, Serialize};

/// Tokenizer families matching SillyTavern's Advanced Formatting dropdown codes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum TokenizerKind {
    /// Fast fallback heuristic (`chars / 4 + 2`).
    Estimated,
    /// GPT-2 / GPT-4 / OpenAI cl100k/o200k-style BPE segmentation.
    OpenAi,
    /// Meta Llama 3 (128k BPE).
    Llama3,
    /// Google Gemma / Gemini SentencePiece.
    Gemma,
    /// Alibaba Qwen2 / Qwen3 (151k BPE).
    Qwen,
    /// Mistral Nemo / Tekken (131k BPE).
    MistralNemo,
    /// DeepSeek V2 / V3 (129k BPE).
    DeepSeekV3,
    /// Auto-selects from the active model ID.
    #[default]
    BestMatch,
}

impl TokenizerKind {
    /// Converts a SillyTavern numeric tokenizer ID into a `TokenizerKind`.
    pub fn from_code(code: i32) -> Self {
        match code {
            0 => Self::Estimated,
            1 => Self::OpenAi,
            12 => Self::Llama3,
            13 => Self::Gemma,
            15 => Self::Qwen,
            17 => Self::MistralNemo,
            18 => Self::DeepSeekV3,
            _ => Self::BestMatch,
        }
    }

    /// Resolves `BestMatch` to a concrete model-family tokenizer from `model_id`.
    pub fn resolve(code: i32, model_id: &str) -> Self {
        let parsed = Self::from_code(code);
        if parsed != Self::BestMatch {
            return parsed;
        }
        let m = model_id.trim().to_ascii_lowercase();
        if m.contains("deepseek") {
            Self::DeepSeekV3
        } else if m.contains("qwen") {
            Self::Qwen
        } else if m.contains("gemma") || m.contains("gemini") {
            Self::Gemma
        } else if m.contains("mistral") || m.contains("mixtral") || m.contains("nemo") {
            Self::MistralNemo
        } else if m.contains("llama-3") || m.contains("llama3") {
            Self::Llama3
        } else {
            Self::OpenAi
        }
    }
}

/// Counts tokens for `text` using the selected `TokenizerKind` (plus optional `model_id` hint).
pub fn count_tokens_for(text: &str, tokenizer_code: i32, model_id: &str) -> usize {
    if text.is_empty() {
        return 0;
    }
    let kind = TokenizerKind::resolve(tokenizer_code, model_id);
    if kind == TokenizerKind::Estimated {
        return text.chars().count().div_ceil(4) + 2;
    }

    // Calibrated subword chunk size (average Latin chars per BPE token for each vocab).
    let (latin_chunk, cjk_per_token, num_chunk) = match kind {
        TokenizerKind::OpenAi => (4usize, 1usize, 3usize),
        TokenizerKind::Llama3 => (4, 1, 3),
        TokenizerKind::Gemma => (4, 2, 1),
        TokenizerKind::Qwen => (4, 2, 1),
        TokenizerKind::MistralNemo => (4, 1, 3),
        TokenizerKind::DeepSeekV3 => (4, 2, 2),
        TokenizerKind::Estimated | TokenizerKind::BestMatch => (4, 1, 3),
    };

    let mut tokens = 0usize;
    let mut chars = text.chars().peekable();

    while let Some(ch) = chars.next() {
        if ch.is_whitespace() {
            // Merge short spaces with neighboring words; count explicit newlines/runs.
            if ch == '\n' {
                tokens += 1;
            }
            while chars.peek().is_some_and(|c| *c == ' ' || *c == '\t') {
                chars.next();
            }
            continue;
        }
        if ch.is_ascii_alphabetic() || ch == '\'' {
            let mut len = 1usize;
            while chars
                .peek()
                .is_some_and(|c| c.is_ascii_alphabetic() || *c == '\'')
            {
                chars.next();
                len += 1;
            }
            tokens += if len <= latin_chunk + 2 {
                1
            } else {
                len.div_ceil(latin_chunk)
            };
        } else if ch.is_ascii_digit() {
            let mut len = 1usize;
            while chars.peek().is_some_and(|c| c.is_ascii_digit()) {
                chars.next();
                len += 1;
            }
            tokens += len.div_ceil(num_chunk);
        } else if is_cjk(ch) {
            let mut len = 1usize;
            while chars.peek().is_some_and(|c| is_cjk(*c)) {
                chars.next();
                len += 1;
            }
            tokens += len.div_ceil(cjk_per_token);
        } else {
            // Punctuation / symbols / emojis: collapse repeated identical punctuation.
            while chars.peek() == Some(&ch) {
                chars.next();
            }
            tokens += 1;
        }
    }

    tokens.max(1)
}

fn is_cjk(c: char) -> bool {
    matches!(
        c as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0x3040..=0x30FF | 0xAC00..=0xD7AF
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_model_family_from_name() {
        assert_eq!(
            TokenizerKind::resolve(99, "deepseek-chat"),
            TokenizerKind::DeepSeekV3
        );
        assert_eq!(
            TokenizerKind::resolve(99, "gemini-2.5-flash"),
            TokenizerKind::Gemma
        );
        assert_eq!(
            TokenizerKind::resolve(99, "Qwen2.5-72B-Instruct"),
            TokenizerKind::Qwen
        );
        assert_eq!(TokenizerKind::resolve(1, "deepseek-chat"), TokenizerKind::OpenAi);
    }

    #[test]
    fn counts_english_numbers_and_cjk_reasonably() {
        let en = "Hello, world! This is RustyTavern 2026.";
        let t_en = count_tokens_for(en, 99, "gpt-4o");
        assert!((7..=13).contains(&t_en), "got {t_en}");

        let cjk = "こんにちは世界";
        let t_gemma = count_tokens_for(cjk, 13, "");
        let t_llama = count_tokens_for(cjk, 12, "");
        assert!(t_gemma <= t_llama);
        assert_eq!(count_tokens_for("", 99, "gpt-4o"), 0);
    }
}
