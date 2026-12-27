//! Deterministic offline prompt benchmark. No model calls or user data.
use st_domain::{
    AdvancedFormattingConfig, CardSpec, CharacterCard, ChatMessage, ChatTranscript, MessageRole,
    PromptAssemblyConfig, assemble_prompt_with_trace,
};
use std::time::Instant;

fn main() {
    let card = CharacterCard::new("Aria", "Archivist", "Hello", CardSpec::V3).unwrap();
    for size in [100, 1_000, 10_000] {
        let mut chat = ChatTranscript::default();
        for n in 0..size {
            let (role, who) = if n % 2 == 0 {
                (MessageRole::User, "Alex")
            } else {
                (MessageRole::Assistant, "Aria")
            };
            chat.messages.push(ChatMessage::new(role,who,
                format!("La llave de bronce sigue en el archivo. Revisemos el estante {n} antes de irnos.")));
        }
        for rag_enabled in [false, true] {
            let cfg = PromptAssemblyConfig {
                max_context_tokens: 4096,
                max_response_tokens: 512,
                formatting: Some(AdvancedFormattingConfig {
                    rag_enabled,
                    ..Default::default()
                }),
                ..Default::default()
            };
            let mut samples = Vec::new();
            for _ in 0..7 {
                let start = Instant::now();
                let (_, _, trace) = assemble_prompt_with_trace(&card, &[], &chat, &cfg);
                samples.push(start.elapsed());
                assert!(trace.prompt_tokens <= 3584);
            }
            let cold = samples.remove(0);
            samples.sort();
            println!(
                "{size} messages | rag={rag_enabled} | first={cold:?} | warm={:?}",
                samples[3]
            );
        }
    }
}
