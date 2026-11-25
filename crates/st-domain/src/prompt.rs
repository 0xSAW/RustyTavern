//! Prompt assembly pipeline combining system instructions, World Info,
//! character definition, chat history, and post-history instructions.

use serde::{Deserialize, Serialize};

use crate::{
    CharacterBook, CharacterCard, ChatTranscript, MacroContext, MessageRole, scan_lorebooks,
    substitute_macros,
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
/// and the current chat transcript.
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

    let mut system_sections: Vec<String> = Vec::new();
    let effective_sys = if card.data.system_prompt.trim().is_empty() {
        expand(&cfg.system_prompt)
    } else {
        expand(&card.data.system_prompt)
    };
    if !effective_sys.trim().is_empty() {
        system_sections.push(effective_sys);
    }

    for entry in &lore.before_char {
        system_sections.push(expand(entry));
    }

    if !card.data.description.trim().is_empty() {
        system_sections.push(format!(
            "[{}'s Description]\n{}",
            card.data.name,
            expand(&card.data.description)
        ));
    }
    if !card.data.personality.trim().is_empty() {
        system_sections.push(format!(
            "[{}'s Personality]\n{}",
            card.data.name,
            expand(&card.data.personality)
        ));
    }
    if !card.data.scenario.trim().is_empty() {
        system_sections.push(format!("[Scenario]\n{}", expand(&card.data.scenario)));
    }

    for entry in &lore.after_char {
        system_sections.push(expand(entry));
    }

    if !cfg.persona_description.trim().is_empty() {
        system_sections.push(format!(
            "[{}'s Persona]\n{}",
            cfg.user_name,
            expand(&cfg.persona_description)
        ));
    }

    if !card.data.mes_example.trim().is_empty() {
        system_sections.push(format!(
            "[Example Dialogue]\n{}",
            expand(&card.data.mes_example)
        ));
    }

    let system_content = system_sections.join("\n\n");
    let post_history = expand(&card.data.post_history_instructions);

    let available_budget = cfg
        .max_context_tokens
        .saturating_sub(cfg.max_response_tokens)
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
