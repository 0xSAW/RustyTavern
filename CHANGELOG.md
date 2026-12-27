# 0.1.1 · Desktop

- Preserve Unicode across SSE reads. Keep internal reasoning markers out of normal history.
- Add a V2 prompt and optional styles. Apply V2 to recognized built-in text from Settings. Existing files are preserved during seeding.
- Add speaker-specific Quick Memories. Prefix a note with [private:Aria] to send that note only on Aria's turns. The exact card name is required. This is a narrative filter. Other sources such as chat history or a shared summary may still contain the fact.
- Limit dialogue recall to overflow history. World Info continues to use keyword and configurable semantic lore scanning. Limit recalled dialogue to a fifth of the available history budget and keep the last two turns.
- Track model family per reply and swipe. Settings offers manual correction for the active model and refresh. Hugging Face stays opt-in. Existing chats without snapshots use name-based inference.
- Open the command palette with Ctrl+K to find actions and messages in the current conversation. Choose Standard, Immersive or Advanced under Appearance. Text drafts are in memory for the current session. Long conversations initially show 100 messages.
- Run UI tests from crates/st-desktop/tests. The runtime has no Node or jsdom dependency.
