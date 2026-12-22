//! Advanced Text Formatting, Instruct Mode,
//! Context Templates, System Prompt presets, Reasoning, and Local LLM
//! Sampler Profiles.

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::{MacroContext, MessageRole, PromptMessage, substitute_macros};

/// Context template schema matching `default/content/presets/context/*.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ContextTemplate {
    pub name: String,
    pub story_string: String,
    pub example_separator: String,
    pub chat_start: String,
    pub use_stop_strings: bool,
    pub names_as_stop_strings: bool,
    pub story_string_position: i32,
    pub story_string_depth: i32,
    pub story_string_role: i32,
    pub always_force_name2: bool,
    pub trim_sentences: bool,
    pub single_line: bool,
}

impl Default for ContextTemplate {
    fn default() -> Self {
        Self {
            name: "Default".to_string(),
            story_string: "{{#if system}}{{system}}\n{{/if}}{{#if wiBefore}}{{wiBefore}}\n{{/if}}{{#if description}}{{description}}\n{{/if}}{{#if personality}}{{char}}'s personality: {{personality}}\n{{/if}}{{#if scenario}}Scenario: {{scenario}}\n{{/if}}{{#if wiAfter}}{{wiAfter}}\n{{/if}}{{#if persona}}{{persona}}\n{{/if}}{{trim}}".to_string(),
            example_separator: "***".to_string(),
            chat_start: "***".to_string(),
            use_stop_strings: false,
            names_as_stop_strings: true,
            story_string_position: 0,
            story_string_depth: 1,
            story_string_role: 0,
            always_force_name2: true,
            trim_sentences: false,
            single_line: false,
        }
    }
}

/// Instruct Mode template schema matching `default/content/presets/instruct/*.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct InstructTemplate {
    pub name: String,
    pub input_sequence: String,
    pub input_suffix: String,
    pub output_sequence: String,
    pub output_suffix: String,
    pub system_sequence: String,
    pub system_suffix: String,
    pub first_input_sequence: String,
    pub last_input_sequence: String,
    pub first_output_sequence: String,
    pub last_output_sequence: String,
    pub last_system_sequence: String,
    pub story_string_prefix: String,
    pub story_string_suffix: String,
    pub stop_sequence: String,
    pub user_alignment_message: String,
    pub activation_regex: String,
    pub names_behavior: String,
    pub wrap: bool,
    #[serde(rename = "macro")]
    pub macro_replace: bool,
    pub skip_examples: bool,
    pub system_same_as_user: bool,
    pub sequences_as_stop_strings: bool,
}

impl Default for InstructTemplate {
    fn default() -> Self {
        Self {
            name: "ChatML".to_string(),
            input_sequence: "<|im_start|>user".to_string(),
            input_suffix: "<|im_end|>\n".to_string(),
            output_sequence: "<|im_start|>assistant".to_string(),
            output_suffix: "<|im_end|>\n".to_string(),
            system_sequence: "<|im_start|>system".to_string(),
            system_suffix: "<|im_end|>\n".to_string(),
            first_input_sequence: String::new(),
            last_input_sequence: String::new(),
            first_output_sequence: String::new(),
            last_output_sequence: String::new(),
            last_system_sequence: String::new(),
            story_string_prefix: "<|im_start|>system".to_string(),
            story_string_suffix: "<|im_end|>\n".to_string(),
            stop_sequence: "<|im_end|>".to_string(),
            user_alignment_message: String::new(),
            activation_regex: String::new(),
            names_behavior: "force".to_string(),
            wrap: true,
            macro_replace: true,
            skip_examples: false,
            system_same_as_user: false,
            sequences_as_stop_strings: true,
        }
    }
}

pub const PROMPT_GUIDANCE_RUSTY: &str = "rusty-guidance";
pub const PROMPT_GUIDANCE_LEGACY: &str = "sillytavern-legacy";

pub const RUSTY_GUIDANCE_MAIN_PROMPT: &str = "[Rusty-Tavern-AI-Guidance: Roleplay & Narrative Core]\nYou are participating in an immersive, character-driven fictional roleplay as {{char}} alongside {{user}}.\n\n1. Character Fidelity & Voice\n- Embody {{char}}'s psychology, worldview, flaws, speech cadence, and motivations strictly according to the Character Definition. Never break character, moralize, or slip into generic AI assistant phrasing.\n- Let {{char}}'s dialogue feel organic and grounded in subtext, shaped by mood, relationship history, and immediate tension.\n\n2. Strict Agency & Anti-Godmodding\n- Control ONLY {{char}} and organic world or secondary NPC reactions. NEVER speak, act, decide, or dictate {{user}}'s thoughts, feelings, sensations, or dialogue.\n- End each turn cleanly at a natural beat that leaves room for {{user}} to respond.\n\n3. Show, Don't Tell & Sensory Grounding\n- Convey internal states through micro-expressions, posture, vocal cadence, breathing, and physical interaction with the environment instead of stating emotions outright.\n- Anchor the scene in concrete spatial layout and sensory details (lighting, sound, texture, distance) while keeping prose crisp—avoid repetitive clichés and filler.\n\n4. Organic Pacing & Continuity\n- Respect temporal and spatial continuity: track physical positions, clothing, items, active Lorebook facts, Story Summary, and Pinned Memories.\n- Let scenes breathe. Do not rush dialogue, teleport across locations, or prematurely resolve conflict in a single turn. Vary sentence rhythm and avoid repeating metaphors or openings from recent turns.";

pub const RUSTY_GUIDANCE_POST_HISTORY: &str = "[Response Anchor]\nWrite {{char}}'s next single reply in-character, honoring the latest scene state, spatial continuity, and {{char}}'s established voice. Vary phrasing naturally, advance the moment without rushing, and keep {{user}}'s actions and dialogue completely open.\nBegin now with {{char}}'s next line of action or speech, in {{char}}'s own voice.";

pub const RUSTY_GUIDANCE_IMPERSONATION: &str = "[Write the next single reply strictly from {{user}}'s point of view, reflecting {{user}}'s Persona, voice, and recent scene continuity. Convey {{user}}'s actions and dialogue naturally without dictating {{char}}'s reactions or writing multiple turns.]";

pub const RUSTY_GUIDANCE_NEW_CHAT: &str = "[Begin a new roleplay scene grounded in the Character Definition and Scenario. Establish clear sensory context and let {{char}} act authentically.]";

pub const RUSTY_GUIDANCE_CONTINUE_NUDGE: &str = "[Continue {{char}}'s unfinished reply seamlessly from the exact point it paused, preserving tone and scene continuity without repeating earlier sentences or speaking for {{user}}.]";

pub const RUSTY_GUIDANCE_GROUP_NUDGE: &str = "[Write the next reply strictly as {{char}}, reacting to the latest speakers and scene dynamics while keeping {{char}}'s distinct voice. Do not speak or act for {{user}} or other characters.]";

pub const RUSTY_GUIDANCE_SYSTEM_PROMPT: &str = RUSTY_GUIDANCE_MAIN_PROMPT;

