//! Core domain models and format parsers for RustyTavern.
//!
//! Implements V1/V2/V3 character card specs, PNG `chara`/`ccv3`
//! chunk embedding, `.jsonl` chat transcripts, macro substitution, World Info
//! scanning, and prompt assembly in pure Rust.

pub mod lineage;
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
pub use chat::{ChatHeader, ChatMessage, ChatTranscript, MessageRole, QuickMemoryItem};
pub use formatting::{
    AdvancedFormattingConfig, ContextTemplate, InstructTemplate, LEGACY_CONTINUE_NUDGE,
    LEGACY_GROUP_NUDGE, LEGACY_IMPERSONATION, LEGACY_MAIN_PROMPT, LEGACY_NEW_CHAT,
    LEGACY_POST_HISTORY, LEGACY_SYSPROMPT_CONTENT, LEGACY_SYSTEM_PROMPT,
    PROMPT_GUIDANCE_LEGACY, PROMPT_GUIDANCE_RUSTY, RUSTY_GUIDANCE_CONTINUE_NUDGE,
    RUSTY_GUIDANCE_GROUP_NUDGE, RUSTY_GUIDANCE_IMPERSONATION, RUSTY_GUIDANCE_MAIN_PROMPT,
    RUSTY_GUIDANCE_NEW_CHAT, RUSTY_GUIDANCE_POST_HISTORY, RUSTY_GUIDANCE_SYSTEM_PROMPT,
    ReasoningPreset, SamplerProfile, StoryStringParts, SysPromptPreset, collect_stop_strings,
    EchoProbe, format_completion_prompt, is_degenerate_reply, post_process_reply,
    render_story_string, strip_reasoning_blocks,
};
pub use lorebook::{
    ActivatedLoreEntry, DetailedLoreScan, DroppedLoreEntry, LorebookPosition, LorebookScanResult,
    LoreSource, WorldInfoBook, lore_entry_title, normalize_lore_title, scan_lorebooks,
    scan_lorebooks_detailed, shorten_lore_text,
};
pub use macros::{MacroContext, substitute_macros};
pub use lineage::{
    GgufLineage, HfModelFacts, LINEAGE_CACHE_TTL_SECS, LineageCache, LineageCacheEntry, LineageInfo,
    apply_hf_facts, hf_model_id, model_org, parse_gguf_props_json, parse_hf_model_json,
    resolve_lineage_local,
};
pub use prompt::{
    ContextTrace, LoreMode, PromptAssemblyConfig, PromptImage, PromptMessage, REPEAT_SUPPRESSION_TURNS,
    TraceDropped, TraceLoreHit, TraceRecalled, TraceSection, WIDE_SCAN_DEPTH, WIDE_TOKEN_BUDGET,
    assemble_prompt, assemble_prompt_with_stats, assemble_prompt_with_trace, estimate_tokens,
};
pub use rag::{
    MemoryDocument, MemoryMatch, RagIndex, retrieve_relevant_memories,
    retrieve_relevant_memories_cached,
};
pub use tokenizer::{TokenizerKind, count_tokens_for};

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
