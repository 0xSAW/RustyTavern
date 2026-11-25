//! Core domain models and format parsers for RustyTavern.
//!
//! Mirrors SillyTavern's V1/V2/V3 character card specs, PNG `chara`/`ccv3`
//! chunk embedding, `.jsonl` chat transcripts, macro substitution, World Info
//! scanning, and prompt assembly in pure Rust.

pub mod card;
pub mod chat;
pub mod formatting;
pub mod lorebook;
pub mod macros;
pub mod png;
pub mod prompt;
pub mod rag;
pub mod tokenizer;

pub use card::{
    CardSpec, CharacterBook, CharacterBookEntry, CharacterCard, CharacterCardData,
    TavernCardEnvelope,
};
pub use chat::{ChatHeader, ChatMessage, ChatTranscript, MessageRole};
pub use formatting::{
    AdvancedFormattingConfig, ContextTemplate, InstructTemplate, ReasoningPreset, SamplerProfile,
    StoryStringParts, SysPromptPreset, collect_stop_strings, format_completion_prompt,
    post_process_reply, render_story_string, strip_reasoning_blocks,
};
pub use lorebook::{
    LorebookPosition, LorebookScanResult, WorldInfoBook, scan_lorebooks,
    scan_lorebooks_with_tokenizer,
};
pub use macros::{MacroContext, substitute_macros};
pub use prompt::{
    PromptAssemblyConfig, PromptImage, PromptMessage, assemble_prompt, assemble_prompt_with_stats,
    estimate_tokens,
};
pub use rag::{MemoryDocument, MemoryMatch, retrieve_relevant_memories};
pub use tokenizer::{
    HfTokenizerStatus, TokenCountResult, TokenizerKind, clear_hf_tokenizer,
    count_tokens_detailed, count_tokens_for, hf_tokenizer_status_list, is_hf_tokenizer_active,
    preload_hf_tokenizers_dir, register_hf_tokenizer_bytes, register_hf_tokenizer_file,
};

use thiserror::Error;

/// Domain-level validation and parsing errors.
#[derive(Debug, Error)]
pub enum DomainError {
    #[error("character name cannot be empty")]
    EmptyCharacterName,

    #[error("invalid PNG signature or corrupted chunk structure")]
    InvalidPng,

    #[error("PNG does not contain character metadata (`ccv3` or `chara` tEXt chunk)")]
    MissingCardMetadata,

    #[error("failed to decode base64 character payload: {0}")]
    InvalidBase64(#[from] base64::DecodeError),

    #[error("invalid UTF-8 in character payload: {0}")]
    InvalidUtf8(#[from] std::string::FromUtf8Error),

    #[error("JSON serialization/deserialization error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("invalid JSONL chat line {line}: {message}")]
    InvalidChatLine { line: usize, message: String },
}