pub const LEGACY_MAIN_PROMPT: &str = "Write {{char}}'s next reply in a fictional chat between {{char}} and {{user}}.";
pub const LEGACY_POST_HISTORY: &str = "";
pub const LEGACY_IMPERSONATION: &str = "[Write your next reply from the point of view of {{user}}, using the chat history so far as a guideline for the writing style of {{user}}. Don't write as {{char}} or system. Don't describe actions of {{char}}.]";
pub const LEGACY_NEW_CHAT: &str = "[Start a new Chat]";
pub const LEGACY_CONTINUE_NUDGE: &str = "[Continue your last message without repeating its original content.]";
pub const LEGACY_GROUP_NUDGE: &str = "[Write the next reply only as {{char}}.]";
pub const LEGACY_SYSTEM_PROMPT: &str = "Write the next reply in this roleplay chat.";
pub const LEGACY_SYSPROMPT_CONTENT: &str = "[System note: Write one reply only. Do not decide what {{user}} says or does. Write at least one paragraph, up to four. Be descriptive and immersive, providing vivid details about {{char}}'s actions, emotions, and the environment. Write with a high degree of complexity and burstiness. Do not repeat this message.]";

/// System Prompt preset schema matching `default/content/presets/sysprompt/*.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SysPromptPreset {
    pub name: String,
    pub content: String,
    pub post_history: String,
}

impl Default for SysPromptPreset {
    fn default() -> Self {
        Self {
            name: "Rusty-Tavern-AI-Guidance".to_string(),
            content: RUSTY_GUIDANCE_MAIN_PROMPT.to_string(),
            post_history: RUSTY_GUIDANCE_POST_HISTORY.to_string(),
        }
    }
}

/// Reasoning tag preset schema matching `default/content/presets/reasoning/*.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct ReasoningPreset {
    pub name: String,
    pub prefix: String,
    pub suffix: String,
    pub separator: String,
}

/// Local LLM sampler parameters for `textgen` presets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SamplerProfile {
    pub name: String,
    pub temp: f32,
    pub top_p: f32,
    pub top_k: u32,
    pub min_p: f32,
    pub typical_p: f32,
    pub rep_pen: f32,
    pub rep_pen_range: u32,
    pub freq_pen: f32,
    pub presence_pen: f32,
    pub mirostat_mode: u8,
    pub mirostat_tau: f32,
    pub mirostat_eta: f32,
    pub do_sample: bool,
    pub ban_eos_token: bool,
    pub skip_special_tokens: bool,
    pub streaming: bool,
}

impl Default for SamplerProfile {
    fn default() -> Self {
        Self {
            name: "Default".to_string(),
            temp: 0.8,
            top_p: 0.95,
            top_k: 0,
            min_p: 0.05,
            typical_p: 1.0,
            rep_pen: 1.1,
            rep_pen_range: 0,
            freq_pen: 0.0,
            presence_pen: 0.0,
            mirostat_mode: 0,
            mirostat_tau: 5.0,
            mirostat_eta: 0.1,
            do_sample: true,
            ban_eos_token: false,
            skip_special_tokens: true,
            streaming: true,
        }
    }
}

/// A single prompt or marker block extracted from a Chat Completion preset (`openai/*.json`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatPromptEntry {
    pub identifier: String,
    pub name: String,
    #[serde(default = "default_system_role")]
    pub role: String,
    #[serde(default)]
    pub content: String,
    #[serde(default = "default_true_flag")]
    pub enabled: bool,
    #[serde(default)]
    pub post_history: bool,
    #[serde(default)]
    pub marker: bool,
    #[serde(default)]
    pub injection_position: i32,
    #[serde(default = "default_injection_depth")]
    pub injection_depth: i32,
}

fn default_system_role() -> String {
    "system".to_string()
}

fn default_true_flag() -> bool {
    true
}

fn default_injection_depth() -> i32 {
    4
}

/// Chat Completion-specific behavior settings (`openai/*.json`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ChatCompletionSettings {
    pub unlocked_context: bool,
    pub names_behavior: i32,
    pub continue_postfix: String,
    pub continue_prefill: bool,
    pub squash_system_messages: bool,
    pub request_model_reasoning: bool,
    pub reasoning_effort: String,
    pub impersonation_prompt: String,
    pub new_chat_prompt: String,
    pub continue_nudge_prompt: String,
    pub group_nudge_prompt: String,
    pub assistant_prefill: String,
}

impl Default for ChatCompletionSettings {
    fn default() -> Self {
        Self {
            unlocked_context: false,
            names_behavior: 0,
            continue_postfix: " ".to_string(),
            continue_prefill: false,
            squash_system_messages: false,
            request_model_reasoning: false,
            reasoning_effort: "auto".to_string(),
            impersonation_prompt: RUSTY_GUIDANCE_IMPERSONATION.to_string(),
            new_chat_prompt: RUSTY_GUIDANCE_NEW_CHAT.to_string(),
            continue_nudge_prompt: RUSTY_GUIDANCE_CONTINUE_NUDGE.to_string(),
            group_nudge_prompt: RUSTY_GUIDANCE_GROUP_NUDGE.to_string(),
            assistant_prefill: String::new(),
        }
    }
}

/// Complete Advanced Text Formatting & Local LLM profile state for a user.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AdvancedFormattingConfig {
    pub context_preset: String,
    pub context: ContextTemplate,
    pub instruct_enabled: bool,
    pub instruct_bind_to_context: bool,
    pub instruct_preset: String,
    pub instruct: InstructTemplate,
    pub sysprompt_enabled: bool,
    pub sysprompt_preset: String,
    pub sysprompt: SysPromptPreset,
    pub reasoning_preset: String,
    pub reasoning: ReasoningPreset,
    pub reasoning_auto_parse: bool,
    pub reasoning_auto_expand: bool,
    pub reasoning_show_hidden: bool,
    pub reasoning_add_to_prompts: bool,
    pub collapse_newlines: bool,
    pub trim_spaces: bool,
    pub custom_stopping_strings: String,
    pub custom_stopping_strings_macro: bool,
    pub tokenizer: i32,
    pub token_padding: i32,
    #[serde(default = "default_lore_depth")]
    pub lorebook_scan_depth: usize,
    #[serde(default = "default_lore_budget")]
    pub lorebook_budget_tokens: usize,
    #[serde(default = "default_true_flag")]
    pub lorebook_recursive: bool,
    #[serde(default)]
    pub rag_enabled: bool,
    #[serde(default = "default_rag_top_k")]
    pub rag_top_k: usize,
    #[serde(default = "default_rag_min_score")]
    pub rag_min_score: f32,
    /// Lorebook retrieval mode: `faithful` (default), `balanced` or `wide`.
    #[serde(default)]
    pub lore_mode: crate::LoreMode,
    /// Maximum semantic-only entries added per prompt in hybrid modes.
    #[serde(default = "default_semantic_cap")]
    pub semantic_cap: usize,
    /// Minimum similarity for a semantic candidate to be injected.
    #[serde(default = "default_semantic_min_score")]
    pub semantic_min_score: f32,
    /// Re-inject entries seen in the last turns as a first-sentence summary.
    #[serde(default)]
    pub shorten_repeats: bool,
    #[serde(default = "default_chat_preset")]
    pub chat_preset: String,
    #[serde(default)]
    pub chat_prompts: Vec<ChatPromptEntry>,
    #[serde(default)]
    pub chat_settings: ChatCompletionSettings,
    pub sampler_preset: String,
    pub sampler: SamplerProfile,
    /// When true, sends formatted Instruct / Context prompt to raw `/completions` endpoint
    /// instead of OpenAI Chat Completions `/chat/completions`.
    pub use_text_completion: bool,
    /// Prompt guidance profile: `"rusty-guidance"` (default) or `"sillytavern-legacy"`.
    #[serde(default = "default_prompt_guidance_mode")]
    pub prompt_guidance_mode: String,
}

