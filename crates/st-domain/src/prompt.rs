//! Prompt assembly pipeline combining system instructions, World Info,
//! character definition, chat history, and post-history instructions.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use std::collections::HashSet;

use crate::lorebook::{
    ActivatedLoreEntry, BookWindow, DetailedLoreScan, LoreSource, blocked, lore_entry_title,
    repeat_key, scan_story, whole_words,
};
use crate::{
    AdvancedFormattingConfig, CharacterBook, CharacterCard, ChatTranscript, MacroContext,
    MemoryDocument, MessageRole, StoryStringParts, count_tokens_for, render_story_string,
    retrieve_relevant_memories_cached, strip_reasoning_blocks, substitute_macros,
};

/// Base64 image attachment carried alongside a prompt message for Vision LLMs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PromptImage {
    pub mime_type: String,
    pub base64_data: String,
}

/// A single role-tagged message ready for Chat Completion LLM connectors.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PromptMessage {
    pub role: MessageRole,
    pub content: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<PromptImage>,
}

/// Parameters controlling prompt assembly and context window budgeting.
#[derive(Debug, Clone)]
pub struct PromptAssemblyConfig {
    pub system_prompt: String,
    pub user_name: String,
    pub persona_description: String,
    pub model_name: String,
    pub max_context_tokens: usize,
    pub max_response_tokens: usize,
    pub lorebook_budget_tokens: usize,
    pub lorebook_scan_depth: usize,
    pub lorebook_recursive: bool,
    pub group_chat: bool,
    pub formatting: Option<AdvancedFormattingConfig>,
    /// Lorebook retrieval mode; `faithful` reproduces the pre-hybrid behaviour exactly.
    pub lore_mode: LoreMode,
    /// Maximum number of semantic-only entries added per prompt (hybrid modes).
    pub semantic_cap: usize,
    /// Minimum cosine similarity for a semantic candidate to be injected.
    pub semantic_min_score: f32,
    /// Force first-sentence shortening for entries injected again within the repeat window.
    /// Hybrid modes enable this implicitly; `faithful` leaves it off so output stays unchanged.
    pub shorten_repeats: bool,
}

impl Default for PromptAssemblyConfig {
    fn default() -> Self {
        Self {
            system_prompt: crate::RUSTY_GUIDANCE_SYSTEM_PROMPT.to_string(),
            user_name: "User".to_string(),
            persona_description: String::new(),
            model_name: String::new(),
            max_context_tokens: 4096,
            max_response_tokens: 512,
            lorebook_budget_tokens: 800,
            lorebook_scan_depth: 6,
            lorebook_recursive: true,
            group_chat: false,
            formatting: None,
            lore_mode: LoreMode::Faithful,
            semantic_cap: 3,
            semantic_min_score: 0.35,
            shorten_repeats: false,
        }
    }
}

/// Lorebook retrieval mode. `Faithful` keeps the authored keyword path byte-for-byte;
/// the hybrid modes add semantic recall on top of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoreMode {
    /// Keyword/constant/recursive scan only — identical to the pre-hybrid behaviour.
    #[default]
    Faithful,
    /// Keyword pass first, then semantic recall of the remaining entries (cap-limited).
    Balanced,
    /// Balanced with a deeper scan window and a larger lorebook budget.
    Wide,
}

impl LoreMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Faithful => "faithful",
            Self::Balanced => "balanced",
            Self::Wide => "wide",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "faithful" => Some(Self::Faithful),
            "balanced" => Some(Self::Balanced),
            "wide" => Some(Self::Wide),
            _ => None,
        }
    }

    pub fn is_hybrid(self) -> bool {
        !matches!(self, Self::Faithful)
    }
}

/// Scan depth used by [`LoreMode::Wide`] (never lowers a larger configured value).
pub const WIDE_SCAN_DEPTH: usize = 12;
/// Lorebook token budget used by [`LoreMode::Wide`] (never lowers a larger configured value).
pub const WIDE_TOKEN_BUDGET: usize = 1200;
/// How many recent assistant turns are consulted when suppressing repeated lore.
pub const REPEAT_SUPPRESSION_TURNS: usize = 4;
/// Maximum entries kept in a persisted trace (bounds the message payload).
const TRACE_LORE_LIMIT: usize = 64;
const TRACE_DROPPED_LIMIT: usize = 64;
const TRACE_RECALLED_LIMIT: usize = 16;
const TRACE_TITLE_CHARS: usize = 120;

/// One prompt section and its token cost.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct TraceSection {
    pub id: String,
    pub tokens: usize,
}

/// One lorebook entry that was injected, with where it came from and what it cost.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct TraceLoreHit {
    pub book: String,
    pub entry_uid: i64,
    pub title: String,
    /// `keyword` | `constant` | `recursive` | `semantic` | `canon`
    pub source: String,
    /// `before_char` | `after_char` | `post_history`
    pub position: String,
    pub tokens: usize,
    pub shortened: bool,
}

/// A matching entry that did not fit the budget.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct TraceDropped {
    pub book: String,
    pub title: String,
    pub tokens: usize,
    pub reason: String,
}

/// A semantic candidate that was scored during the hybrid pass.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct TraceRecalled {
    pub title: String,
    pub score: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TraceBook {
    pub book: String,
    pub budget_tokens: usize,
    pub used_tokens: usize,
    pub scan_depth: usize,
    pub recursive: bool,
    pub budget_source: String,
    pub depth_source: String,
    pub recursion_source: String,
}

/// Machine-readable description of what the last assembly actually did.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct ContextTrace {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub books: Vec<TraceBook>,
    pub mode: String,
    pub budget_tokens: usize,
    pub used_tokens: usize,
    /// Total tokens of the assembled prompt for this generation.
    #[serde(default)]
    pub prompt_tokens: usize,
    /// Tokens spent on the chat-history section alone.
    #[serde(default)]
    pub history_tokens: usize,
    #[serde(default)]
    pub sections: Vec<TraceSection>,
    #[serde(default)]
    pub lore: Vec<TraceLoreHit>,
    #[serde(default)]
    pub dropped: Vec<TraceDropped>,
    /// Keyword-matched, branch-eligible canon events that did not fit.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub canon_dropped: Vec<TraceDropped>,
    #[serde(default)]
    pub recalled: Vec<TraceRecalled>,
}

fn truncate_title(title: &str) -> String {
    let trimmed = title.trim();
    if trimmed.chars().count() <= TRACE_TITLE_CHARS {
        return trimmed.to_string();
    }
    let cut: String = trimmed.chars().take(TRACE_TITLE_CHARS).collect();
    format!("{}…", cut.trim_end())
}

/// Fast UTF-8 character-based token estimator (~3.5 chars per token, matching common LLM averages).
pub fn estimate_tokens(text: &str) -> usize {
    let chars = text.chars().count();
    if chars == 0 { 0 } else { chars.div_ceil(4) + 2 }
}

/// Normalized lorebook identity: trimmed, case-insensitive, empty names dropped.
fn book_identity(name: Option<&str>) -> Option<String> {
    name.map(|n| n.trim().to_lowercase())
        .filter(|n| !n.is_empty())
}

/// Whether two books carry the same enabled entries (content + keys), ignoring ordering.
fn books_have_same_entries(a: &CharacterBook, b: &CharacterBook) -> bool {
    if a.entries.len() != b.entries.len() {
        return false;
    }
    let fingerprint = |book: &CharacterBook| {
        let mut rows: Vec<(String, Vec<String>, bool)> = book
            .entries
            .iter()
            .map(|e| (e.content.trim().to_string(), e.keys.clone(), e.enabled))
            .collect();
        rows.sort();
        rows
    };
    fingerprint(a) == fingerprint(b)
}

/// True when a character's embedded book is also present as one of the active worlds, so
/// scanning both would inject every entry twice. This happens when the card declares the link
/// through `extensions["world"]`, or when an active world carries the same book name (trimmed,
/// case-insensitive) *and* the same entries — same-named books with different content are kept.
fn card_book_is_active_world(
    card: &CharacterCard,
    card_book: &CharacterBook,
    extra_books: &[&CharacterBook],
) -> bool {
    let linked = card
        .data
        .extensions
        .get("world")
        .and_then(|v| v.as_str())
        .and_then(|s| book_identity(Some(s)));
    let card_name = book_identity(card_book.name.as_deref());

    extra_books.iter().any(|world| {
        let Some(world_name) = book_identity(world.name.as_deref()) else {
            return false;
        };
        if linked.as_deref() == Some(world_name.as_str()) {
            return true;
        }
        card_name.as_deref() == Some(world_name.as_str())
            && books_have_same_entries(card_book, world)
    })
}

/// Assembles a budgeted prompt from the character card, optional extra lorebooks,
/// Advanced Text Formatting templates, and the current chat transcript.
pub fn assemble_prompt(
    card: &CharacterCard,
    extra_books: &[&CharacterBook],
    transcript: &ChatTranscript,
    cfg: &PromptAssemblyConfig,
) -> Vec<PromptMessage> {
    assemble_prompt_with_stats(card, extra_books, transcript, cfg).0
}

/// Returns the assembled prompt plus per-identifier token counts for UI prompt tables.
pub fn assemble_prompt_with_stats(
    card: &CharacterCard,
    extra_books: &[&CharacterBook],
    transcript: &ChatTranscript,
    cfg: &PromptAssemblyConfig,
) -> (Vec<PromptMessage>, BTreeMap<String, usize>) {
    let (messages, entry_tokens, _trace) =
        assemble_prompt_inner(card, extra_books, transcript, cfg, None);
    (messages, entry_tokens)
}

/// Returns the assembled prompt, the per-identifier token counts and a provenance trace of
/// every lorebook decision (mode, budget, injected/dropped/recalled entries, section costs).
pub fn assemble_prompt_with_trace(
    card: &CharacterCard,
    extra_books: &[&CharacterBook],
    transcript: &ChatTranscript,
    cfg: &PromptAssemblyConfig,
) -> (Vec<PromptMessage>, BTreeMap<String, usize>, ContextTrace) {
    assemble_prompt_inner(card, extra_books, transcript, cfg, None)
}

