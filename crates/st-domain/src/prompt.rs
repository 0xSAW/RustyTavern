//! Prompt assembly pipeline combining system instructions, World Info,
//! character definition, chat history, and post-history instructions.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::{
    AdvancedFormattingConfig, CharacterBook, CharacterCard, ChatTranscript, MacroContext,
    MemoryDocument, MessageRole, StoryStringParts, count_tokens_for, render_story_string,
    retrieve_relevant_memories_cached, scan_lorebooks, strip_reasoning_blocks, substitute_macros,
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
    pub formatting: Option<AdvancedFormattingConfig>,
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
            formatting: None,
        }
    }
}

/// Fast UTF-8 character-based token estimator (~3.5 chars per token, matching common LLM averages).
pub fn estimate_tokens(text: &str) -> usize {
    let chars = text.chars().count();
    if chars == 0 {
        0
    } else {
        chars.div_ceil(4) + 2
    }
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
        card_name.as_deref() == Some(world_name.as_str()) && books_have_same_entries(card_book, world)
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
    books.extend_from_slice(extra_books);

    let active_messages: Vec<&crate::ChatMessage> = transcript
        .messages
        .iter()
        .filter(|m| !m.is_hidden())
        .collect();
    let recent_slice_start = active_messages
        .len()
        .saturating_sub(cfg.lorebook_scan_depth);
    let recent_texts: Vec<&str> = active_messages[recent_slice_start..]
        .iter()
        .map(|m| m.mes.as_str())
        .collect();

    let lore = scan_lorebooks(
        &books,
        &recent_texts,
        cfg.lorebook_budget_tokens,
        cfg.lorebook_recursive,
    );

    let is_text_completion = cfg.formatting.as_ref().is_some_and(|f| f.use_text_completion);

    let wi_before = lore
        .before_char
        .iter()
        .map(|e| expand(e))
        .collect::<Vec<_>>()
        .join("\n\n");
    let wi_after = lore
        .after_char
        .iter()
        .map(|e| expand(e))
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
            && is_text_completion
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

    let quick_memories = transcript.quick_memories();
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

    let available_budget = cfg
        .max_context_tokens
        .saturating_sub(cfg.max_response_tokens)
        .saturating_sub(token_pad)
        .saturating_sub(fixed_tokens);

    let mut history_msgs: Vec<PromptMessage> = Vec::new();
    let mut overflow_docs: Vec<MemoryDocument> = Vec::new();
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
            let mut content = expand(&msg.mes);
            if msg.role() == MessageRole::Assistant && !include_reasoning {
                content = strip_reasoning_blocks(&content, rsn_pre, rsn_suf);
            }
            let cost = count_tok(&content);
            if used_history_tokens + cost > available_budget && !history_msgs.is_empty() {
                if !content.trim().is_empty() {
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

    if cfg.formatting.as_ref().is_some_and(|f| f.rag_enabled) {
        let mut rag_corpus = overflow_docs;
        for book in &books {
            for (ei, entry) in book.entries.iter().enumerate() {
                if entry.enabled && !entry.content.trim().is_empty() {
                    rag_corpus.push(MemoryDocument {
                        id: format!("lore_{ei}"),
                        label: entry.comment.clone().unwrap_or_else(|| "Lore".into()),
                        text: expand(&entry.content),
                    });
                }
            }
        }
        let rag_query: String = transcript
            .messages
            .iter()
            .rev()
            .filter(|m| !m.is_hidden())
            .take(2)
            .map(|m| m.mes.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let fmt_ref = cfg.formatting.as_ref();
        let top_k = fmt_ref.map(|f| f.rag_top_k).unwrap_or(3);
        let min_score = fmt_ref.map(|f| f.rag_min_score).unwrap_or(0.15);
        let hits = retrieve_relevant_memories_cached(&rag_corpus, &rag_query, top_k, min_score);
        if !hits.is_empty() {
            let recalled = hits
                .into_iter()
                .map(|h| format!("- [{}] {}", h.label, h.text))
                .collect::<Vec<_>>()
                .join("\n");
            let rag_msg = PromptMessage {
                role: MessageRole::System,
                content: format!("[Recalled Memory]\n{recalled}"),
                images: Vec::new(),
            };
            entry_tokens.insert("ragMemory".to_string(), count_tok(&rag_msg.content));
            pre_history_msgs.push(rag_msg);
        }
    }

    for (depth, msg) in in_chat_injections {
        let insert_idx = history_msgs.len().saturating_sub(depth);
        history_msgs.insert(insert_idx, msg);
    }

    let mut prompt = Vec::with_capacity(pre_history_msgs.len() + history_msgs.len() + post_history_msgs.len());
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

    (prompt, entry_tokens)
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
        assert!(prompt[0].content.contains("Aria guards the archive for Alex."));
        assert!(prompt[0].content.contains("The vault contains ancient scrolls."));
        assert_eq!(prompt[1].role, MessageRole::User);
        assert_eq!(prompt[1].content, "Open the vault.");
        assert_eq!(prompt[2].content, "Stay in character as Aria.");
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
        assert!(!prompt.iter().any(|m| m.content.contains("Internal thoughts")));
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
            .join("
")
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
        assert_eq!(count_occurrences(&joined, "The vault holds the brass key."), 1);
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
        assert_eq!(count_occurrences(&joined, "The card says the vault is old."), 1);
        assert_eq!(count_occurrences(&joined, "The town says the vault is new."), 1);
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
        assert_eq!(count_occurrences(&joined, "The card keeps the old version."), 1);
        assert_eq!(count_occurrences(&joined, "The world keeps the new version."), 1);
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
            .join("
");
        assert_eq!(count_occurrences(&joined, "The vault holds the brass key."), 0);
    }

}