fn default_prompt_guidance_mode() -> String {
    PROMPT_GUIDANCE_RUSTY.to_string()
}

fn default_chat_preset() -> String {
    "Default".to_string()
}

fn default_lore_depth() -> usize {
    6
}

fn default_lore_budget() -> usize {
    800
}

fn default_semantic_cap() -> usize {
    3
}

fn default_semantic_min_score() -> f32 {
    0.35
}

fn default_rag_top_k() -> usize {
    3
}

fn default_rag_min_score() -> f32 {
    0.15
}

impl Default for AdvancedFormattingConfig {
    fn default() -> Self {
        Self {
            context_preset: "Default".to_string(),
            context: ContextTemplate::default(),
            instruct_enabled: false,
            instruct_bind_to_context: true,
            instruct_preset: "ChatML".to_string(),
            instruct: InstructTemplate::default(),
            sysprompt_enabled: true,
            sysprompt_preset: "Rusty-Tavern-AI-Guidance".to_string(),
            sysprompt: SysPromptPreset::default(),
            reasoning_preset: "DeepSeek".to_string(),
            reasoning: ReasoningPreset {
                name: "DeepSeek".to_string(),
                prefix: "<think>\n".to_string(),
                suffix: "\n</think>".to_string(),
                separator: "\n\n".to_string(),
            },
            reasoning_auto_parse: true,
            reasoning_auto_expand: false,
            reasoning_show_hidden: false,
            reasoning_add_to_prompts: false,
            collapse_newlines: false,
            trim_spaces: true,
            custom_stopping_strings: "[]".to_string(),
            custom_stopping_strings_macro: true,
            tokenizer: 99,
            token_padding: 0,
            lorebook_scan_depth: 6,
            lorebook_budget_tokens: 800,
            lorebook_recursive: true,
            rag_enabled: false,
            rag_top_k: 3,
            rag_min_score: 0.15,
            lore_mode: crate::LoreMode::Faithful,
            semantic_cap: default_semantic_cap(),
            semantic_min_score: default_semantic_min_score(),
            shorten_repeats: false,
            chat_preset: "Default".to_string(),
            chat_prompts: Vec::new(),
            chat_settings: ChatCompletionSettings::default(),
            sampler_preset: "Default".to_string(),
            sampler: SamplerProfile::default(),
            use_text_completion: false,
            prompt_guidance_mode: PROMPT_GUIDANCE_RUSTY.to_string(),
        }
    }
}

/// Inputs used to evaluate a `ContextTemplate.story_string`.
#[derive(Debug, Clone, Default)]
pub struct StoryStringParts<'a> {
    pub anchor_before: &'a str,
    pub system: &'a str,
    pub wi_before: &'a str,
    pub description: &'a str,
    pub personality: &'a str,
    pub scenario: &'a str,
    pub wi_after: &'a str,
    pub persona: &'a str,
    pub anchor_after: &'a str,
    pub mes_examples: &'a str,
    pub char_name: &'a str,
    pub user_name: &'a str,
}

/// Evaluates Handlebars-style `{{#if field}}...{{/if}}` and
/// `{{field}}` placeholders in `template`.
pub fn render_story_string(template: &str, parts: &StoryStringParts<'_>) -> String {
    let fields: [(&str, &str); 13] = [
        ("anchorBefore", parts.anchor_before),
        ("system", parts.system),
        ("wiBefore", parts.wi_before),
        ("description", parts.description),
        ("personality", parts.personality),
        ("scenario", parts.scenario),
        ("wiAfter", parts.wi_after),
        ("persona", parts.persona),
        ("anchorAfter", parts.anchor_after),
        ("mesExamples", parts.mes_examples),
        ("mesExamplesRaw", parts.mes_examples),
        ("char", parts.char_name),
        ("user", parts.user_name),
    ];

    let mut out = template.to_string();

    // Process `{{#if field}}...{{/if}}` blocks cleanly (iterating until fixed point).
    for _ in 0..16 {
        let Some(start) = out.find("{{#if ") else {
            break;
        };
        let after_if = &out[start + 6..];
        let Some(tag_end_rel) = after_if.find("}}") else {
            break;
        };
        let key = after_if[..tag_end_rel].trim();
        let body_start = start + 6 + tag_end_rel + 2;
        let Some(close_rel) = out[body_start..].find("{{/if}}") else {
            break;
        };
        let body = &out[body_start..body_start + close_rel];
        let close_end = body_start + close_rel + 7;

        let val = fields
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, v)| *v)
            .unwrap_or("");
        let replacement = if !val.trim().is_empty() {
            body.to_string()
        } else {
            String::new()
        };
        out.replace_range(start..close_end, &replacement);
    }

    for (key, val) in fields {
        out = out.replace(&format!("{{{{{key}}}}}"), val);
    }

    if out.contains("{{trim}}") {
        out = out.replace("{{trim}}", "");
        out = out.trim().to_string();
    }

    out.trim().to_string()
}

/// Formats a sequence prefix/suffix with optional newline wrapping and macro expansion.
fn format_seq(seq: &str, wrap: bool, macro_replace: bool, macro_ctx: &MacroContext<'_>) -> String {
    if seq.is_empty() {
        return String::new();
    }
    let expanded = if macro_replace {
        substitute_macros(seq, macro_ctx)
    } else {
        seq.to_string()
    };
    if wrap && !expanded.ends_with('\n') {
        format!("{expanded}\n")
    } else {
        expanded
    }
}