fn assemble_prompt_inner(
    card: &CharacterCard,
    extra_books: &[&CharacterBook],
    transcript: &ChatTranscript,
    cfg: &PromptAssemblyConfig,
    context_cap: Option<usize>,
) -> (Vec<PromptMessage>, BTreeMap<String, usize>, ContextTrace) {
    let macro_ctx = MacroContext::from_card(card, &cfg.user_name, &cfg.persona_description);
    let expand = |raw: &str| substitute_macros(raw, &macro_ctx);
    let mut entry_tokens: BTreeMap<String, usize> = BTreeMap::new();
    let tokenizer_code = cfg.formatting.as_ref().map(|f| f.tokenizer).unwrap_or(99);
    let count_tok = |s: &str| count_tokens_for(s, tokenizer_code, &cfg.model_name);

    let mut books: Vec<&CharacterBook> = Vec::new();
    if !transcript.is_char_lorebook_disabled()
        && let Some(book) = &card.data.character_book
        && !card_book_is_active_world(card, book, extra_books)
    {
        books.push(book);
    }
    let embedded_count = books.len();
    books.extend_from_slice(extra_books);

    let active_messages: Vec<&crate::ChatMessage> = transcript
        .messages
        .iter()
        .filter(|m| !m.is_hidden())
        .collect();
    let book_names: Vec<String> = books
        .iter()
        .enumerate()
        .map(|(idx, book)| book_display_name(book, idx))
        .collect();

    let scan_depth = if cfg.lore_mode == LoreMode::Wide {
        cfg.lorebook_scan_depth.max(WIDE_SCAN_DEPTH)
    } else {
        cfg.lorebook_scan_depth
    };
    let default_budget = if cfg.lore_mode == LoreMode::Wide {
        cfg.lorebook_budget_tokens.max(WIDE_TOKEN_BUDGET)
    } else {
        cfg.lorebook_budget_tokens
    };
    let deepest = if cfg.group_chat {
        scan_depth
    } else {
        books
            .iter()
            .skip(embedded_count)
            .filter_map(|b| b.scan_depth)
            .fold(scan_depth, |max, n| max.max(n as usize))
    };
    let texts: Vec<_> = active_messages[active_messages.len().saturating_sub(deepest)..]
        .iter()
        .map(|m| m.mes.as_str())
        .collect();
    let recent = |depth| &texts[texts.len().saturating_sub(depth)..];
    let recent_texts = recent(scan_depth);
    let count_lore = |text: &str| count_tok(&expand(text));
    let mut book_trace = Vec::new();
    let mut windows = Vec::new();
    if !cfg.group_chat {
        let source = |explicit, wide| {
            if explicit {
                "Book"
            } else if wide {
                "Wide"
            } else {
                "Library"
            }
            .to_string()
        };
        for (idx, (book, name)) in books.iter().zip(&book_names).enumerate() {
            let overrides = (idx >= embedded_count).then_some(book);
            let limit = overrides.and_then(|b| b.token_budget).filter(|&n| n > 0);
            let depth = overrides.and_then(|b| b.scan_depth).filter(|&n| n > 0);
            let recursion = overrides.and_then(|b| b.recursive_scanning);
            let recursive = recursion.unwrap_or(cfg.lorebook_recursive);
            let budget = limit.map_or(default_budget, |n| n as usize);
            let depth_value = depth.map_or(scan_depth, |n| n as usize);
            windows.push(BookWindow {
                texts: recent(depth_value),
                count: &count_lore,
                budget,
                recursive,
                has_budget_override: limit.is_some(),
            });
            book_trace.push(TraceBook {
                book: name.clone(),
                budget_tokens: budget,
                used_tokens: 0,
                scan_depth: depth_value,
                recursive,
                budget_source: source(
                    limit.is_some(),
                    default_budget != cfg.lorebook_budget_tokens,
                ),
                depth_source: source(depth.is_some(), scan_depth != cfg.lorebook_scan_depth),
                recursion_source: source(recursion.is_some(), false),
            });
        }
    }
    let total = if windows.is_empty() {
        default_budget
    } else if windows.iter().any(|w| w.budget == 0) {
        0
    } else {
        windows
            .iter()
            .fold(0usize, |sum, w| sum.saturating_add(w.budget))
    };
    let lore_budget = match context_cap {
        Some(cap) if total == 0 => cap,
        Some(cap) => cap.min(total),
        None => total,
    };

    // Entries injected in the last few turns are re-injected as a one-line summary instead of
    // their full text. Opt-in for faithful mode so its output stays byte-identical.
    let shorten_repeats = cfg.shorten_repeats || cfg.lore_mode.is_hybrid();
    let recent_titles: HashSet<String> = if shorten_repeats {
        recently_injected_titles(transcript, REPEAT_SUPPRESSION_TURNS)
    } else {
        HashSet::new()
    };

    let flags: HashSet<String> = transcript
        .header
        .chat_metadata
        .get("rt_story_flags")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str())
        .map(|s| s.trim().to_lowercase())
        .collect();
    let mut lore = scan_story(
        &windows,
        &books,
        recent_texts,
        lore_budget,
        cfg.lorebook_recursive,
        &recent_titles,
        shorten_repeats,
        &flags,
    );
    let mut recalled: Vec<TraceRecalled> = Vec::new();
    if cfg.lore_mode.is_hybrid() {
        apply_semantic_recall(
            &windows,
            &books,
            recent_texts,
            &expand,
            cfg,
            &mut lore,
            &mut recalled,
            &flags,
        );
    }

    if context_cap == Some(0) {
        for hit in lore.activated.drain(..) {
            lore.dropped.push(crate::lorebook::DroppedLoreEntry {
                book_index: hit.book_index,
                title: hit.title,
                tokens: hit.tokens,
                reason: "context budget".into(),
            });
        }
        lore.used_tokens = 0;
    }
    if context_cap.is_some() {
        for drop in &mut lore.dropped {
            if drop.reason == "budget" {
                drop.reason = "context budget".into();
            }
        }
    }
    for hit in &lore.activated {
        if let Some(book) = book_trace.get_mut(hit.book_index) {
            book.used_tokens += hit.tokens;
        }
    }
    let is_text_completion = cfg
        .formatting
        .as_ref()
        .is_some_and(|f| f.use_text_completion);

    let wi_before = lore
        .activated
        .iter()
        .filter(|e| e.position == crate::LorebookPosition::BeforeChar)
        .map(|e| expand(&e.text))
        .collect::<Vec<_>>()
        .join("\n\n");
    let wi_after = lore
        .activated
        .iter()
        .filter(|e| e.position == crate::LorebookPosition::AfterChar)
        .map(|e| expand(&e.text))
        .collect::<Vec<_>>()
        .join("\n\n");
    let desc = expand(&card.data.description);
    let pers = expand(&card.data.personality);
    let scen = expand(&card.data.scenario);
    let persona_desc = expand(&cfg.persona_description);
    let mes_examples = expand(&card.data.mes_example);

    let resolve_marker_text = |id: &str| -> String {
        match id {
            "worldInfoBefore" => wi_before.clone(),
            "worldInfoAfter" => wi_after.clone(),
            "charDescription" => {
                if desc.trim().is_empty() {
                    String::new()
                } else {
                    format!("[{}'s Description]\n{}", card.data.name, desc)
                }
            }
            "charPersonality" => {
                if pers.trim().is_empty() {
                    String::new()
                } else {
                    format!("[{}'s Personality]\n{}", card.data.name, pers)
                }
            }
            "scenario" => {
                if scen.trim().is_empty() {
                    String::new()
                } else {
                    format!("[Scenario]\n{}", scen)
                }
            }
            "personaDescription" => {
                if persona_desc.trim().is_empty() {
                    String::new()
                } else {
                    format!("[{}'s Persona]\n{}", cfg.user_name, persona_desc)
                }
            }
            "dialogueExamples" => {
                if mes_examples.trim().is_empty() {
                    String::new()
                } else {
                    format!("[Example Dialogue]\n{}", mes_examples)
                }
            }
            _ => String::new(),
        }
    };

    let parse_role = |r: &str| -> MessageRole {
        match r.trim().to_ascii_lowercase().as_str() {
            "user" => MessageRole::User,
            "assistant" => MessageRole::Assistant,
            _ => MessageRole::System,
        }
    };

    let has_marker_layout = cfg
        .formatting
        .as_ref()
        .is_some_and(|f| !is_text_completion && f.chat_prompts.iter().any(|p| p.marker));

    let mut pre_history_msgs: Vec<PromptMessage> = Vec::new();
    let mut post_history_msgs: Vec<PromptMessage> = Vec::new();
    let mut in_chat_injections: Vec<(usize, PromptMessage)> = Vec::new();
    let mut marker_history_enabled = true;

    if has_marker_layout && let Some(fmt) = &cfg.formatting {
        for p in &fmt.chat_prompts {
            if p.identifier == "chatHistory" {
                marker_history_enabled = p.enabled;
                continue;
            }
            let resolved = if p.marker {
                resolve_marker_text(&p.identifier)
            } else if p.identifier == "main" && !card.data.system_prompt.trim().is_empty() {
                expand(&card.data.system_prompt)
            } else if p.identifier == "jailbreak"
                && !card.data.post_history_instructions.trim().is_empty()
            {
                expand(&card.data.post_history_instructions)
            } else {
                expand(&p.content)
            };
            let tok = if p.enabled && !resolved.trim().is_empty() {
                count_tok(&resolved)
            } else {
                0
            };
            entry_tokens.insert(p.identifier.clone(), tok);

            if !p.enabled || resolved.trim().is_empty() {
                continue;
            }
            let msg = PromptMessage {
                role: parse_role(&p.role),
                content: resolved,
                images: Vec::new(),
            };
            if p.injection_position == 1 {
                in_chat_injections.push((p.injection_depth.max(0) as usize, msg));
            } else if p.post_history {
                post_history_msgs.push(msg);
            } else {
                pre_history_msgs.push(msg);
            }
        }
    } else {
        let chat_pre_prompts = cfg
            .formatting
            .as_ref()
            .filter(|f| !f.use_text_completion)
            .map(|f| {
                f.chat_prompts
                    .iter()
                    .filter(|p| p.enabled && !p.post_history && !p.content.trim().is_empty())
                    .map(|p| {
                        let expanded = expand(p.content.trim());
                        entry_tokens.insert(p.identifier.clone(), count_tok(&expanded));
                        expanded
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n")
            })
            .unwrap_or_default();

        let chat_post_prompts = cfg
            .formatting
            .as_ref()
            .filter(|f| !f.use_text_completion)
            .map(|f| {
                f.chat_prompts
                    .iter()
                    .filter(|p| p.enabled && p.post_history && !p.content.trim().is_empty())
                    .map(|p| {
                        let expanded = expand(p.content.trim());
                        entry_tokens.insert(p.identifier.clone(), count_tok(&expanded));
                        expanded
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n")
            })
            .unwrap_or_default();

        let active_sys_raw = if !card.data.system_prompt.trim().is_empty() {
            card.data.system_prompt.as_str()
        } else if !is_text_completion && !chat_pre_prompts.trim().is_empty() {
            chat_pre_prompts.as_str()
        } else if let Some(fmt) = &cfg.formatting
            && is_text_completion
            && fmt.sysprompt_enabled
            && !fmt.sysprompt.content.trim().is_empty()
        {
            fmt.sysprompt.content.as_str()
        } else {
            cfg.system_prompt.as_str()
        };
        let effective_sys = expand(active_sys_raw);
        if !card.data.system_prompt.trim().is_empty()
            || is_text_completion
            || chat_pre_prompts.trim().is_empty()
        {
            entry_tokens.insert("main".to_string(), count_tok(&effective_sys));
        }
        for marker_id in [
            "worldInfoBefore",
            "charDescription",
            "charPersonality",
            "scenario",
            "worldInfoAfter",
            "personaDescription",
            "dialogueExamples",
        ] {
            let txt = resolve_marker_text(marker_id);
            entry_tokens.insert(marker_id.to_string(), count_tok(&txt));
        }

        let system_content = if let Some(fmt) = &cfg.formatting
            && fmt.use_text_completion
        {
            let rendered = render_story_string(
                &fmt.context.story_string,
                &StoryStringParts {
                    system: effective_sys.trim(),
                    wi_before: wi_before.trim(),
                    description: desc.trim(),
                    personality: pers.trim(),
                    scenario: scen.trim(),
                    wi_after: wi_after.trim(),
                    persona: persona_desc.trim(),
                    mes_examples: mes_examples.trim(),
                    char_name: &card.data.name,
                    user_name: &cfg.user_name,
                    ..Default::default()
                },
            );
            if !mes_examples.trim().is_empty()
                && !fmt.context.story_string.contains("{{mesExamples")
                && !fmt.instruct.skip_examples
            {
                format!("{rendered}\n\n[Example Dialogue]\n{mes_examples}")
            } else {
                rendered
            }
        } else {
            let mut system_sections: Vec<String> = Vec::new();
            if !effective_sys.trim().is_empty() {
                system_sections.push(effective_sys);
            }
            for marker_id in [
                "worldInfoBefore",
                "charDescription",
                "charPersonality",
                "scenario",
                "worldInfoAfter",
                "personaDescription",
                "dialogueExamples",
            ] {
                let txt = resolve_marker_text(marker_id);
                if !txt.trim().is_empty() {
                    system_sections.push(txt);
                }
            }
            system_sections.join("\n\n")
        };

        if !system_content.trim().is_empty() {
            if let Some(fmt) = &cfg.formatting
                && fmt.use_text_completion
                && fmt.context.story_string_position == 1
            {
                let role = match fmt.context.story_string_role {
                    1 => MessageRole::User,
                    2 => MessageRole::Assistant,
                    _ => MessageRole::System,
                };
                in_chat_injections.push((
                    fmt.context.story_string_depth.max(0) as usize,
                    PromptMessage {
                        role,
                        content: system_content,
                        images: Vec::new(),
                    },
                ));
            } else {
                pre_history_msgs.push(PromptMessage {
                    role: MessageRole::System,
                    content: system_content,
                    images: Vec::new(),
                });
            }
        }

        let post_history_raw = if !card.data.post_history_instructions.trim().is_empty() {
            card.data.post_history_instructions.as_str()
        } else if !is_text_completion && !chat_post_prompts.trim().is_empty() {
            chat_post_prompts.as_str()
        } else if let Some(fmt) = &cfg.formatting
            && fmt.sysprompt_enabled
        {
            fmt.sysprompt.post_history.as_str()
        } else {
            ""
        };
        let post_history = expand(post_history_raw);
        if !post_history.trim().is_empty() {
            if !entry_tokens.contains_key("jailbreak") {
                entry_tokens.insert("jailbreak".to_string(), count_tok(&post_history));
            }
            post_history_msgs.push(PromptMessage {
                role: MessageRole::System,
                content: post_history,
                images: Vec::new(),
            });
        }
    }

    // A prompt that ends on the user's own line invites the model to continue the transcript
    // (echoing `System:` / `### Instruction` framing) instead of writing a reply. Cards with no
    // post-history instruction and layouts without a `jailbreak` prompt fall back to the
    // formatting profile's Response Anchor so an instruction block is always the last thing seen.
    let anchor_configured = !card.data.post_history_instructions.trim().is_empty()
        || cfg
            .formatting
            .as_ref()
            .is_some_and(|f| f.chat_prompts.iter().any(|p| p.identifier == "jailbreak"));
    if post_history_msgs.is_empty()
        && !anchor_configured
        && let Some(fmt) = &cfg.formatting
        && fmt.sysprompt_enabled
    {
        let fallback = expand(fmt.sysprompt.post_history.trim());
        if !fallback.trim().is_empty() {
            entry_tokens
                .entry("jailbreak".to_string())
                .or_insert_with(|| count_tok(&fallback));
            post_history_msgs.push(PromptMessage {
                role: MessageRole::System,
                content: fallback,
                images: Vec::new(),
            });
        }
    }

    if let Some(fmt) = &cfg.formatting {
        let style = fmt.style_instruction();
        if !style.is_empty() {
            let content = format!("[Narrative style] {}", expand(style));
            entry_tokens.insert("narrativeStyle".into(), count_tok(&content));
            pre_history_msgs.push(PromptMessage {
                role: MessageRole::System,
                content,
                images: Vec::new(),
            });
        }
    }

    if let Some(fmt) = &cfg.formatting {
        let mut rules = Vec::new();
        if fmt.anti_parrot {
            rules.push("Respond to the implication of the last turn. Skip recapping its actions or paraphrasing its dialogue. Quote only a fragment when its wording matters. Let the character make one specific choice or reveal a consequence, leaving the user's next move, thoughts and emotions open.");
        }
        if fmt.anti_slop {
            rules.push("Keep the character's diction and the scene's pace. Show tension through a concrete detail that changes what someone does. Cut stock gestures, decorative comparisons and explanations of emotions already clear from dialogue. If a beat adds nothing, omit it instead of dressing it in synonyms. Quiet moments can stay quiet.");
            let mut openings = std::collections::HashSet::new();
            if transcript
                .messages
                .iter()
                .rev()
                .filter(|m| !m.is_hidden() && m.role() == MessageRole::Assistant)
                .take(4)
                .map(|m| {
                    m.mes
                        .split_whitespace()
                        .take(4)
                        .collect::<Vec<_>>()
                        .join(" ")
                        .to_lowercase()
                })
                .any(|line| line.split_whitespace().count() == 4 && !openings.insert(line))
            {
                rules.push("Recent replies repeat an opening. Start at a different point in the scene, with dialogue or a change in the surroundings.");
            }
        }
        if !rules.is_empty() {
            let content = rules.join("\n");
            entry_tokens.insert("prose".into(), count_tok(&content));
            pre_history_msgs.push(PromptMessage {
                role: MessageRole::System,
                content,
                images: Vec::new(),
            });
        }
    }

    let mut quick_memories = transcript.quick_memories();
    quick_memories.retain(|note| {
        note.private_to()
            .is_none_or(|speaker| speaker == card.data.name.trim())
    });
    if !quick_memories.is_empty() {
        let lines: Vec<String> = quick_memories
            .into_iter()
            .map(|m| format!("- {}", expand(&m.text)))
            .collect();
        let content = format!(
            "[Priority Quick-Memories — Critical Narrative Facts]\n{}",
            lines.join("\n")
        );
        let qm_tok = count_tok(&content);
        entry_tokens.insert("quickMemories".to_string(), qm_tok);
        entry_tokens.insert("pinnedMemories".to_string(), qm_tok);
        // Place right before any post-history Response Anchor so the AI prioritizes them on every reply.
        post_history_msgs.insert(
            0,
            PromptMessage {
                role: MessageRole::System,
                content,
                images: Vec::new(),
            },
        );
    }

    let summary_text = transcript.summary().trim();
    if !summary_text.is_empty() {
        let expanded_summary = expand(summary_text);
        let content = format!("[Memory / Story Summary]\n{expanded_summary}");
        entry_tokens.insert("chatSummary".to_string(), count_tok(&content));
        pre_history_msgs.push(PromptMessage {
            role: MessageRole::System,
            content,
            images: Vec::new(),
        });
    }

    let fixed_tokens: usize = pre_history_msgs
        .iter()
        .chain(post_history_msgs.iter())
        .chain(in_chat_injections.iter().map(|(_, m)| m))
        .map(|m| count_tok(&m.content))
        .sum();

    let token_pad = cfg
        .formatting
        .as_ref()
        .map(|f| f.token_padding.max(0) as usize)
        .unwrap_or(0);

    let mut available_budget = cfg
        .max_context_tokens
        .saturating_sub(cfg.max_response_tokens)
        .saturating_sub(token_pad)
        .saturating_sub(fixed_tokens);

    // Canon is branch-filtered in storage. Only current scene text can trigger it.
    let mut canon_hits = Vec::new();
    // Canon uses Library's allowance. A small book override must not shrink it.
    let canon_limit = if lore_budget == 0 || default_budget == 0 {
        0
    } else {
        lore_budget.max(default_budget)
    };
    let mut canon_spent = 0;
    let mut canon_dropped = Vec::new();
    if let Some(events) = transcript
        .header
        .chat_metadata
        .get("rt_live_canon")
        .and_then(|v| v.as_array())
    {
        let scene = recent_texts.join("\n");
        let reserve = active_messages.last().map_or(0, |m| count_tok(&m.mes));
        for event in events.iter().rev() {
            if event["point"]
                .as_u64()
                .is_some_and(|p| p >= transcript.messages.len() as u64)
            {
                continue;
            }
            let Some(keys) = event["keywords"].as_array() else {
                continue;
            };
            let matches = keys
                .iter()
                .filter_map(|k| k.as_str())
                .filter(|k| crate::lorebook::key_matches(k, &scene, false, true))
                .collect::<Vec<_>>();
            if matches.is_empty() {
                continue;
            }
            let title = event["title"].as_str().unwrap_or_default();
            let content = format!(
                "[Story event · {title}]\n{}",
                event["description"].as_str().unwrap_or_default()
            );
            let tokens = count_tok(&content);
            let match_info = format!("{} · Message {}", matches.join(", "), event["origin"]);
            let reason = if tokens > available_budget.saturating_sub(reserve) {
                Some("context budget")
            } else if (canon_limit > 0 && lore.used_tokens + tokens > canon_limit)
                || (default_budget > 0 && canon_spent + tokens > default_budget)
            {
                Some("lore budget")
            } else {
                None
            };
            if let Some(reason) = reason {
                if canon_dropped.len() < TRACE_DROPPED_LIMIT {
                    canon_dropped.push(TraceDropped {
                        book: match_info,
                        title: truncate_title(title),
                        tokens,
                        reason: reason.into(),
                    });
                }
                continue;
            }
            available_budget -= tokens;
            lore.used_tokens += tokens;
            canon_spent += tokens;
            lore.budget_tokens = canon_limit;
            *entry_tokens.entry("canonEvents".into()).or_default() += tokens;
            post_history_msgs.insert(
                0,
                PromptMessage {
                    role: MessageRole::System,
                    content,
                    images: vec![],
                },
            );
            canon_hits.push(TraceLoreHit {
                book: match_info,
                title: title.into(),
                source: "canon".into(),
                position: "post_history".into(),
                tokens,
                ..Default::default()
            });
        }
    }
    let mut history_msgs: Vec<PromptMessage> = Vec::new();
    let rag = cfg.formatting.as_ref().filter(|f| f.rag_enabled);
    let mut overflow_docs: Vec<MemoryDocument> = Vec::new();
    let mut overflow = false;
    let mut used_history_tokens = 0usize;

    let include_reasoning = cfg
        .formatting
        .as_ref()
        .is_some_and(|f| f.reasoning_add_to_prompts);
    let rsn_pre = cfg
        .formatting
        .as_ref()
        .map(|f| f.reasoning.prefix.as_str())
        .unwrap_or("");
    let rsn_suf = cfg
        .formatting
        .as_ref()
        .map(|f| f.reasoning.suffix.as_str())
        .unwrap_or("");

    if marker_history_enabled {
        for (rev_idx, msg) in transcript.messages.iter().rev().enumerate() {
            if msg.is_hidden() {
                continue;
            }
            if overflow && rag.is_none() {
                break;
            }
            let mut content = expand(&msg.mes);
            if msg.role() == MessageRole::Assistant && !include_reasoning {
                content = strip_reasoning_blocks(&content, rsn_pre, rsn_suf);
            }
            let cost = count_tok(&content);
            if overflow
                || (used_history_tokens + cost > available_budget && !history_msgs.is_empty())
            {
                overflow = true;
                if rag.is_some() && !content.trim().is_empty() {
                    overflow_docs.push(MemoryDocument {
                        id: format!("hist_{rev_idx}"),
                        label: msg.name.clone(),
                        text: format!("{}: {}", msg.name, content),
                    });
                }
                continue;
            }
            used_history_tokens += cost;
            let images = extract_message_images(msg);
            history_msgs.push(PromptMessage {
                role: msg.role(),
                content,
                images,
            });
        }
        history_msgs.reverse();
    }
    entry_tokens.insert("chatHistory".to_string(), used_history_tokens);

    // Lore is already selected by the scanner and its optional semantic pass.
    // Query only visible, overflowed dialogue so disabled or gated lore stays out.
    if let Some(fmt) = rag
        && !overflow_docs.is_empty()
    {
        let query = history_msgs
            .iter()
            .rev()
            .take(4)
            .map(|m| m.content.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let hits = retrieve_relevant_memories_cached(
            &overflow_docs,
            &query,
            fmt.rag_top_k.min(12),
            fmt.rag_min_score,
        );
        let mut memory = String::from("[Recalled Memory]");
        let mut cost = 0;
        let mut remove = 0;
        let mut kept_cost = used_history_tokens;
        for hit in hits {
            let candidate = format!("{memory}\n- {}", hit.text);
            let tokens = count_tok(&candidate);
            if tokens > available_budget / 5 {
                continue;
            }
            let mut n = remove;
            let mut kept = kept_cost;
            // Never evict the two most recent turns for a memory.
            while kept + tokens > available_budget && n + 2 < history_msgs.len() {
                kept = kept.saturating_sub(count_tok(&history_msgs[n].content));
                n += 1;
            }
            if kept + tokens <= available_budget {
                memory = candidate;
                cost = tokens;
                remove = n;
                kept_cost = kept;
            }
        }
        if cost > 0 {
            history_msgs.drain(..remove);
            used_history_tokens = kept_cost;
            entry_tokens.insert("chatHistory".into(), kept_cost);
            entry_tokens.insert("ragMemory".into(), cost);
            pre_history_msgs.push(PromptMessage {
                role: MessageRole::System,
                content: memory,
                images: Vec::new(),
            });
        }
    }

    for (depth, msg) in in_chat_injections {
        let insert_idx = history_msgs.len().saturating_sub(depth);
        history_msgs.insert(insert_idx, msg);
    }

    let mut prompt =
        Vec::with_capacity(pre_history_msgs.len() + history_msgs.len() + post_history_msgs.len());
    prompt.extend(pre_history_msgs);
    prompt.extend(history_msgs);
    prompt.extend(post_history_msgs);

    let should_squash = cfg
        .formatting
        .as_ref()
        .is_some_and(|f| !is_text_completion && f.chat_settings.squash_system_messages);
    if should_squash && prompt.len() > 1 {
        let mut squashed: Vec<PromptMessage> = Vec::with_capacity(prompt.len());
        for m in prompt {
            if m.role == MessageRole::System
                && let Some(prev) = squashed.last_mut()
                && prev.role == MessageRole::System
            {
                if !prev.content.is_empty() && !m.content.is_empty() {
                    prev.content.push_str("\n\n");
                }
                prev.content.push_str(&m.content);
                continue;
            }
            squashed.push(m);
        }
        prompt = squashed;
    }

    let mut trace = build_context_trace(cfg, &lore, &book_names, recalled, &entry_tokens);
    trace.books = book_trace;
    trace.lore.extend(canon_hits);
    trace.canon_dropped = canon_dropped;
    trace.prompt_tokens = prompt.iter().map(|m| count_tok(&m.content)).sum();
    trace.history_tokens = used_history_tokens;
    // Measure after macro expansion and formatting. Retry locally only if lore
    // crowds out the latest message, then fall back to the fixed prompt alone.
    let capacity = cfg
        .max_context_tokens
        .saturating_sub(cfg.max_response_tokens)
        .saturating_sub(token_pad);
    if !cfg.group_chat && !lore.activated.is_empty() && trace.prompt_tokens > capacity {
        let excess = trace.prompt_tokens - capacity;
        let cap = if context_cap.is_some() {
            0
        } else {
            lore.used_tokens
                .saturating_sub(canon_spent)
                .saturating_sub(excess)
        };
        return assemble_prompt_inner(card, extra_books, transcript, cfg, Some(cap));
    }
    (prompt, entry_tokens, trace)
}

/// Human-readable book name used in traces (`book N` when the book has no name).
fn book_display_name(book: &CharacterBook, index: usize) -> String {
    book.name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("book {}", index + 1))
}

/// Collects the normalized titles of lore entries injected in the last `turns` assistant
/// messages, reading each message's persisted `context_trace` (or the per-swipe entry in
/// `context_traces`). Missing or malformed traces are skipped.
fn recently_injected_titles(transcript: &ChatTranscript, turns: usize) -> HashSet<String> {
    let mut titles = HashSet::new();
    for msg in transcript
        .messages
        .iter()
        .rev()
        .filter(|m| m.role() == MessageRole::Assistant)
        .take(turns)
    {
        let trace = msg.extra.get("context_trace").or_else(|| {
            let idx = msg.swipe_id.unwrap_or(0);
            msg.extra
                .get("context_traces")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.get(idx))
                .filter(|v| !v.is_null())
        });
        let Some(trace) = trace else { continue };
        let Some(lore) = trace.get("lore").and_then(|v| v.as_array()) else {
            continue;
        };
        for hit in lore {
            if let Some(title) = hit.get("title").and_then(|v| v.as_str()) {
                if hit.get("book").is_none() {
                    titles.insert(crate::lorebook::normalize_lore_title(title));
                    continue;
                }
                let key = repeat_key(
                    hit["book"].as_str().unwrap_or_default(),
                    hit["entry_uid"].as_i64().unwrap_or_default(),
                    title,
                );
                if !key.is_empty() {
                    titles.insert(key);
                }
            }
        }
    }
    titles
}

/// Hybrid pass: score the enabled entries the keyword/constant pass did not use against the
/// recent conversation and inject the best ones above `semantic_min_score`, up to
/// `semantic_cap` and only while budget remains. Keyword hits always keep their place.
#[allow(clippy::too_many_arguments)]
fn apply_semantic_recall(
    windows: &[BookWindow],
    books: &[&CharacterBook],
    recent_texts: &[&str],
    expand: &impl Fn(&str) -> String,
    cfg: &PromptAssemblyConfig,
    lore: &mut DetailedLoreScan,
    recalled: &mut Vec<TraceRecalled>,
    flags: &HashSet<String>,
) {
    if cfg.semantic_cap == 0 || recent_texts.is_empty() {
        return;
    }
    let already: HashSet<(usize, usize)> = lore
        .activated
        .iter()
        .map(|e| (e.book_index, e.entry_index))
        .collect();

    let window = |idx: usize| windows.get(idx).map_or(recent_texts, |w| w.texts);
    let mut docs: [Vec<MemoryDocument>; 2] = Default::default();
    let mut queries: [Option<String>; 2] = Default::default();
    let mut meta = BTreeMap::new();
    for (book_idx, book) in books.iter().enumerate() {
        let texts = window(book_idx);
        let depth = texts.len().min(2);
        if depth == 0 {
            continue;
        }
        queries[depth - 1].get_or_insert_with(|| texts[texts.len() - depth..].join(" "));
        let original = texts.join("\n");
        for (entry_idx, entry) in book.entries.iter().enumerate() {
            if !entry.enabled || entry.content.trim().is_empty() {
                continue;
            }
            if already.contains(&(book_idx, entry_idx))
                || blocked(entry, flags, &original).is_some()
                || whole_words(entry)
                || entry.selective.unwrap_or(false)
                || entry.constant.unwrap_or(false)
            {
                continue;
            }
            let title = lore_entry_title(entry);
            let id = format!("{book_idx}:{entry_idx}");
            meta.insert(id.clone(), (book_idx, entry_idx, title.clone()));
            docs[depth - 1].push(MemoryDocument {
                id,
                label: title,
                text: expand(&entry.content),
            });
        }
    }
    if meta.is_empty() {
        return;
    }

    let candidate_limit = cfg
        .semantic_cap
        .saturating_mul(3)
        .clamp(cfg.semantic_cap, 24);
    // The semantic query uses at most two messages. Keep a one-message
    // override isolated while ranking candidates across books just once.
    let mut hits = Vec::new();
    for (candidates, query) in docs.into_iter().zip(queries) {
        if !candidates.is_empty()
            && let Some(query) = query.filter(|q| !q.trim().is_empty())
        {
            hits.extend(retrieve_relevant_memories_cached(
                &candidates,
                &query,
                candidate_limit,
                cfg.semantic_min_score,
            ));
        }
    }
    hits.sort_by(|a, b| b.score.total_cmp(&a.score));
    hits.truncate(candidate_limit);

    let mut injected = 0usize;
    for hit in hits {
        let Some((book_idx, entry_idx, title)) = meta.remove(&hit.id) else {
            continue;
        };
        recalled.push(TraceRecalled {
            title: title.clone(),
            score: hit.score,
        });
        if injected >= cfg.semantic_cap {
            continue;
        }
        let Some(book) = books.get(book_idx) else {
            continue;
        };
        let Some(entry) = book.entries.get(entry_idx) else {
            continue;
        };
        let cost = windows.get(book_idx).map_or_else(
            || estimate_tokens(&entry.content),
            |w| (w.count)(&entry.content),
        );
        let limit = windows
            .get(book_idx)
            .map_or_else(|| book.token_budget.unwrap_or(0) as usize, |w| w.budget);
        let over_book = limit > 0
            && lore
                .activated
                .iter()
                .filter(|e| e.book_index == book_idx)
                .map(|e| e.tokens)
                .sum::<usize>()
                + cost
                > limit;
        if over_book || (lore.budget_tokens > 0 && lore.used_tokens + cost > lore.budget_tokens) {
            lore.dropped.push(crate::lorebook::DroppedLoreEntry {
                book_index: book_idx,
                title,
                tokens: cost,
                reason: if over_book
                    && windows
                        .get(book_idx)
                        .map_or(book.token_budget.unwrap_or(0) > 0, |w| {
                            w.has_budget_override
                        }) {
                    "book budget"
                } else {
                    "budget"
                }
                .into(),
            });
            continue;
        }
        lore.used_tokens += cost;
        lore.activated.push(ActivatedLoreEntry {
            book_index: book_idx,
            entry_index: entry_idx,
            entry_uid: entry.id.unwrap_or(entry_idx as i64),
            title: title.clone(),
            text: entry.content.clone(),
            source: LoreSource::Semantic,
            position: if entry.position.as_deref() == Some("after_char") {
                crate::LorebookPosition::AfterChar
            } else {
                crate::LorebookPosition::BeforeChar
            },
            tokens: cost,
            shortened: false,
            insertion_order: entry.insertion_order,
        });
        injected += 1;
    }

    lore.activated.sort_by(|a, b| {
        a.insertion_order
            .cmp(&b.insertion_order)
            .then_with(|| a.book_index.cmp(&b.book_index))
            .then_with(|| a.entry_index.cmp(&b.entry_index))
    });
}

fn build_context_trace(
    cfg: &PromptAssemblyConfig,
    lore: &DetailedLoreScan,
    book_names: &[String],
    recalled: Vec<TraceRecalled>,
    entry_tokens: &BTreeMap<String, usize>,
) -> ContextTrace {
    let book_for = |idx: usize| -> String {
        book_names
            .get(idx)
            .cloned()
            .unwrap_or_else(|| format!("book {}", idx + 1))
    };
    let sections = entry_tokens
        .iter()
        .map(|(id, tokens)| TraceSection {
            id: id.clone(),
            tokens: *tokens,
        })
        .collect();
    let lore_hits = lore
        .activated
        .iter()
        .take(TRACE_LORE_LIMIT)
        .map(|e| TraceLoreHit {
            book: book_for(e.book_index),
            entry_uid: e.entry_uid,
            title: truncate_title(&e.title),
            source: e.source.as_str().to_string(),
            position: match e.position {
                crate::LorebookPosition::AfterChar => "after_char".to_string(),
                crate::LorebookPosition::BeforeChar => "before_char".to_string(),
            },
            tokens: e.tokens,
            shortened: e.shortened,
        })
        .collect();
    let dropped = lore
        .dropped
        .iter()
        .take(TRACE_DROPPED_LIMIT)
        .map(|d| TraceDropped {
            book: book_for(d.book_index),
            title: truncate_title(&d.title),
            tokens: d.tokens,
            reason: d.reason.clone(),
        })
        .collect();
    ContextTrace {
        books: Vec::new(),
        mode: cfg.lore_mode.as_str().to_string(),
        budget_tokens: lore.budget_tokens,
        used_tokens: lore.used_tokens,
        prompt_tokens: 0,
        history_tokens: 0,
        sections,
        lore: lore_hits,
        dropped,
        canon_dropped: Vec::new(),
        recalled: recalled.into_iter().take(TRACE_RECALLED_LIMIT).collect(),
    }
}

fn extract_message_images(msg: &crate::ChatMessage) -> Vec<PromptImage> {
    let mut out = Vec::new();
    let Some(arr) = msg.extra.get("attachments").and_then(|v| v.as_array()) else {
        return out;
    };
    for att in arr {
        let Some(data_url) = att.get("data_url").and_then(|v| v.as_str()) else {
            continue;
        };
        if let Some(rest) = data_url.strip_prefix("data:")
            && let Some((meta, b64)) = rest.split_once(";base64,")
            && meta.starts_with("image/")
        {
            out.push(PromptImage {
                mime_type: meta.to_string(),
                base64_data: b64.to_string(),
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CardSpec, CharacterBookEntry, ChatMessage};
    use serde_json::Value;

    #[test]
    fn assembles_prompt_with_macros_lore_and_history_budget() {
        let mut card = CharacterCard::new(
            "Aria",
            "{{char}} guards the archive for {{user}}.",
            "Welcome, {{user}}.",
            CardSpec::V3,
        )
        .unwrap();
        card.data.post_history_instructions = "Stay in character as {{char}}.".to_string();
        card.data.character_book = Some(CharacterBook {
            entries: vec![CharacterBookEntry {
                keys: vec!["vault".to_string()],
                content: "The vault contains ancient scrolls.".to_string(),
                ..Default::default()
            }],
            ..Default::default()
        });

        let mut transcript = ChatTranscript::default();
        transcript.messages.push(ChatMessage::new(
            MessageRole::User,
            "Alex",
            "Open the vault.",
        ));

        let cfg = PromptAssemblyConfig {
            user_name: "Alex".to_string(),
            ..Default::default()
        };

        let prompt = assemble_prompt(&card, &[], &transcript, &cfg);
        assert_eq!(prompt.len(), 3);
        assert_eq!(prompt[0].role, MessageRole::System);
        assert!(
            prompt[0]
                .content
                .contains("Aria guards the archive for Alex.")
        );
        assert!(
            prompt[0]
                .content
                .contains("The vault contains ancient scrolls.")
        );
        assert_eq!(prompt[1].role, MessageRole::User);
        assert_eq!(prompt[1].content, "Open the vault.");
        assert_eq!(prompt[2].content, "Stay in character as Aria.");
    }

    #[test]
    fn trace_reports_total_prompt_tokens_above_lore_spend() {
        let card =
            CharacterCard::new("Aria", "Aria guards the archive.", "Hi", CardSpec::V3).unwrap();
        let mut transcript = ChatTranscript::default();
        transcript.messages.push(ChatMessage::new(
            MessageRole::User,
            "Alex",
            "Open the vault.",
        ));
        let cfg = PromptAssemblyConfig {
            user_name: "Alex".to_string(),
            formatting: Some(crate::AdvancedFormattingConfig::default()),
            ..Default::default()
        };
        let mut card = card;
        card.data.character_book = Some(CharacterBook {
            entries: vec![CharacterBookEntry {
                keys: vec!["vault".to_string()],
                content: "The vault contains ancient scrolls.".to_string(),
                comment: Some("Vault".to_string()),
                ..Default::default()
            }],
            ..Default::default()
        });
        let (prompt, _entry_tokens, trace) =
            assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        let lore_spend: usize = trace.lore.iter().map(|h| h.tokens).sum();
        assert!(lore_spend > 0, "fixture should inject a lore entry");
        assert!(
            trace.prompt_tokens > lore_spend,
            "prompt_tokens={} lore_spend={lore_spend}",
            trace.prompt_tokens
        );
        let direct: usize = prompt
            .iter()
            .map(|m| count_tokens_for(&m.content, 99, ""))
            .sum();
        assert_eq!(trace.prompt_tokens, direct);
        assert!(trace.history_tokens > 0);
    }

    #[test]
    fn personal_notebook_is_never_prompt_context_and_prose_filters_are_independent() {
        let card = CharacterCard::new("Mara", "Navigator", "Hi", CardSpec::V3).unwrap();
        let mut chat = ChatTranscript::default();
        chat.header.chat_metadata.insert(
            "user_notes".into(),
            serde_json::json!({"notes":["SENTINEL_A"],"previous":["SENTINEL_B"]}),
        );
        chat.header.chat_metadata.insert(
            "side_characters".into(),
            serde_json::json!([{"name":"SENTINEL_NPC","description":"SENTINEL_DESC","photo":"SENTINEL_IMAGE"}]),
        );
        for line in ["She lifted a hand slowly.", "She lifted a hand again."] {
            chat.messages
                .push(ChatMessage::new(MessageRole::Assistant, "Mara", line));
        }
        for (anti_parrot, anti_slop) in [(true, true), (false, true), (true, false), (false, false)]
        {
            let cfg = PromptAssemblyConfig {
                formatting: Some(AdvancedFormattingConfig {
                    anti_parrot,
                    anti_slop,
                    ..Default::default()
                }),
                ..Default::default()
            };
            let text = assemble_prompt(&card, &[], &chat, &cfg)
                .into_iter()
                .map(|m| m.content)
                .collect::<Vec<_>>()
                .join(" ");
            assert!(!text.contains("SENTINEL"));
            assert_eq!(text.contains("Skip recapping"), anti_parrot);
            assert_eq!(text.contains("decorative comparisons"), anti_slop);
            assert_eq!(text.contains("repeat an opening"), anti_slop);
        }
    }

    #[test]
    fn private_notes_follow_the_speaker() {
        let mut chat = ChatTranscript::default();
        chat.set_pinned_memories(vec!["[private:Aria] blue key".into(), "storm".into()]);
        for name in ["Aria", "Sol"] {
            let card = CharacterCard::new(name, "Guard", "Hi", CardSpec::V3).unwrap();
            let prompt = assemble_prompt(&card, &[], &chat, &PromptAssemblyConfig::default());
            assert_eq!(
                prompt.iter().any(|m| m.content.contains("blue key")),
                name == "Aria"
            );
            assert!(prompt.iter().any(|m| m.content.contains("storm")));
        }
    }

    #[test]
    fn memory_and_style_share_budget_with_history() {
        let card = CharacterCard::new("Aria", "Guard", "Hi", CardSpec::V3).unwrap();
        let mut chat = ChatTranscript::default();
        for n in 0..500 {
            chat.messages.push(ChatMessage::new(
                MessageRole::User,
                "Alex",
                format!("Archive key number {n} is still in the tower."),
            ));
        }
        let fmt = crate::AdvancedFormattingConfig {
            rag_enabled: true,
            narrative_style: "custom".into(),
            custom_style: "Voice of {{char}}".into(),
            ..Default::default()
        };
        let cfg = PromptAssemblyConfig {
            formatting: Some(fmt),
            max_context_tokens: 1024,
            max_response_tokens: 256,
            ..Default::default()
        };
        let (messages, costs, trace) = assemble_prompt_with_trace(&card, &[], &chat, &cfg);
        assert!(trace.prompt_tokens <= 768);
        assert!(costs["ragMemory"] > 0);
        assert!(messages.iter().any(|m| m.content.contains("Voice of Aria")));
        assert!(messages.iter().any(|m| m.content.contains("number 499")));
    }

    #[test]
    fn fresh_chat_prompt_ends_with_the_response_anchor() {
        let card =
            CharacterCard::new("Aria", "Aria guards the archive.", "Hi", CardSpec::V3).unwrap();
        let mut transcript = ChatTranscript::default();
        transcript
            .messages
            .push(ChatMessage::new(MessageRole::User, "Alex", "hello there"));
        let cfg = PromptAssemblyConfig {
            user_name: "Alex".to_string(),
            formatting: Some(crate::AdvancedFormattingConfig::default()),
            ..Default::default()
        };
        let prompt = assemble_prompt(&card, &[], &transcript, &cfg);
        let last = prompt.last().expect("prompt is not empty");
        assert_eq!(last.role, MessageRole::System);
        assert!(
            last.content.contains("Response Anchor"),
            "tail was {:?}",
            last.content
        );
        assert!(
            last.content.contains("Begin now with Aria's next line"),
            "tail lacks the continuation cue: {:?}",
            last.content
        );
        assert_eq!(prompt[prompt.len() - 2].role, MessageRole::User);

        let with_history = {
            let mut t = transcript.clone();
            t.messages.push(ChatMessage::new(
                MessageRole::Assistant,
                "Aria",
                "The archive is open.",
            ));
            t.messages
                .push(ChatMessage::new(MessageRole::User, "Alex", "thanks"));
            let p = assemble_prompt(&card, &[], &t, &cfg);
            assert_eq!(p.last().map(|m| m.role), Some(MessageRole::System));
            p
        };
        assert_eq!(
            with_history.last().map(|m| m.content.clone()),
            prompt.last().map(|m| m.content.clone())
        );
    }

    #[test]
    fn card_post_history_instructions_replace_the_fallback_anchor() {
        let mut card =
            CharacterCard::new("Aria", "Aria guards the archive.", "Hi", CardSpec::V3).unwrap();
        card.data.post_history_instructions = "Stay in character as {{char}}.".to_string();
        let mut transcript = ChatTranscript::default();
        transcript
            .messages
            .push(ChatMessage::new(MessageRole::User, "Alex", "hello there"));
        let cfg = PromptAssemblyConfig {
            user_name: "Alex".to_string(),
            formatting: Some(crate::AdvancedFormattingConfig::default()),
            ..Default::default()
        };
        let prompt = assemble_prompt(&card, &[], &transcript, &cfg);
        let last = prompt.last().expect("prompt is not empty");
        assert_eq!(last.role, MessageRole::System);
        assert_eq!(last.content, "Stay in character as Aria.");
        assert!(!last.content.contains("Begin now with"));
    }

    #[test]
    fn strips_assistant_reasoning_blocks_unless_enabled() {
        let card = CharacterCard::new("Michika", "Helpful", "Hi", CardSpec::V3).unwrap();
        let mut transcript = ChatTranscript::default();
        transcript.messages.push(ChatMessage::new(
            MessageRole::Assistant,
            "Michika",
            "<think>\nInternal thoughts.\n</think>\n\nVisible reply.",
        ));
        let cfg = PromptAssemblyConfig::default();
        let prompt = assemble_prompt(&card, &[], &transcript, &cfg);
        assert!(prompt.iter().any(|m| m.content == "Visible reply."));
        assert!(
            !prompt
                .iter()
                .any(|m| m.content.contains("Internal thoughts"))
        );
    }

    #[test]
    fn assembles_chat_prompts_with_markers_and_squashes_system() {
        use crate::AdvancedFormattingConfig;
        use crate::formatting::ChatPromptEntry;

        let card = CharacterCard::new("Aria", "Archivist of brass astrolabes.", "Hi", CardSpec::V3)
            .unwrap();
        let mut transcript = ChatTranscript::default();
        transcript
            .messages
            .push(ChatMessage::new(MessageRole::User, "Alex", "Hello!"));

        let mut fmt = AdvancedFormattingConfig {
            use_text_completion: false,
            chat_prompts: vec![
                ChatPromptEntry {
                    identifier: "main".into(),
                    name: "Main Prompt".into(),
                    role: "system".into(),
                    content: "Stay in character as {{char}}.".into(),
                    enabled: true,
                    post_history: false,
                    marker: false,
                    injection_position: 0,
                    injection_depth: 4,
                },
                ChatPromptEntry {
                    identifier: "charDescription".into(),
                    name: "Char Description".into(),
                    role: "system".into(),
                    content: String::new(),
                    enabled: true,
                    post_history: false,
                    marker: true,
                    injection_position: 0,
                    injection_depth: 4,
                },
                ChatPromptEntry {
                    identifier: "chatHistory".into(),
                    name: "Chat History".into(),
                    role: "system".into(),
                    content: String::new(),
                    enabled: true,
                    post_history: false,
                    marker: true,
                    injection_position: 0,
                    injection_depth: 4,
                },
                ChatPromptEntry {
                    identifier: "jailbreak".into(),
                    name: "Post-History".into(),
                    role: "system".into(),
                    content: "End note.".into(),
                    enabled: true,
                    post_history: true,
                    marker: false,
                    injection_position: 0,
                    injection_depth: 4,
                },
            ],
            ..Default::default()
        };
        fmt.chat_settings.squash_system_messages = true;

        let cfg = PromptAssemblyConfig {
            user_name: "Alex".to_string(),
            formatting: Some(fmt),
            ..Default::default()
        };

        let (prompt, entry_tokens) = assemble_prompt_with_stats(&card, &[], &transcript, &cfg);
        // Consecutive pre-history system prompts were squashed into 1 system message + user + post-history
        assert_eq!(prompt.len(), 3);
        assert!(prompt[0].content.contains("Stay in character as Aria."));
        assert!(prompt[0].content.contains("Archivist of brass astrolabes."));
        assert_eq!(prompt[1].role, MessageRole::User);
        assert_eq!(prompt[2].content, "End note.");
        assert!(entry_tokens.get("charDescription").copied().unwrap_or(0) > 0);
        assert!(entry_tokens.get("chatHistory").copied().unwrap_or(0) > 0);
    }

    #[test]
    fn summary_is_injected_and_hidden_messages_are_excluded() {
        let card = CharacterCard::new("Lyra", "Alchemist.", "Hello.", CardSpec::V2).unwrap();
        let mut transcript = ChatTranscript::default();
        let mut old_user = ChatMessage::new(MessageRole::User, "Alex", "Old secret message.");
        old_user.set_hidden(true);
        let mut old_bot = ChatMessage::new(MessageRole::Assistant, "Lyra", "Old reply.");
        old_bot.set_hidden(true);
        let active_user = ChatMessage::new(MessageRole::User, "Alex", "Current question.");
        transcript.messages = vec![old_user, old_bot, active_user];
        transcript.set_summary("Alex and Lyra discovered the hidden vault earlier.");
        transcript.set_pinned_memories(vec!["Alex carries a silver compass.".to_string()]);

        let cfg = PromptAssemblyConfig {
            user_name: "Alex".to_string(),
            ..Default::default()
        };
        let (prompt, entry_tokens) = assemble_prompt_with_stats(&card, &[], &transcript, &cfg);
        let joined = prompt
            .iter()
            .map(|m| m.content.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        assert!(joined.contains("Alex carries a silver compass."));
        assert!(joined.contains("discovered the hidden vault earlier"));
        assert!(joined.contains("Current question."));
        assert!(!joined.contains("Old secret message."));
        assert!(!joined.contains("Old reply."));
        assert!(entry_tokens.get("pinnedMemories").copied().unwrap_or(0) > 0);
        assert!(entry_tokens.get("chatSummary").copied().unwrap_or(0) > 0);
    }

    fn lore_prompt(card: &CharacterCard, worlds: &[&CharacterBook]) -> String {
        let mut transcript = ChatTranscript::default();
        transcript.messages.push(ChatMessage::new(
            MessageRole::User,
            "Alex",
            "Tell me about the vault.",
        ));
        let cfg = PromptAssemblyConfig {
            user_name: "Alex".to_string(),
            ..Default::default()
        };
        assemble_prompt(card, worlds, &transcript, &cfg)
            .iter()
            .map(|m| m.content.as_str())
            .collect::<Vec<_>>()
            .join(
                "
",
            )
    }

    fn count_occurrences(haystack: &str, needle: &str) -> usize {
        haystack.matches(needle).count()
    }

    fn vault_entry(content: &str) -> CharacterBookEntry {
        CharacterBookEntry {
            keys: vec!["vault".to_string()],
            content: content.to_string(),
            ..Default::default()
        }
    }

    #[test]
    fn linked_world_and_card_book_inject_each_entry_once() {
        let mut card = CharacterCard::new("Nova", "Keeper.", "Hello.", CardSpec::V3).unwrap();
        card.data
            .extensions
            .insert("world".to_string(), Value::String("Nova Lore".to_string()));
        card.data.character_book = Some(CharacterBook {
            name: Some("Nova Lore".to_string()),
            entries: vec![vault_entry("The vault holds the brass key.")],
            ..Default::default()
        });
        let world = CharacterBook {
            name: Some("Nova Lore".to_string()),
            entries: vec![vault_entry("The vault holds the brass key.")],
            ..Default::default()
        };

        let joined = lore_prompt(&card, &[&world]);
        assert_eq!(
            count_occurrences(&joined, "The vault holds the brass key."),
            1,
            "the same book must only be scanned once: {joined}"
        );
    }

    #[test]
    fn same_named_active_world_dedupes_even_without_a_declared_link() {
        let mut card = CharacterCard::new("Nova", "Keeper.", "Hello.", CardSpec::V3).unwrap();
        card.data.character_book = Some(CharacterBook {
            name: Some("  Nova Lore  ".to_string()),
            entries: vec![vault_entry("The vault holds the brass key.")],
            ..Default::default()
        });
        let world = CharacterBook {
            name: Some("nova lore".to_string()),
            entries: vec![vault_entry("The vault holds the brass key.")],
            ..Default::default()
        };

        let joined = lore_prompt(&card, &[&world]);
        assert_eq!(
            count_occurrences(&joined, "The vault holds the brass key."),
            1
        );
    }

    #[test]
    fn differently_named_worlds_are_still_scanned() {
        let mut card = CharacterCard::new("Nova", "Keeper.", "Hello.", CardSpec::V3).unwrap();
        card.data
            .extensions
            .insert("world".to_string(), Value::String("Nova Lore".to_string()));
        card.data.character_book = Some(CharacterBook {
            name: Some("Nova Lore".to_string()),
            entries: vec![vault_entry("The card says the vault is old.")],
            ..Default::default()
        });
        let other_world = CharacterBook {
            name: Some("Town Lore".to_string()),
            entries: vec![vault_entry("The town says the vault is new.")],
            ..Default::default()
        };

        let joined = lore_prompt(&card, &[&other_world]);
        assert_eq!(
            count_occurrences(&joined, "The card says the vault is old."),
            1
        );
        assert_eq!(
            count_occurrences(&joined, "The town says the vault is new."),
            1
        );
    }

    #[test]
    fn same_named_world_with_different_entries_is_not_swallowed() {
        let mut card = CharacterCard::new("Nova", "Keeper.", "Hello.", CardSpec::V3).unwrap();
        card.data.character_book = Some(CharacterBook {
            name: Some("Nova Lore".to_string()),
            entries: vec![vault_entry("The card keeps the old version.")],
            ..Default::default()
        });
        let world = CharacterBook {
            name: Some("Nova Lore".to_string()),
            entries: vec![vault_entry("The world keeps the new version.")],
            ..Default::default()
        };

        let joined = lore_prompt(&card, &[&world]);
        assert_eq!(
            count_occurrences(&joined, "The card keeps the old version."),
            1
        );
        assert_eq!(
            count_occurrences(&joined, "The world keeps the new version."),
            1
        );
    }

    #[test]
    fn chat_lorebook_toggle_still_restores_the_card_book() {
        let mut card = CharacterCard::new("Nova", "Keeper.", "Hello.", CardSpec::V3).unwrap();
        card.data.character_book = Some(CharacterBook {
            name: Some("Nova Lore".to_string()),
            entries: vec![vault_entry("The vault holds the brass key.")],
            ..Default::default()
        });
        let mut transcript = ChatTranscript::default();
        transcript.messages.push(ChatMessage::new(
            MessageRole::User,
            "Alex",
            "Tell me about the vault.",
        ));
        transcript.set_char_lorebook_disabled(true);
        let cfg = PromptAssemblyConfig {
            user_name: "Alex".to_string(),
            ..Default::default()
        };
        let joined = assemble_prompt(&card, &[], &transcript, &cfg)
            .iter()
            .map(|m| m.content.as_str())
            .collect::<Vec<_>>()
            .join(
                "
",
            );
        assert_eq!(
            count_occurrences(&joined, "The vault holds the brass key."),
            0
        );
    }

    fn hybrid_fixture() -> (CharacterCard, ChatTranscript, PromptAssemblyConfig) {
        let mut card = CharacterCard::new("Aria", "Archivist.", "Welcome.", CardSpec::V3).unwrap();
        card.data.character_book = Some(CharacterBook {
            name: Some("Archive Lore".to_string()),
            entries: vec![
                CharacterBookEntry {
                    keys: vec!["vault".to_string()],
                    content:
                        "The vault contains ancient scrolls.\nA second paragraph about its locks."
                            .to_string(),
                    comment: Some("Vault".to_string()),
                    insertion_order: 10,
                    ..Default::default()
                },
                CharacterBookEntry {
                    keys: vec!["orrery".to_string()],
                    content: "The brass astrolabe charts forgotten constellations above the coast."
                        .to_string(),
                    comment: Some("Astrolabe".to_string()),
                    insertion_order: 20,
                    ..Default::default()
                },
                CharacterBookEntry {
                    keys: vec!["harbor-key".to_string()],
                    content: "Fog rolls over the harbor every morning before the boats leave."
                        .to_string(),
                    comment: Some("Harbor".to_string()),
                    insertion_order: 30,
                    ..Default::default()
                },
            ],
            ..Default::default()
        });
        let mut transcript = ChatTranscript::default();
        transcript.messages.push(ChatMessage::new(
            MessageRole::User,
            "Alex",
            "Open the vault and tell me about the brass astrolabe constellations.",
        ));
        let cfg = PromptAssemblyConfig {
            user_name: "Alex".to_string(),
            ..Default::default()
        };
        (card, transcript, cfg)
    }

    #[test]
    fn solo_books_override_defaults_independently_and_groups_keep_the_shared_limit() {
        let (mut card, mut chat, mut cfg) = hybrid_fixture();
        cfg.lorebook_budget_tokens = 2;
        cfg.lorebook_scan_depth = 1;
        let book = card.data.character_book.as_mut().unwrap();
        book.token_budget = Some(3000);
        book.scan_depth = Some(2);
        book.recursive_scanning = Some(false);
        let mut other = book.clone();
        other.name = Some("Other".into());

        chat.messages
            .push(ChatMessage::new(MessageRole::User, "Alex", "Continue."));
        let (_, _, trace) = assemble_prompt_with_trace(&card, &[&other], &chat, &cfg);
        assert_eq!(trace.lore.len(), 1);
        assert_eq!(trace.lore[0].book, "Other");
        assert!(trace.used_tokens > 2);
        assert_eq!(trace.books[0].budget_tokens, 2);
        assert!(trace.books[0].recursive);
        assert_eq!(trace.books[0].depth_source, "Library");
        assert_eq!(trace.books[0].scan_depth, 1);
        assert_eq!(trace.books[1].budget_tokens, 3000);
        assert!(!trace.books[1].recursive);
        assert!(trace.dropped.is_empty());
        cfg.group_chat = true;
        cfg.lorebook_scan_depth = 2;
        let (_, _, group) = assemble_prompt_with_trace(&card, &[], &chat, &cfg);
        assert!(group.lore.is_empty());
        assert_eq!(group.budget_tokens, 2);
        cfg.group_chat = false;
        cfg.lore_mode = LoreMode::Wide;
        let (_, _, wide) = assemble_prompt_with_trace(&card, &[&other], &chat, &cfg);
        assert_eq!(wide.books[1].scan_depth, 2);
        assert_eq!(wide.books[0].budget_source, "Wide");
        assert_eq!(wide.books[0].scan_depth, WIDE_SCAN_DEPTH);
    }

    #[test]
    fn solo_book_cannot_displace_the_latest_message_or_response() {
        let (mut card, chat, mut cfg) = hybrid_fixture();
        let book = card.data.character_book.as_mut().unwrap();
        cfg.lorebook_budget_tokens = 3000;
        book.entries[0].content = "vault ".repeat(1000);
        cfg.max_context_tokens = 1024;
        let (prompt, _, trace) = assemble_prompt_with_trace(&card, &[], &chat, &cfg);
        assert!(trace.prompt_tokens <= cfg.max_context_tokens - cfg.max_response_tokens);
        assert!(trace.lore.is_empty());
        assert_eq!(trace.dropped[0].reason, "context budget");
        assert!(prompt.iter().any(|m| m.content.contains("Open the vault")));
    }

    #[test]
    fn canon_costs_nothing_for_misses_or_exhausted_context() {
        let (card, mut t, mut cfg) = hybrid_fixture();
        let baseline = assemble_prompt_with_trace(&card, &[], &t, &cfg);
        t.header.chat_metadata.insert("rt_live_canon".into(),serde_json::json!([{"title":"Siege","description":"City fell","keywords":["Ravenwood"]}]));
        assert_eq!(baseline, assemble_prompt_with_trace(&card, &[], &t, &cfg));
        t.messages[0].mes = "Ravenwood".into();
        cfg.max_context_tokens = 1;
        let (_, stats, trace) = assemble_prompt_with_trace(&card, &[], &t, &cfg);
        assert!(!stats.contains_key("canonEvents"));
        assert!(!trace.lore.iter().any(|h| h.source == "canon"));
        assert_eq!(trace.canon_dropped.len(), 1);
        assert_eq!(trace.canon_dropped[0].reason, "context budget");
        assert!(trace.canon_dropped[0].book.contains("Ravenwood"));
    }

    #[test]
    fn canon_trace_distinguishes_injected_and_budget_dropped_events() {
        let (mut card, mut t, mut cfg) = hybrid_fixture();
        card.data.character_book = None;
        t.messages[0].mes = "Ravenwood and the bridge".into();
        t.header.chat_metadata.insert(
            "rt_live_canon".into(),
            serde_json::json!([
                {"title":"No match","description":"Hidden island","keywords":["ocean"],"origin":1},
                {"title":"Bridge collapse","description":"a".repeat(800),"keywords":["bridge"],"origin":2},
                {"title":"Siege","description":"City fell","keywords":["Ravenwood","siege"],"origin":4}
            ]),
        );
        cfg.lorebook_budget_tokens = 50;
        cfg.max_context_tokens = 8192;
        let (prompt, stats, trace) = assemble_prompt_with_trace(&card, &[], &t, &cfg);
        let hit = trace.lore.iter().find(|h| h.source == "canon").unwrap();
        assert_eq!(hit.title, "Siege");
        assert_eq!(hit.book, "Ravenwood · Message 4");
        assert_eq!(hit.tokens, stats["canonEvents"]);
        assert_eq!(hit.position, "post_history");
        assert_eq!(trace.used_tokens, hit.tokens);
        assert_eq!(trace.canon_dropped.len(), 1);
        assert_eq!(trace.canon_dropped[0].title, "Bridge collapse");
        assert_eq!(trace.canon_dropped[0].reason, "lore budget");
        assert!(trace.canon_dropped[0].book.contains("bridge"));
        assert!(prompt.iter().any(|m| m.content.contains("City fell")));
        assert!(!prompt.iter().any(|m| m.content.contains("Bridge collapse")));
        assert!(!prompt.iter().any(|m| m.content.contains("Hidden island")));
        let json = serde_json::to_value(&trace).unwrap();
        assert_eq!(serde_json::from_value::<ContextTrace>(json).unwrap(), trace);
    }

    #[test]
    fn faithful_mode_is_unchanged_and_carries_a_trace() {
        let (card, transcript, cfg) = hybrid_fixture();
        let (prompt, stats) = assemble_prompt_with_stats(&card, &[], &transcript, &cfg);
        let (traced_prompt, traced_stats, trace) =
            assemble_prompt_with_trace(&card, &[], &transcript, &cfg);

        assert_eq!(
            prompt, traced_prompt,
            "faithful prompt must be byte-identical"
        );
        assert_eq!(stats, traced_stats);
        assert_eq!(assemble_prompt(&card, &[], &transcript, &cfg), prompt);

        assert_eq!(trace.mode, "faithful");
        assert!(
            trace.recalled.is_empty(),
            "faithful never runs semantic recall"
        );
        assert_eq!(trace.lore.len(), 1, "only the keyword entry fires");
        let hit = &trace.lore[0];
        assert_eq!(hit.title, "Vault");
        assert_eq!(hit.source, "keyword");
        assert_eq!(hit.position, "before_char");
        assert!(!hit.shortened);
        assert!(hit.tokens > 0);
        assert_eq!(trace.used_tokens, hit.tokens);
        assert!(trace.dropped.is_empty());
        assert!(
            trace
                .sections
                .iter()
                .any(|s| s.id == "worldInfoBefore" && s.tokens > 0),
            "worldInfoBefore section is reported"
        );

        // Semantic knobs must not leak into faithful mode.
        let mut tampered = cfg.clone();
        tampered.semantic_cap = 9;
        tampered.lore_mode = LoreMode::Faithful;
        let (same_prompt, _, same_trace) =
            assemble_prompt_with_trace(&card, &[], &transcript, &tampered);
        assert_eq!(same_prompt, prompt);
        assert!(same_trace.recalled.is_empty());
    }

    #[test]
    fn story_flags_gate_recall() {
        let (mut card, mut transcript, mut cfg) = hybrid_fixture();
        cfg.lore_mode = LoreMode::Balanced;
        cfg.semantic_min_score = 0.35;
        for entry in &mut card.data.character_book.as_mut().unwrap().entries {
            entry
                .extra
                .insert("rt_requires".into(), serde_json::json!("arrival"));
        }
        let (_, _, locked) = assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        assert!(locked.lore.is_empty() && locked.recalled.is_empty());
        transcript
            .header
            .chat_metadata
            .insert("rt_story_flags".into(), serde_json::json!(["arrival"]));
        let (_, _, open) = assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        assert!(!open.recalled.is_empty());
    }

    #[test]
    fn semantic_pass_respects_threshold_and_cap_without_displacing_keywords() {
        let (card, transcript, mut cfg) = hybrid_fixture();
        cfg.lore_mode = LoreMode::Balanced;
        cfg.semantic_cap = 1;
        cfg.semantic_min_score = 0.35;

        let (prompt, _, trace) = assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        let joined = prompt
            .iter()
            .map(|m| m.content.as_str())
            .collect::<Vec<_>>()
            .join("\n");

        assert!(trace.recalled.iter().all(|r| r.score >= 0.35));
        assert_eq!(trace.mode, "balanced");
        assert!(
            !trace.recalled.is_empty(),
            "the astrolabe entry should be semantically recalled"
        );
        let semantic: Vec<_> = trace
            .lore
            .iter()
            .filter(|h| h.source == "semantic")
            .collect();
        assert!(semantic.len() <= 1, "cap respected, got {}", semantic.len());
        if let Some(hit) = semantic.first() {
            assert!(joined.contains("brass astrolabe"), "semantic text injected");
            assert!(!hit.shortened);
        }
        let keyword: Vec<_> = trace
            .lore
            .iter()
            .filter(|h| h.source == "keyword")
            .collect();
        assert_eq!(keyword.len(), 1);
        assert_eq!(keyword[0].title, "Vault");
        assert!(joined.contains("The vault contains ancient scrolls."));

        // Deterministic: same input, same trace.
        let (_, _, again) = assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        assert_eq!(again.lore, trace.lore);
        assert_eq!(again.recalled, trace.recalled);
        assert_eq!(again.used_tokens, trace.used_tokens);
    }

    #[test]
    fn budget_is_never_exceeded_and_drops_are_reported() {
        let (card, transcript, mut cfg) = hybrid_fixture();
        // Room for the keyword entry (~20 tokens) but not for a second one.
        cfg.lorebook_budget_tokens = 24;
        cfg.lore_mode = LoreMode::Balanced;

        let (_, _, trace) = assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        assert!(
            trace.used_tokens <= trace.budget_tokens,
            "used {} > budget {}",
            trace.used_tokens,
            trace.budget_tokens
        );
        assert!(
            trace.dropped.iter().all(|d| d.reason == "budget"),
            "every dropped entry explains itself"
        );
        assert!(
            trace.lore.iter().map(|h| h.tokens).sum::<usize>() <= trace.budget_tokens,
            "injected lore stays inside the budget"
        );
        assert!(
            trace.lore.iter().any(|h| h.source == "keyword"),
            "the keyword hit keeps its place when the budget is tight"
        );
    }

    #[test]
    fn repeated_entries_are_shortened_on_the_next_turn() {
        let (card, mut transcript, mut cfg) = hybrid_fixture();
        cfg.shorten_repeats = true; // explicit opt-in, still faithful mode
        let full = card.data.character_book.as_ref().unwrap().entries[0]
            .content
            .clone();

        let first_user = transcript.messages[0].clone();
        let (_, _, _) = assemble_prompt_with_trace(&card, &[], &transcript, &cfg);

        // Simulate the previous reply having injected the Vault entry.
        let mut prev_reply = ChatMessage::new(MessageRole::Assistant, "Aria", "The vault opens.");
        prev_reply.extra.insert(
            "context_trace".to_string(),
            serde_json::json!({"lore": [{"title": "Vault"}]}),
        );
        transcript.messages = vec![first_user, prev_reply];

        let (prompt, _, trace) = assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        let joined = prompt
            .iter()
            .map(|m| m.content.as_str())
            .collect::<Vec<_>>()
            .join("\n");

        let hit = trace
            .lore
            .iter()
            .find(|h| h.title == "Vault")
            .expect("vault still fires");
        assert!(hit.shortened, "second turn marks the entry as shortened");
        assert!(
            joined.contains("The vault contains ancient scrolls.")
                && !joined.contains("A second paragraph about its locks."),
            "only the first sentence is re-injected"
        );
        assert!(hit.tokens < crate::estimate_tokens(&full));

        // Without opt-in (faithful default) the full text comes back.
        cfg.shorten_repeats = false;
        let (full_prompt, _, full_trace) =
            assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        let full_joined = full_prompt
            .iter()
            .map(|m| m.content.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        assert!(full_joined.contains("A second paragraph about its locks."));
        assert!(full_trace.lore.iter().all(|h| !h.shortened));
    }

    #[test]
    fn wide_mode_deepens_the_scan_and_raises_the_budget() {
        let (card, transcript, mut cfg) = hybrid_fixture();
        cfg.lorebook_scan_depth = 2;
        cfg.lorebook_budget_tokens = 100;
        cfg.lore_mode = LoreMode::Wide;
        let (_, _, trace) = assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        assert!(trace.budget_tokens >= crate::WIDE_TOKEN_BUDGET);
        assert_eq!(trace.mode, "wide");

        // Larger configured values are never lowered.
        cfg.lorebook_budget_tokens = 5000;
        cfg.lorebook_scan_depth = 40;
        let (_, _, trace) = assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        assert_eq!(trace.budget_tokens, 5000);
    }

    #[test]
    fn trace_survives_a_json_roundtrip_with_the_documented_shape() {
        let (card, transcript, mut cfg) = hybrid_fixture();
        cfg.lore_mode = LoreMode::Balanced;
        let (_, _, trace) = assemble_prompt_with_trace(&card, &[], &transcript, &cfg);
        let value = serde_json::to_value(&trace).unwrap();

        for key in [
            "mode",
            "budget_tokens",
            "used_tokens",
            "sections",
            "lore",
            "dropped",
            "recalled",
        ] {
            assert!(value.get(key).is_some(), "trace must expose {key}");
        }
        let lore = value["lore"].as_array().unwrap();
        assert!(!lore.is_empty());
        for key in [
            "book",
            "entry_uid",
            "title",
            "source",
            "position",
            "tokens",
            "shortened",
        ] {
            assert!(lore[0].get(key).is_some(), "lore hit must expose {key}");
        }
        assert_eq!(lore[0]["book"], "Archive Lore");
        assert_eq!(
            serde_json::from_value::<ContextTrace>(value.clone()).unwrap(),
            trace
        );
    }
}
