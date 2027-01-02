# 1.1.5 - New notification sounds and native Windows tools

## Reply notifications

- Choose from six original sounds in **Completion Sound**. Drop, Wood, Crystal, Bubbles, Velvet and Feather play locally when a reply finishes. Use **Test** to preview a sound at your selected volume.
- Velvet is the default for new profiles and replaces retired sound choices. Profiles saved as muted stay muted. Select Velvet manually to enable it on those profiles.
- Keep your custom audio, volume and window focus settings. The previous bundled sounds are no longer included.

## Windows and server

- Folder selection, profile export and system speech now use Windows APIs directly. Spoken text stays in the app and the Windows speech engine.
- The optional server serves the file formats shipped with the interface and supports partial audio requests and cache validation. Its general file type database is no longer needed.
- Diagnostic logs now omit provider response bodies, model request URLs, profile names and other details that could appear in shared troubleshooting logs.

# 1.1.4 - Desktop and Browser Mode

Changes since 1.1.3.

## Stories and chapters

- Start a new chat to create an independent story. Reusing a character card and its lorebook starts with a clean summary, Quick Memories and canon.
- Rename stories and chapters separately. Continue a story through Wipe & Continue, or fork at a specific message to explore a different outcome.
- Choose **Fork with another character** from a solo chapter's context menu to switch cards while keeping the branch's history.
- Reorder chapters by dragging or with the keyboard. Chapter order, renaming, archiving and restoring are independent of narrative ancestry. Archived chapters retain their places in the saved order.
- Use **Collections** to keep older chats grouped by card, or **By story** to see separate continuities. The view preference and chapter order are saved per profile. Grouping alone never shares events.
- Home now checks that it is still active before applying a delayed refresh. Opening a chat while Home loads keeps that chat on screen.

## Canon Events

- Add an event from Home or directly from a message. Set the title, description, keywords, chapter and origin message. Edit or remove events from the collection.
- Press Enter or comma to create a keyword tag. Paste a comma-separated or multiline list to add multiple tags. Multiword phrases stay together. Empty entries and exact duplicates are ignored. Remove individual tags with the cross button. Saving also accepts the last typed phrase.
- The origin picker shortens long speaker names and messages. The editor fits the dialog width and keeps the full source message intact.
- Matching runs locally against recent scene text. Only eligible events in the active branch can use the remaining context and lore budget. Unmatched events add zero prompt tokens. Retrieval requires no additional model call.
- The message inspector identifies canon hits, matched keywords, origin message number and token cost for each recorded reply or swipe.
- The inspector shows context statistics and canon hits first. Dropped lore entries, semantic candidates and the detailed prompt breakdown are expandable. Keyword-matched canon events that exceed the available budget are reported separately, without being injected. Fixed token counts and position labels when inspecting stored replies and preserved the correct provenance of each swipe.
- A fork inherits events through its cut point. Wipe & Continue preserves prior events alongside its summary. A different swipe or an edited source can invalidate the original message match. Sibling branches keep their own events.
- Earlier forks filter later summaries and Quick Memories. Messages hidden by automatic summarization can return when the corresponding summary is excluded.

## Library and prompt assembly

- Search books by title, file, category or linked character. Mark favorites and filter by active status or category. Keep embedded books on their cards.
- Books and Advanced are the main Library views. Use the existing reply inspector for generation details. Legacy story flags remain readable internally.
- Added entry priority, excluded keywords and whole-word matching. Book-specific budgets and recursive settings are applied independently. Repeat detection distinguishes entries across books.
- Added the Rusty-Tavern-AI-Guidance chat preset for eligible default configurations. Existing custom prompts remain in place.
- Both completion modes expose temperature, Top P, Top K, Min P, frequency, presence and repetition penalties. Explicit zero values survive editing and Featherless request generation. Provider support varies.

## Model switching and reply details

- Search and manage model history separately for each provider in API Connections. Quick Swap shows 1-10 alternatives, with three by default. Changing the shortcut limit keeps the full history.
- Improved custom model icon editing, cancellation and recovery after failed saves. Model appearance remains separate from model lineage.
- Thinking panels stay collapsed by default during streaming. The UI preserves manual expansion during updates and displays token counts with estimates marked.
- Inspect provider, model, input context, thinking time, thinking tokens and total output from the reply statistics control. Output includes reasoning without counting it twice.
- Reply notifications use the selected sound. Removed the desktop notification bubble.

## Interface and reliability

- Sort characters by import date in either direction. Editing a card preserves its recorded import date.
- Persona menu actions target the selected persona. Theme changes persist across profile switches and revert if saving fails.
- Added protections against browser and WebView autofill in editing controls.
- Browser Mode shares the story catalog, event editing and fork commands with desktop. Hidden or closed editors no longer block shared updates. Active edits and open dialogs still defer them.
- A failed initial render releases the generation lock. Interrupting Wipe & Continue leaves the original conversation available.

## Upgrade notes

- Story discovery writes a per-profile stories-v1.json index alongside the existing chats. Keep this file with the profile when making a manual backup. JSONL files alone do not contain the complete event catalog.
- Existing branches are linked when their recorded parent and copied messages can be verified. Ambiguous histories stay independent, even when displayed in the same collection.
- Legacy summaries and memories with no reliable origin may be omitted from an earlier fork. The source chat remains intact.

# 0.1.1 · Desktop

- Preserve Unicode across SSE reads. Keep internal reasoning markers out of normal history.
- Add a V2 prompt and optional styles. Apply V2 to recognized built-in text from Settings. Existing files are preserved during seeding.
- Add speaker-specific Quick Memories. Prefix a note with [private:Aria] to send that note only on Aria's turns. The exact card name is required. This is a narrative filter. Other sources such as chat history or a shared summary may still contain the fact.
- Limit dialogue recall to overflow history. World Info continues to use keyword and configurable semantic lore scanning. Limit recalled dialogue to a fifth of the available history budget and keep the last two turns.
- Track model family per reply and swipe. Settings offers manual correction for the active model and refresh. Hugging Face stays opt-in. Existing chats without snapshots use name-based inference.
- Open the command palette with Ctrl+K to find actions and messages in the current conversation. Choose Standard, Immersive or Advanced under Appearance. Text drafts are in memory for the current session. Long conversations initially show 100 messages.
- Run UI tests from crates/st-desktop/tests. The runtime has no Node or jsdom dependency.
