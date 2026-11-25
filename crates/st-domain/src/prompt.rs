//! Prompt assembly pipeline combining system instructions, World Info,
//! character definition, chat history, and post-history instructions.

use serde::{Deserialize, Serialize};

use crate::{
    AdvancedFormattingConfig, CharacterBook, CharacterCard, ChatTranscript, MacroContext,
    MessageRole, StoryStringParts, render_story_string, scan_lorebooks, substitute_macros,
};

/// A single role-tagged message ready for Chat Completion LLM connectors.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PromptMessage {
    pub role: MessageRole,
    pub content: String,
}

/// Parameters controlling prompt assembly and context window budgeting.
#[derive(Debug, Clone)]
pub struct PromptAssemblyConfig {
    pub system_prompt: String,
    pub user_name: String,
    pub persona_description: String,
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
            system_prompt: "Write the next reply in this roleplay chat.".to_string(),
            user_name: "User".to_string(),
            persona_description: String::new(),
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

/// Assembles a budgeted prompt from the character card, optional extra lorebooks,
/// Advanced Text Formatting templates, and the current chat transcript.
pub fn assemble_prompt(
    card: &CharacterCard,
    extra_books: &[&CharacterBook],
    transcript: &ChatTranscript,
    cfg: &PromptAssemblyConfig,
) -> Vec<PromptMessage> {
    let macro_ctx = MacroContext::from_card(card, &cfg.user_name, &cfg.persona_description);
    let expand = |raw: &str| substitute_macros(raw, &macro_ctx);

    let mut books: Vec<&CharacterBook> = Vec::new();
    if let Some(book) = &card.data.character_book {
        books.push(book);
    }
    books.extend_from_slice(extra_books);

    let recent_slice_start = transcript
        .messages
        .len()
        .saturating_sub(cfg.lorebook_scan_depth);
    let recent_texts: Vec<&str> = transcript.messages[recent_slice_start..]
        .iter()
        .map(|m| m.mes.as_str())
        .collect();

    let lore = scan_lorebooks(
        &books,
        &recent_texts,
        cfg.lorebook_budget_tokens,
        cfg.lorebook_recursive,
    );

    let active_sys_raw = if !card.data.system_prompt.trim().is_empty() {
        card.data.system_prompt.as_str()
    } else if let Some(fmt) = &cfg.formatting
        && fmt.sysprompt_enabled
        && !fmt.sysprompt.content.trim().is_empty()
    {
        fmt.sysprompt.content.as_str()
    } else {
        cfg.system_prompt.as_str()
    };
    let effective_sys = expand(active_sys_raw);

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

    let system_content = if let Some(fmt) = &cfg.formatting {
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
        if !wi_before.trim().is_empty() {
            system_sections.push(wi_before);
        }
        if !desc.trim().is_empty() {
            system_sections.push(format!("[{}'s Description]\n{}", card.data.name, desc));
        }
        if !pers.trim().is_empty() {
            system_sections.push(format!("[{}'s Personality]\n{}", card.data.name, pers));
        }
        if !scen.trim().is_empty() {
            system_sections.push(format!("[Scenario]\n{}", scen));
        }
        if !wi_after.trim().is_empty() {
            system_sections.push(wi_after);
        }
        if !persona_desc.trim().is_empty() {
            system_sections.push(format!("[{}'s Persona]\n{}", cfg.user_name, persona_desc));
        }
        if !mes_examples.trim().is_empty() {
            system_sections.push(format!("[Example Dialogue]\n{}", mes_examples));
        }
        system_sections.join("\n\n")
    };

    let post_history_raw = if !card.data.post_history_instructions.trim().is_empty() {
        card.data.post_history_instructions.as_str()
    } else if let Some(fmt) = &cfg.formatting
        && fmt.sysprompt_enabled
    {
        fmt.sysprompt.post_history.as_str()
    } else {
        ""
    };
    let post_history = expand(post_history_raw);

    let token_pad = cfg
        .formatting
        .as_ref()
        .map(|f| f.token_padding.max(0) as usize)
        .unwrap_or(0);

    let available_budget = cfg
        .max_context_tokens
        .saturating_sub(cfg.max_response_tokens)
        .saturating_sub(token_pad)
        .saturating_sub(estimate_tokens(&system_content))
        .saturating_sub(if post_history.trim().is_empty() {
            0
        } else {
            estimate_tokens(&post_history)
        });

    let mut history_msgs: Vec<PromptMessage> = Vec::new();
    let mut used_history_tokens = 0usize;

    for msg in transcript.messages.iter().rev() {
        let content = expand(&msg.mes);
        let cost = estimate_tokens(&content);
        if used_history_tokens + cost > available_budget && !history_msgs.is_empty() {
            break;
        }
        used_history_tokens += cost;
        history_msgs.push(PromptMessage {
            role: msg.role(),
            content,
        });
    }
    history_msgs.reverse();

    let mut prompt = Vec::with_capacity(history_msgs.len() + 2);
    if !system_content.trim().is_empty() {
        prompt.push(PromptMessage {
            role: MessageRole::System,
            content: system_content,
        });
    }
    prompt.extend(history_msgs);
    if !post_history.trim().is_empty() {
        prompt.push(PromptMessage {
            role: MessageRole::System,
            content: post_history,
        });
    }

    prompt
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CardSpec, CharacterBookEntry, ChatMessage};

    #[test]
    fn assembles_prompt_with_macros_lore_and_history_budget() {
        let mut card = CharacterCard::new(
            "Seraphina",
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
        assert!(prompt[0].content.contains("Seraphina guards the archive for Alex."));
        assert!(prompt[0].content.contains("The vault contains ancient scrolls."));
        assert_eq!(prompt[1].role, MessageRole::User);
        assert_eq!(prompt[1].content, "Open the vault.");
        assert_eq!(prompt[2].content, "Stay in character as Seraphina.");
    }
}