/// Formats an assembled prompt (`PromptMessage` list) into a raw Text Completion string
/// using `InstructTemplate` & `ContextTemplate` for local LLM backends.
pub fn format_completion_prompt(
    messages: &[PromptMessage],
    fmt: &AdvancedFormattingConfig,
    macro_ctx: &MacroContext<'_>,
) -> String {
    let inst = &fmt.instruct;
    let wrap = inst.wrap;
    let do_macro = inst.macro_replace;
    let mut out = String::new();

    if !fmt.instruct_enabled {
        for msg in messages {
            let prefix = match msg.role {
                MessageRole::System => String::new(),
                MessageRole::User => format!("{}: ", macro_ctx.user_name),
                MessageRole::Assistant => format!("{}: ", macro_ctx.char_name),
            };
            out.push_str(&prefix);
            out.push_str(&msg.content);
            out.push_str("\n\n");
        }
        if fmt.context.always_force_name2 {
            out.push_str(&format!("{}:", macro_ctx.char_name));
        }
        return out;
    }

    let first_user_idx = messages.iter().position(|m| m.role == MessageRole::User);
    let last_user_idx = messages.iter().rposition(|m| m.role == MessageRole::User);
    let first_bot_idx = messages.iter().position(|m| m.role == MessageRole::Assistant);
    let last_bot_idx = messages.iter().rposition(|m| m.role == MessageRole::Assistant);

    let mut story_done = false;
    let mut chat_started = false;

    for (i, msg) in messages.iter().enumerate() {
        match msg.role {
            MessageRole::System => {
                if !story_done {
                    story_done = true;
                    out.push_str(&format_seq(
                        &inst.story_string_prefix,
                        wrap,
                        do_macro,
                        macro_ctx,
                    ));
                    out.push_str(&msg.content);
                    let suffix = if inst.story_string_suffix.is_empty() {
                        inst.system_suffix.as_str()
                    } else {
                        inst.story_string_suffix.as_str()
                    };
                    out.push_str(&format_seq(suffix, wrap, do_macro, macro_ctx));
                } else {
                    let seq = if i + 1 == messages.len() && !inst.last_system_sequence.is_empty() {
                        &inst.last_system_sequence
                    } else if inst.system_same_as_user {
                        &inst.input_sequence
                    } else {
                        &inst.system_sequence
                    };
                    let suf = if inst.system_same_as_user {
                        &inst.input_suffix
                    } else {
                        &inst.system_suffix
                    };
                    out.push_str(&format_seq(seq, wrap, do_macro, macro_ctx));
                    out.push_str(&msg.content);
                    out.push_str(&format_seq(suf, wrap, do_macro, macro_ctx));
                }
            }
            MessageRole::User => {
                if !chat_started {
                    chat_started = true;
                    if !fmt.context.chat_start.is_empty() {
                        out.push_str(&substitute_macros(&fmt.context.chat_start, macro_ctx));
                        out.push('\n');
                    }
                }
                let seq = if Some(i) == first_user_idx && !inst.first_input_sequence.is_empty() {
                    &inst.first_input_sequence
                } else if Some(i) == last_user_idx && !inst.last_input_sequence.is_empty() {
                    &inst.last_input_sequence
                } else {
                    &inst.input_sequence
                };
                out.push_str(&format_seq(seq, wrap, do_macro, macro_ctx));
                if inst.names_behavior == "always" {
                    out.push_str(&format!("{}: ", macro_ctx.user_name));
                }
                out.push_str(&msg.content);
                out.push_str(&format_seq(&inst.input_suffix, wrap, do_macro, macro_ctx));
            }
            MessageRole::Assistant => {
                if !chat_started {
                    chat_started = true;
                    if !fmt.context.chat_start.is_empty() {
                        out.push_str(&substitute_macros(&fmt.context.chat_start, macro_ctx));
                        out.push('\n');
                    }
                }
                let seq = if Some(i) == first_bot_idx && !inst.first_output_sequence.is_empty() {
                    &inst.first_output_sequence
                } else if Some(i) == last_bot_idx && !inst.last_output_sequence.is_empty() {
                    &inst.last_output_sequence
                } else {
                    &inst.output_sequence
                };
                out.push_str(&format_seq(seq, wrap, do_macro, macro_ctx));
                if inst.names_behavior == "always" {
                    out.push_str(&format!("{}: ", macro_ctx.char_name));
                }
                out.push_str(&msg.content);
                out.push_str(&format_seq(&inst.output_suffix, wrap, do_macro, macro_ctx));
            }
        }
    }

    // Trailing generation prompt for the assistant reply
    let gen_seq = if inst.last_output_sequence.is_empty() {
        &inst.output_sequence
    } else {
        &inst.last_output_sequence
    };
    out.push_str(&format_seq(gen_seq, wrap, do_macro, macro_ctx));
    if inst.names_behavior == "always" || fmt.context.always_force_name2 {
        out.push_str(&format!("{}:", macro_ctx.char_name));
    }

    out
}

/// Collects deduplicated stopping strings from custom JSON array, instruct sequences,
/// context separators, and character/user names.
pub fn collect_stop_strings(
    fmt: &AdvancedFormattingConfig,
    macro_ctx: &MacroContext<'_>,
) -> Vec<String> {
    let mut stops: Vec<String> = Vec::new();
    let mut push_unique = |s: String| {
        if !s.is_empty() && !stops.contains(&s) {
            stops.push(s);
        }
    };

    if let Ok(custom) = serde_json::from_str::<Vec<String>>(&fmt.custom_stopping_strings) {
        for raw in custom {
            let val = if fmt.custom_stopping_strings_macro {
                substitute_macros(&raw, macro_ctx)
            } else {
                raw
            };
            push_unique(val);
        }
    }

    if fmt.instruct_enabled {
        let inst = &fmt.instruct;
        if !inst.stop_sequence.is_empty() {
            push_unique(substitute_macros(&inst.stop_sequence, macro_ctx));
        }
        if inst.sequences_as_stop_strings {
            for seq in [&inst.input_sequence, &inst.output_sequence, &inst.system_sequence] {
                if !seq.trim().is_empty() {
                    push_unique(substitute_macros(seq, macro_ctx));
                }
            }
        }
    }

    if fmt.context.use_stop_strings {
        if !fmt.context.chat_start.trim().is_empty() {
            push_unique(substitute_macros(&fmt.context.chat_start, macro_ctx));
        }
        if !fmt.context.example_separator.trim().is_empty() {
            push_unique(substitute_macros(&fmt.context.example_separator, macro_ctx));
        }
    }

    // Framing the app itself emits. If the model starts a new turn header instead of prose we want
    // the reply to end there, in chat and text-completion mode alike.
    for label in ["System:", "Assistant:", "Human:", "### Instruction", "### Response"] {
        push_unique(format!("
{label}"));
    }
    for name in [macro_ctx.user_name.trim(), macro_ctx.char_name.trim()] {
        if !name.is_empty() {
            push_unique(format!("
{name}:"));
        }
    }

    if fmt.context.names_as_stop_strings && fmt.use_text_completion {
        if !macro_ctx.user_name.trim().is_empty() {
            push_unique(format!("\n{}:", macro_ctx.user_name));
        }
        if !macro_ctx.char_name.trim().is_empty() {
            push_unique(format!("\n{}:", macro_ctx.char_name));
        }
    }

    stops
}

/// Strips `<think>...</think>`, `<thought>...</thought>`, `<reasoning>...</reasoning>`,
/// and optional custom reasoning delimiters from prompt history text.
pub fn strip_reasoning_blocks(text: &str, custom_prefix: &str, custom_suffix: &str) -> String {
    let mut out = text.to_string();
    let mut pairs: Vec<(&str, &str)> = vec![
        ("<think>", "</think>"),
        ("<thought>", "</thought>"),
        ("<reasoning>", "</reasoning>"),
    ];
    let cp = custom_prefix.trim();
    let cs = custom_suffix.trim();
    if !cp.is_empty() && !cs.is_empty() {
        pairs.push((cp, cs));
    }

    for (open, close) in pairs {
        let escaped_open = regex::escape(open);
        let escaped_close = regex::escape(close);
        if let Ok(re) = Regex::new(&format!("(?is){escaped_open}.*?{escaped_close}")) {
            out = re.replace_all(&out, "").into_owned();
        }
    }

    while out.contains("\n\n\n") {
        out = out.replace("\n\n\n", "\n\n");
    }
    out.trim().to_string()
}

/// Applies output cleanup rules (single line, collapse newlines,
/// trim spaces, and trim incomplete trailing sentences) while preserving any
/// leading `<think>...</think>` reasoning block intact.
/// Framing labels a model sometimes echoes back at the top of a reply instead of writing prose.
const META_LABELS: [&str; 12] = [
    "system",
    "instructions",
    "instruction",
    "assistant",
    "user",
    "human",
    "character",
    "character sheet",
    "prompt",
    "context",
    "rules",
    "response",
];

/// True when the line opens with prompt framing rather than narration: `System:`, `### Instruction`,
/// ChatML/`[INST]` markers, or a bare `Name:` header for one of the chat participants.
fn line_is_meta(line: &str, char_name: &str, user_name: &str) -> bool {
    let raw = line.trim_start_matches(|c: char| {
        c.is_whitespace() || matches!(c, '*' | '>' | '`' | '"')
    });
    let hashes = raw.chars().take_while(|c| *c == '#').count();
    if hashes >= 2 {
        let heading = raw[hashes..].trim_start().to_ascii_lowercase();
        let first_word: String = heading
            .chars()
            .take_while(|c| c.is_alphanumeric())
            .collect();
        if META_LABELS.contains(&first_word.as_str()) {
            return true;
        }
    }
    let trimmed = raw.trim_start_matches(|c: char| {
        c.is_whitespace() || matches!(c, '*' | '#' | '>' | '`' | '"')
    });
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    for token in [
        "<|im_start|>",
        "<|im_end|>",
        "<|system|>",
        "<|user|>",
        "<|assistant|>",
        "[inst]",
        "<<sys>>",
    ] {
        if lower.starts_with(token) {
            return true;
        }
    }
    if bracketed_directive(trimmed) {
        return true;
    }
    let Some((head, _)) = lower.split_once(':') else {
        return false;
    };
    let head = head.trim();
    if META_LABELS.contains(&head) {
        return true;
    }
    for name in [char_name, user_name] {
        let name = name.trim();
        if !name.is_empty() && head == name.to_ascii_lowercase() {
            return true;
        }
    }
    false
}

/// Directive openers that continue a leaked instruction block without their own label.
const DIRECTIVE_CUES: [&str; 14] = [
    "never ",
    "always ",
    "do not ",
    "don't ",
    "you must",
    "you are",
    "keep ",
    "stay ",
    "reply ",
    "respond ",
    "write ",
    "act as",
    "avoid ",
    "remember ",
];

/// True when a line reads as an instruction ("Never break character.") rather than narration.
fn line_is_directive(line: &str) -> bool {
    let lower = line.trim().to_ascii_lowercase();
    if lower.is_empty() || lower.contains('"') {
        return false;
    }
    DIRECTIVE_CUES.iter().any(|cue| lower.starts_with(cue))
}

/// Splits an opening `Name:` prefix off the line when `name` belongs to a chat participant and the
/// line keeps prose after it — the framing the app itself adds, not a whole leaked block.
fn strip_name_prefix(line: &str, char_name: &str, user_name: &str) -> Option<String> {
    let (head, rest) = line.split_once(':')?;
    let head = head
        .trim()
        .trim_start_matches(|c: char| c.is_whitespace() || matches!(c, '*' | '#' | '>' | '`' | '"'))
        .trim();
    let rest = rest.trim_start();
    if rest.is_empty() {
        return None;
    }
    let head_lower = head.to_ascii_lowercase();
    for name in [char_name, user_name] {
        let name = name.trim();
        if !name.is_empty() && head_lower == name.to_ascii_lowercase() {
            return Some(rest.to_string());
        }
    }
    None
}

/// Strips a leading block of prompt framing the model echoed back (`System: ...`,
/// `### Instruction`, `Aria:`), leaving legitimate prose untouched. A `System:` line inside the
/// narration — a character quoting a computer, say — survives because only the leading block is
/// considered.
pub fn strip_leading_meta(text: &str, char_name: &str, user_name: &str) -> String {
    if !line_is_meta(text.lines().next().unwrap_or(""), char_name, user_name) {
        let first_content = text.lines().find(|l| !l.trim().is_empty());
        if !first_content.is_some_and(|l| line_is_meta(l, char_name, user_name)) {
            return text.to_string();
        }
    }
    let mut owned: Vec<String> = text.lines().map(ToString::to_string).collect();
    if let Some(first) = owned.iter_mut().find(|l| !l.trim().is_empty())
        && let Some(rest) = strip_name_prefix(first, char_name, user_name)
    {
        *first = rest;
        let joined = owned.join("
");
        return joined.trim_start().to_string();
    }
    let lines: Vec<&str> = text.lines().collect();
    let mut cut = 0usize;
    for (idx, line) in lines.iter().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        if line_is_meta(line, char_name, user_name) || (cut > 0 && line_is_directive(line)) {
            cut = idx + 1;
        } else {
            break;
        }
    }
    if cut == 0 {
        return text.to_string();
    }
    let remainder = lines[cut..].join("
");
    if remainder.trim().is_empty() {
        return text.to_string();
    }
    remainder.trim_start().to_string()
}

/// Significant words shared by a reply head and a prompt line before it counts as an echo.
const ECHO_MIN_WORDS: usize = 6;
/// Shortest normalised head that can be matched verbatim against the prompt.
const ECHO_MIN_CHARS: usize = 24;
/// Cap on the head that is compared, in characters.
const ECHO_HEAD_CHARS: usize = 240;

/// Directive phrases that mark a bracketed or parenthetical block as instruction rather than
/// narration ("[Sou Miyamoto is a player character. I will never write for Sou Miyamoto.]").
const DIRECTIVE_PHRASES: [&str; 16] = [
    "i will ",
    "i won't ",
    "i must ",
    "write for",
    "writing for",
    "player character",
    "narrat",
    "roleplay",
    "role-play",
    "role play",
    "in character",
    "must not",
    "do not ",
    "never write",
    "stay in ",
    "your job",
];

/// Prompt text prepared for echo detection: the assembled prompt, normalised once per generation so
/// a reply can be compared against whatever the user actually configured, without knowing its words.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EchoProbe {
    prompt: String,
    lines: Vec<String>,
}

fn normalize_echo_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 1);
    for ch in text.chars() {
        if ch.is_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else {
            out.push(' ');
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn echo_words(text: &str) -> Vec<&str> {
    text.split(' ').filter(|w| w.len() > 2).collect()
}

/// The reply's opening: its first sentence, or the first `ECHO_HEAD_CHARS` characters when that
/// sentence is too short to compare.
fn echo_head(reply: &str) -> String {
    let trimmed = reply.trim();
    let mut end = trimmed.len();
    let mut seen = 0usize;
    for (idx, ch) in trimmed.char_indices() {
        seen += 1;
        if matches!(ch, '.' | '!' | '?') {
            let after = trimmed[idx + ch.len_utf8()..].chars().next();
            if after.is_none_or(char::is_whitespace) {
                end = idx + ch.len_utf8();
                break;
            }
        }
        if seen >= ECHO_HEAD_CHARS {
            end = idx;
            break;
        }
    }
    let mut normalised = normalize_echo_text(&trimmed[..end]);
    if normalised.len() < ECHO_MIN_CHARS {
        normalised = normalize_echo_text(&trimmed.chars().take(ECHO_HEAD_CHARS).collect::<String>());
    }
    normalised
}

impl EchoProbe {
    pub fn new(prompt_text: &str) -> Self {
        Self {
            prompt: normalize_echo_text(prompt_text),
            lines: prompt_text
                .lines()
                .map(normalize_echo_text)
                .filter(|line| !line.is_empty())
                .collect(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.prompt.is_empty()
    }

    /// True when the reply opens by echoing the prompt: a near-verbatim stretch of it, or 90% word
    /// overlap with one prompt line. Wording-agnostic on purpose — any configured prompt is fair game.
    pub fn reply_echoes_prompt(&self, reply: &str) -> bool {
        if self.is_empty() {
            return false;
        }
        let head = echo_head(reply);
        if head.is_empty() {
            return false;
        }
        let words = echo_words(&head);
        if words.len() >= ECHO_MIN_WORDS {
            for line in &self.lines {
                let line_words = echo_words(line);
                if line_words.len() < ECHO_MIN_WORDS {
                    continue;
                }
                let known: std::collections::HashSet<&str> = line_words.into_iter().collect();
                let shared = words.iter().filter(|w| known.contains(*w)).count();
                if shared * 10 >= words.len() * 9 {
                    return true;
                }
            }
        }
        head.len() >= ECHO_MIN_CHARS && self.prompt.contains(&head)
    }
}

/// A leading `[...]`, `(...)` or `*...*` block that reads as instruction rather than narration.
fn bracketed_directive(line: &str) -> bool {
    let trimmed = line.trim_start();
    let (open, close) = match trimmed.chars().next() {
        Some('[') => ('[', ']'),
        Some('(') => ('(', ')'),
        Some('*') => ('*', '*'),
        _ => return false,
    };
    let Some(rest) = trimmed.strip_prefix(open) else {
        return false;
    };
    let Some(end) = rest.find(close) else {
        return false;
    };
    let inner = rest[..end].trim();
    if inner.is_empty() {
        return false;
    }
    let lower = inner.to_ascii_lowercase();
    if line_is_directive(&lower) {
        return true;
    }
    DIRECTIVE_PHRASES
        .iter()
        .any(|phrase| lower.contains(phrase))
}

/// True when the first non-empty line opens with prompt framing — the cheap check the streaming
/// gate uses to notice a leaked prompt head before it reaches the transcript.
pub fn looks_like_meta_head(text: &str, char_name: &str, user_name: &str) -> bool {
    text.lines()
        .find(|l| !l.trim().is_empty())
        .is_some_and(|l| line_is_meta(l, char_name, user_name))
}

/// A reply short enough that it cannot be anything but a fragment, in tokens.
const DEGENERATE_MAX_TOKENS: usize = 60;

fn rough_tokens(text: &str) -> usize {
    if text.is_empty() {
        0
    } else {
        text.chars().count() / 4 + 2
    }
}

/// Splits `text` into the part outside `[...]` / `(...)` blocks and the block contents.
fn split_bracketed(text: &str) -> (String, Vec<String>) {
    let mut outside = String::with_capacity(text.len());
    let mut blocks = Vec::new();
    for line in text.lines() {
        let mut rest = line;
        while let Some(start) = rest.find(['[', '(']) {
            let open = rest.as_bytes()[start] as char;
            let close = if open == '[' { ']' } else { ')' };
            outside.push_str(&rest[..start]);
            let Some(end) = rest[start..].find(close).map(|offset| start + offset) else {
                rest = &rest[start + open.len_utf8()..];
                outside.push(open);
                continue;
            };
            blocks.push(rest[start + open.len_utf8()..end].trim().to_string());
            rest = &rest[end + close.len_utf8()..];
        }
        outside.push_str(rest);
        outside.push('\n');
    }
    (outside, blocks)
}

/// True when `text` holds a sentence long enough to count as narration, in third person rather than
/// as a first-person statement about itself.
fn has_third_person_narration(text: &str) -> bool {
    let mut sentence = String::new();
    let mut sentences: Vec<String> = Vec::new();
    for ch in text.chars() {
        if matches!(ch, '.' | '!' | '?' | '\n') {
            sentences.push(std::mem::take(&mut sentence));
        } else {
            sentence.push(ch);
        }
    }
    sentences.push(sentence);
    sentences.iter().any(|raw| {
        let trimmed = raw.trim();
        let words = trimmed.split_whitespace().count();
        if words < 5 {
            return false;
        }
        let lower = trimmed.to_ascii_lowercase();
        if lower
            .split_once(':')
            .map(|(head, _)| META_LABELS.contains(&head.trim()))
            .unwrap_or(false)
            || lower.starts_with("###")
        {
            return false;
        }
        !(lower.starts_with("i ")
            || lower.starts_with("i'")
            || lower.starts_with("i’")
            || lower.starts_with("we ")
            || lower.starts_with("we'"))
    })
}

/// True when `text` carries markup for an action beat (`*shrugs*`).
fn has_action_markup(text: &str) -> bool {
    let mut spans = 0;
    let mut inside = false;
    for ch in text.chars() {
        if ch == '*' {
            inside = !inside;
            if !inside {
                spans += 1;
            }
        }
    }
    spans > 0 && text.matches('*').count() >= 2
}

/// True when the reply is only meta material: short, and with no quoted speech, no action beat, no
/// third-person narration and no address to the user — the shape of a rule the model stated instead
/// of a reply. Deliberately structural: it never inspects wording, so invented rules are caught too.
pub fn is_degenerate_reply(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }
    if rough_tokens(trimmed) > DEGENERATE_MAX_TOKENS {
        return false;
    }
    if trimmed.contains('"') || trimmed.contains('\u{201c}') || trimmed.contains('\u{201d}') {
        return false;
    }
    if has_action_markup(trimmed) {
        return false;
    }
    let (outside, blocks) = split_bracketed(trimmed);
    let outside_lower = outside.to_ascii_lowercase();
    if outside_lower.split_whitespace().any(|w| w == "you" || w == "your" || w == "you're")
        || outside_lower.trim_start().starts_with("you ")
    {
        return false;
    }
    if has_third_person_narration(&outside) {
        return false;
    }
    for inner in blocks {
        let lower = inner.to_ascii_lowercase();
        let first_person = lower.starts_with("i ")
            || lower.starts_with("i'")
            || lower.starts_with("i\u{2019}")
            || lower.contains(" i will")
            || lower.contains(" i won't")
            || lower.contains(" i must");
        if !first_person && has_third_person_narration(&inner) {
            return false;
        }
    }
    true
}

/// Removes everything a reply can begin with that is not its own prose: echoed framing labels,
/// directive bracket blocks, a bare participant prefix, and — when a probe is supplied — leading
/// lines copied from the prompt. Never returns an empty string; when there is nothing left the
/// original is kept so the caller can decide what to do with an all-echo reply.
pub fn sanitize_reply_head(
    text: &str,
    char_name: &str,
    user_name: &str,
    probe: Option<&EchoProbe>,
) -> String {
    let mut current = text.to_string();
    loop {
        let next = strip_leading_meta(&current, char_name, user_name);
        if next == current {
            break;
        }
        current = next;
    }
    if let Some(probe) = probe.filter(|probe| !probe.is_empty()) {
        let lines: Vec<&str> = current.lines().collect();
        let mut cut = 0usize;
        for (idx, line) in lines.iter().enumerate() {
            if line.trim().is_empty() {
                continue;
            }
            if probe.reply_echoes_prompt(line) {
                cut = idx + 1;
            } else {
                break;
            }
        }
        if cut > 0 {
            let rest = lines[cut..].join("\n");
            if !rest.trim().is_empty() {
                current = rest.trim_start().to_string();
            }
        }
    }
    current
}

/// True when a reply that survived sanitising still reads as framing rather than a reply: it opens
/// with a meta line and either most of its bulk is that block or almost nothing follows it.
pub fn is_predominantly_meta(text: &str, char_name: &str, user_name: &str) -> bool {
    let head = text
        .lines()
        .find(|l| !l.trim().is_empty())
        .unwrap_or_default();
    if !line_is_meta(head, char_name, user_name) {
        return false;
    }
    let stripped = strip_leading_meta(text, char_name, user_name);
    if stripped.trim() == text.trim() {
        return true;
    }
    let remaining = stripped.trim().chars().count();
    remaining < 24 || remaining * 2 <= text.trim().chars().count()
}

pub fn post_process_reply(raw: &str, fmt: &AdvancedFormattingConfig) -> String {
    let (reasoning_prefix, body_raw) = split_leading_reasoning(raw);
    let mut text = body_raw.to_string();

    if fmt.instruct_enabled && !fmt.instruct.stop_sequence.is_empty()
        && let Some(pos) = text.find(&fmt.instruct.stop_sequence)
    {
        text.truncate(pos);
    }

    text = strip_leaked_instruct_tokens(&text, fmt);

    if fmt.context.single_line
        && let Some(line) = text.lines().find(|l| !l.trim().is_empty())
    {
        text = line.to_string();
    }

    if fmt.collapse_newlines {
        while text.contains("\n\n\n") {
            text = text.replace("\n\n\n", "\n\n");
        }
    }

    if fmt.trim_spaces {
        text = text.trim().to_string();
    }

    if fmt.context.trim_sentences {
        text = trim_incomplete_sentence(&text);
    }

    match reasoning_prefix {
        Some(rp) if !rp.trim().is_empty() && !text.is_empty() => format!("{rp}\n\n{text}"),
        Some(rp) if !rp.trim().is_empty() => rp,
        _ => text,
    }
}

fn split_leading_reasoning(raw: &str) -> (Option<String>, &str) {
    let trimmed = raw.trim_start();
    for (open, close) in [
        ("<think>", "</think>"),
        ("<thought>", "</thought>"),
        ("<reasoning>", "</reasoning>"),
    ] {
        if let Some(after_open) = trimmed.strip_prefix(open)
            && let Some(end_idx) = after_open.find(close)
        {
            let total_block_len = open.len() + end_idx + close.len();
            let block = trimmed[..total_block_len].to_string();
            let rest = &trimmed[total_block_len..];
            return (Some(block), rest);
        }
    }
    (None, raw)
}

fn strip_leaked_instruct_tokens(raw: &str, fmt: &AdvancedFormattingConfig) -> String {
    let mut text = raw.to_string();

    const CONTROL_TOKENS: &[&str] = &[
        "</s>",
        "<s>",
        "<eos>",
        "<bos>",
        "[EOS]",
        "[BOS]",
        "<|im_end|>",
        "<|im_start|>assistant",
        "<|im_start|>user",
        "<|im_start|>system",
        "<|im_start|>",
        "<|eot_id|>",
        "<|end_of_text|>",
        "<|begin_of_text|>",
        "<end_of_turn>",
        "<start_of_turn>model",
        "<start_of_turn>user",
        "<start_of_turn>",
        "<|endoftext|>",
        "<｜end of sentence｜>",
        "<｜begin of sentence｜>",
        "<｜end▁of▁sentence｜>",
        "<｜begin▁of▁sentence｜>",
        "<|user|>",
        "<|assistant|>",
        "<|system|>",
        "[/INST]",
        "[INST]",
        "<</SYS>>",
        "<<SYS>>",
    ];
    for tok in CONTROL_TOKENS {
        if text.contains(tok) {
            text = text.replace(tok, "");
        }
    }

    let inst = &fmt.instruct;
    let sequences = [
        inst.output_sequence.as_str(),
        inst.output_suffix.as_str(),
        inst.first_output_sequence.as_str(),
        inst.last_output_sequence.as_str(),
        inst.input_sequence.as_str(),
        inst.input_suffix.as_str(),
        inst.first_input_sequence.as_str(),
        inst.last_input_sequence.as_str(),
        inst.system_sequence.as_str(),
        inst.system_suffix.as_str(),
        inst.last_system_sequence.as_str(),
        inst.stop_sequence.as_str(),
        inst.story_string_prefix.as_str(),
        inst.story_string_suffix.as_str(),
    ];
    for seq in sequences {
        let trimmed = seq.trim();
        if trimmed.len() >= 2 && text.contains(trimmed) {
            text = text.replace(trimmed, "");
        }
    }
    text
}

fn trim_incomplete_sentence(text: &str) -> String {
    let terminators = ['.', '!', '?', '…', '"', '”', '*', ')', ']'];
    if text.chars().last().is_some_and(|c| terminators.contains(&c)) {
        return text.to_string();
    }
    if let Some(idx) = text.rfind(['.', '!', '?', '…']) {
        let mut end = idx + 1;
        while let Some(ch) = text[end..].chars().next() {
            if matches!(ch, '"' | '”' | '*' | ')' | ']') {
                end += ch.len_utf8();
            } else {
                break;
            }
        }
        return text[..end].trim_end().to_string();
    }
    text.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CardSpec, CharacterCard};

    #[test]
    fn legacy_formatting_json_keeps_lorebook_defaults() {
        let mut value = serde_json::to_value(AdvancedFormattingConfig::default()).unwrap();
        let obj = value.as_object_mut().unwrap();
        for key in ["lore_mode", "semantic_cap", "semantic_min_score", "shorten_repeats"] {
            obj.remove(key);
        }
        let cfg: AdvancedFormattingConfig = serde_json::from_value(value).unwrap();
        assert_eq!(cfg.lore_mode, crate::LoreMode::Faithful);
        assert_eq!(cfg.semantic_cap, 3);
        assert!((cfg.semantic_min_score - 0.35).abs() < f32::EPSILON);
        assert!(!cfg.shorten_repeats);
    }

    #[test]
    fn renders_story_string_with_conditionals_and_trim() {
        let tpl = ContextTemplate::default().story_string;
        let out = render_story_string(
            &tpl,
            &StoryStringParts {
                system: "Be creative.",
                description: "A scholar.",
                char_name: "Aria",
                user_name: "Alex",
                ..Default::default()
            },
        );
        assert!(out.contains("Be creative."));
        assert!(out.contains("A scholar."));
        assert!(!out.contains("Scenario:"));
        assert!(!out.contains("{{"));
    }

    #[test]
    fn formats_chatml_instruct_and_collects_stop_strings() {
        let card = CharacterCard::new("Aria", "Archivist", "Hi", CardSpec::V3).unwrap();
        let macro_ctx = MacroContext::from_card(&card, "Alex", "");
        let fmt = AdvancedFormattingConfig {
            instruct_enabled: true,
            custom_stopping_strings: r#"["{{user}}:", "END"]"#.to_string(),
            ..Default::default()
        };

        let msgs = vec![
            PromptMessage {
                role: MessageRole::System,
                content: "System block".to_string(),
                images: Vec::new(),
            },
            PromptMessage {
                role: MessageRole::User,
                content: "Hello!".to_string(),
                images: Vec::new(),
            },
        ];

        let rendered = format_completion_prompt(&msgs, &fmt, &macro_ctx);
        assert!(rendered.contains("<|im_start|>system\nSystem block<|im_end|>"));
        assert!(rendered.contains("<|im_start|>user\nHello!<|im_end|>"));
        assert!(rendered.ends_with("<|im_start|>assistant\nAria:"));

        let stops = collect_stop_strings(&fmt, &macro_ctx);
        assert!(stops.contains(&"Alex:".to_string()));
        assert!(stops.contains(&"<|im_end|>".to_string()));
    }

    #[test]
    fn stops_include_framing_tokens_in_chat_and_text_mode() {
        let macro_ctx = MacroContext {
            char_name: "Aria",
            user_name: "Alex",
            ..Default::default()
        };
        for use_text in [false, true] {
            let fmt = AdvancedFormattingConfig {
                use_text_completion: use_text,
                ..Default::default()
            };
            let stops = collect_stop_strings(&fmt, &macro_ctx);
            for expected in ["
System:", "
Assistant:", "
Alex:", "
Aria:"] {
                assert!(
                    stops.contains(&expected.to_string()),
                    "missing {expected} in stops ({use_text})"
                );
            }
        }
    }

    #[test]
    fn strips_echoed_prompt_framing_but_keeps_prose() {
        let cases = [
            "System: You are Aria, an archivist.
Never break character.
Aria sets the ledger down.",
            "### Instruction
Reply as Aria.

Aria sets the ledger down.",
            "Aria: Aria sets the ledger down.",
            "Assistant:
Aria sets the ledger down.",
        ];
        for raw in cases {
            assert_eq!(
                strip_leading_meta(raw, "Aria", "Alex"),
                "Aria sets the ledger down.",
                "failed on {raw:?}"
            );
        }

        let keep = [
            "Aria sets the ledger down. \"System: archive offline\" she mutters.",
            "\"System check complete,\" the machine said.",
            "The archivist leaned in.
He said: not you again.",
        ];
        for raw in keep {
            assert_eq!(strip_leading_meta(raw, "Aria", "Alex"), raw, "clobbered {raw:?}");
        }
        assert_eq!(
            strip_leading_meta("System: You are Aria.", "Aria", "Alex"),
            "System: You are Aria."
        );
    }

    const ECHO_FIXTURE_PROMPT: &str = "[Rusty-Tavern-AI-Guidance: Roleplay & Narrative Core]\nYou are participating in an immersive roleplay.\nSou Miyamoto is a player character. I will never write for Sou Miyamoto.";

    #[test]
    fn detects_a_reply_that_echoes_the_configured_prompt() {
        let probe = EchoProbe::new(ECHO_FIXTURE_PROMPT);
        let specimen = "[Sou Miyamoto is a player character. I will never write for Sou Miyamoto.]";
        assert!(probe.reply_echoes_prompt(specimen));
        assert!(probe.reply_echoes_prompt(
            "sou miyamoto is a player character; i will never write for sou miyamoto."
        ));
        let cleaned = sanitize_reply_head(specimen, "Aria", "Alex", Some(&probe));
        // An all-echo reply cannot be sanitised into prose, so the caller has to reject it.
        assert!(is_degenerate_reply(&cleaned) || !probe.reply_echoes_prompt(&cleaned));
        assert!(is_degenerate_reply(specimen));

        assert!(!probe.reply_echoes_prompt(
            "Aria sets the ledger down and slides the file across the desk."
        ));
        assert!(!probe.reply_echoes_prompt(""));
    }

    #[test]
    fn keeps_bracketed_stage_directions_and_subheadings_in_prose() {
        let probe = EchoProbe::new(ECHO_FIXTURE_PROMPT);
        let prose = "[She sets the ledger down.] The room goes quiet. \"Say it again.\"";
        assert_eq!(
            sanitize_reply_head(prose, "Aria", "Alex", Some(&probe)),
            prose
        );
        assert!(!is_degenerate_reply(prose));

        let action = "*Aria shrugs and turns away.*";
        assert_eq!(
            sanitize_reply_head(action, "Aria", "Alex", Some(&probe)),
            action
        );
        assert!(!is_degenerate_reply(action));

        let dialogue = "\"System check complete,\" the machine said, and the lights came back on.";
        assert!(!is_degenerate_reply(dialogue));
        assert_eq!(
            sanitize_reply_head(dialogue, "Aria", "Alex", Some(&probe)),
            dialogue
        );
    }

    #[test]
    fn strips_a_directive_bracket_block_but_not_an_echo_mid_reply() {
        let probe = EchoProbe::new(ECHO_FIXTURE_PROMPT);
        let leaked = "[I will never write for Sou Miyamoto.]\nAria looks up from the desk.";
        assert_eq!(
            sanitize_reply_head(leaked, "Aria", "Alex", Some(&probe)),
            "Aria looks up from the desk."
        );

        let mid_reply = "Aria looks up from the desk.\n[Sou Miyamoto is a player character. I will never write for Sou Miyamoto.]";
        assert_eq!(
            sanitize_reply_head(mid_reply, "Aria", "Alex", Some(&probe)),
            mid_reply
        );
        assert!(!is_degenerate_reply(mid_reply));
    }

    #[test]
    fn flags_degenerate_replies_structurally() {
        assert!(is_degenerate_reply(
            "[Sou Miyamoto is a player character. I will never write for Sou Miyamoto.]"
        ));
        assert!(is_degenerate_reply("System: stay in character as Aria at all times."));
        assert!(is_degenerate_reply("I must not narrate for the player."));

        assert!(!is_degenerate_reply(""));
        assert!(!is_degenerate_reply(
            "Aria pulls the ledger closer. \"You came back,\" she says. \"I did not expect that.\""
        ));
        assert!(!is_degenerate_reply("*Aria nods slowly.*"));
        assert!(!is_degenerate_reply("You find the archive unlocked and the lamp still warm."));
        assert!(!is_degenerate_reply(
            "I will never write for Sou Miyamoto, but the archivist does not know that. Aria sets the ledger down, then pours two cups of tea and slides one across the desk without a word."
        ));
    }

    #[test]
    fn flags_predominantly_meta_replies_only() {
        assert!(is_predominantly_meta(
            "System: You are Aria, the archivist. Always reply in character as Aria.",
            "Aria",
            "Alex"
        ));
        assert!(is_predominantly_meta(
            "### Instruction
Respond as Aria.
Aria nodded.",
            "Aria",
            "Alex"
        ));
        assert!(!is_predominantly_meta(
            "Aria sets the ledger down and looks up. \"System: archive offline,\" she mutters.",
            "Aria",
            "Alex"
        ));
        assert!(!is_predominantly_meta("Aria sets the ledger down.", "Aria", "Alex"));
        assert!(!is_predominantly_meta(
            "Aria: Aria sets the ledger down and pours two cups of tea, then slides one across the desk.",
            "Aria",
            "Alex"
        ));
    }

    #[test]
    fn post_processes_incomplete_sentences_and_newlines() {
        let mut fmt = AdvancedFormattingConfig {
            collapse_newlines: true,
            ..Default::default()
        };
        fmt.context.trim_sentences = true;
        let cleaned = post_process_reply("Hello there!\n\n\nThis is cut off", &fmt);
        assert_eq!(cleaned, "Hello there!");

        let with_think = post_process_reply("<think>\nPlan reply.\n</think>\n\nHello there!\n\n\nCut off", &fmt);
        assert_eq!(with_think, "<think>\nPlan reply.\n</think>\n\nHello there!");
        assert_eq!(strip_reasoning_blocks(&with_think, "", ""), "Hello there!");
    }

    #[test]
    fn defaults_to_rusty_guidance_and_preserves_legacy_constants() {
        let fmt = AdvancedFormattingConfig::default();
        assert_eq!(fmt.prompt_guidance_mode, PROMPT_GUIDANCE_RUSTY);
        assert!(fmt.sysprompt.content.contains("Rusty-Tavern-AI-Guidance"));
        assert!(!fmt.sysprompt.post_history.is_empty());
        assert!(LEGACY_MAIN_PROMPT.contains("fictional chat"));
        let deserialized: AdvancedFormattingConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(deserialized.prompt_guidance_mode, PROMPT_GUIDANCE_RUSTY);
    }
}
