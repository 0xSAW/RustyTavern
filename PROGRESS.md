# RustyTavern — Progress Tracker

**Repository:** `RustyTavern`  
**Branch:** `main`  
**Last Updated:** 2026-11-25

---

## Phase Overview

| Phase | Name | Status | Progress |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Foundation & Tooling | Complete | 4 / 4 |
| **Phase 1** | Storage & Data Compatibility | Complete | 4 / 4 |
| **Phase 2** | Desktop App Shell (Tauri v2) & UI | Complete | 3 / 3 |
| **Phase 3** | Prompt Engine & Lorebooks | Complete | 4 / 4 |
| **Phase 4** | LLM API Connectors & Streaming | Complete | 3 / 3 |
| **Phase 5** | Mode Launcher, Extras & Packaging | In Progress | 3 / 4 |

---

## Current Milestone: Phases 1–4 Complete + Phase 5 Core Features

- [x] `st-domain`: V1/V2/V3 Character Card models, PNG `chara`/`ccv3` parser/writer, `.jsonl` `ChatTranscript`, macro substitution (`macros.rs`), World Info scanner (`lorebook.rs`), model-family `TokenizerKind` (`tokenizer.rs`), local TF-IDF + char-trigram RAG search (`rag.rs`), and multimodal prompt assembler (`prompt.rs`).
- [x] `st-storage`: `config.yaml` (`ServerConfig`) + multi-user profile switcher (`data/<user>/...`), `UserStore` for characters, chats, worlds, backgrounds, avatars, gallery/chat-attachment images, `settings.json`, `secrets.json`, and `ui_state.json`.
- [x] `st-llm`: Streaming SSE client (`reqwest`) for OpenAI-compatible (Ollama/vLLM/OpenRouter/DeepSeek), Anthropic Claude, Google Gemini (with Vision multimodal image payloads), native KoboldCpp (`/api/extra/generate/stream`), native llama.cpp (`/completion`), oobabooga extended samplers, Image Generation (`/v1/images/generations`, A1111, Pollinations), and TTS (`/v1/audio/speech`).
- [x] `st-desktop` & `st-server`: Desktop shell + Axum Browser Server (`--server`, `--port`, `/api/config`, `/api/users`, `/api/characters`, `/api/settings`, `/api/worlds`, static UI) with embedded chat images (paste/drop/attach), gallery upload/delete, `/imagine`, `🔊` TTS read-aloud, and Vector RAG controls.
- [ ] Remaining: Automated cross-platform Release CI (Windows `.exe`, Linux, macOS).

---

## Active Decisions

- **Form Factor:** Mode launcher at startup (Desktop App vs. Local Browser Server).
- **Development Order:** Focus on the **Desktop App** first, then expose the local browser server mode once core app features are solid.

---

## Activity Log

### 2026-11-24
- Created the RustyTavern Cargo workspace (`st-domain`, `st-server`).
- Added initial `CharacterCard` / `CardSpec` domain types and passing unit test.
- Added [ROADMAP.md](./ROADMAP.md), [README.md](./README.md), [.gitignore](./.gitignore), and `PROGRESS.md`.
- Built the desktop UI shell in `crates/st-desktop/ui/` along with `st-storage` / Tauri IPC support and settings drawers.
- Added Tag Manager, Persona options, background previews, quote colorizer regex, textarea auto-resize, Escape/click-outside drawers, and bundled 96 Context, Instruct, System Prompt, Reasoning, and Sampler profiles for local LLMs.
- Fixed Character Card Manager & Tag Manager colorpickers with an in-app HSV + swatch popover, implemented `[data-cc-null]` Chat Completion locking in Advanced Formatting, wiped placeholder clutter from Settings/World Info down to working controls, added DeepSeek API (`deepseek-chat` / `deepseek-reasoner` SSE reasoning support), and isolated secrets per-machine with untracked local dev overrides (`DEEPSEEK_API_KEY` / `secrets.local.json`).
- Implemented non-destructive external data importer (Backgrounds, Characters, Personas, LoreBooks, Advanced Formatting presets, and Chat Generation OpenAI/TextGen presets) with folder browser + scan report, plus **Purge All Data & Reset Defaults** and `openai` Chat Generation preset support.

### 2026-11-25
- **Phase 1 Complete:** Added `config.yaml` parser/writer (`st-storage/src/config.rs`) and multi-user profile switcher (`data/<user>/...`) in Settings & `st-server`.
- **Phase 3 Complete:** Implemented model-family `TokenizerKind` counters (`st-domain/src/tokenizer.rs`) wired to `#af-tokenizer` and prompt budgeting, plus pure-Rust TF-IDF + char-trigram cosine RAG memory (`st-domain/src/rag.rs`) toggled inside Global Lorebooks (`#WorldInfo`).
- **Phase 4 Complete:** Added native KoboldCpp (`/api/extra/generate/stream` + `/api/v1/model`), native llama.cpp (`/completion`), oobabooga extended samplers, and Vision multimodal image attachments (`PromptImage`) for OpenAI-compatible, Anthropic Claude, and Google Gemini connectors.
- **Image Embedding & Phase 5 Extras:** Upgraded chat image embedding (`data:image/...` Markdown + `extra.attachments`, composer `📎` attach / paste / drag-drop), Character Gallery upload & delete, `/imagine` image generation (`🎨`), `🔊` TTS read-aloud, and `st-server` REST API + `--server` / `--port` Browser Mode Launcher.

### 2026-12-22
- **Chat swipe & lorebook UI pass:** the `▶` swipe arrow on the last assistant message now generates a new swipe when you are already on the final one (same path as Regenerate, with the in-place `n+1/n+1` streaming counter), and the `◀ n/n ▶` controls are visible on the last bubble even with a single swipe, disabled mid-generation and clamped elsewhere. The character Lorebook tab now loads a character's linked world (`char.linked_world` → `get_world`) instead of showing an empty list, with source switching between embedded book and linked world, active/constant/disabled badges, a filter box and expand/collapse for long entries. The World Info drawer is wider with clearer book rows (entry/constant/token chips, labelled Edit/Delete), and the entry editor is a two-pane layout with a scrollable entry list and a roomy right-side form that keeps unsaved edits across entry switches and deletes.
- **Embedded lorebook editing & single-scan lorebooks:** the character Lorebook tab can now edit the card's embedded `character_book` through a shared two-pane editor (`ui/lore-editor.js`, also used by Global Lorebooks) with add/edit/reorder/delete, writing back through `save_character_card` so the PNG card keeps every untouched field and extension (serde catch-alls on `CharacterCardData`, `CharacterBookEntry`, `WorldInfoEntryJson` and `WorldInfoBook`, covered by JSON and PNG round-trip tests). The tab states the effective source (linked world vs card copy), warns before editing a copy that a linked world shadows, and offers one-click “Copy linked world → card”. Prompt assembly now scans a character book once even when the same book also arrives as an active world (declared `extensions.world` link, or same trimmed/case-insensitive name with identical entries), so linked + enabled lorebooks no longer double-inject. New tests: `st-domain` prompt dedupe cases and an `st-storage` PNG round-trip for embedded-book edits (39 total).

### 2026-12-22 — Pre-release polish: generation, server access, CI
- **Partial replies survive a network drop:** `st_llm::stream_completion` keeps the text already streamed when the connection dies mid-response and returns it marked `aborted` + `interrupted` (the same path a manual Stop already used) instead of discarding everything; only a stream that produced no text at all is still an error. The reply is saved with `extra.partial` / `extra.stream_error` so the transcript keeps the cut-off message, the UI shows its "partial reply kept" toast and skips the reply-ready notification. Summary/impersonate/compaction paths report `Stream interrupted: <reason>` rather than "stopped". The SSE framing and aggregation moved into `StreamAggregator` with tests for a mid-stream failure, an open reasoning block and a failure before any text.
- **Browser server access is enforced in code:** `st-server` refuses to start (exit 2, explicit log line) if `listen: true` meets `whitelistMode: false` or an empty whitelist, and the new `guard_access` middleware rejects non-allowlisted peers, non-loopback `Host` headers on a loopback bind (DNS rebinding) and non-allowlisted cross-origin `Origin` values. Loopback stays the default bind. The documented `whitelist` in `config.yaml` is now actually read.
- **CI:** `.github/workflows/ci.yml` runs rustfmt (st-llm/st-server/st-desktop), clippy `-D warnings` on the same crates and `cargo test --workspace` on Ubuntu with the Tauri system packages, caching the cargo registry. st-domain/st-storage are excluded from the fmt and clippy jobs because they are not rustfmt-clean yet; the jobs widen to `--workspace` once that formatting pass lands.
- **Data-layer pass (separate branch, merged the same day):** serde catch-alls so cards and worlds keep unknown fields through load/save (F-01), working multi-segment image subfolders for chat attachments and `/imagine` (F-02), durable `atomic_write` that never deletes the target first (F-07), memoized chat metadata so listing stops re-parsing every `.jsonl` (F-04), avatar re-encoding skipped on refreshes (F-09), compiled-once macro regexes (F-10) and a cached RAG corpus (F-11).
- **Tests:** the suite is green (`cargo test --workspace`); 58 passing at the merge of this pass with the data-layer branch on 2026-12-22.

### 2026-12-22 — v0.1.0 release packaging (Windows x64)
- **Release workflow:** `.github/workflows/release.yml` triggers on a `v*` tag and on `workflow_dispatch`, builds `st-desktop` and `st-server` in release mode on `windows-latest` (a single matrix leg; the macOS/Linux entries are commented out and each is a one-line addition), zips them as `RustyTavern-<version>-windows-x64.zip` together with a `README.txt`, and publishes or updates the GitHub release with `contents: write` and `make_latest`. The release body is the checked-in `.github/release-notes/v0.1.0.md`.
- **Known packaging limits:** `bundle.active` is still false, so there is no installer and no auto-update — the release ships raw binaries. The zip bundles the `ui` folder next to `st-server.exe` so browser mode serves its page out of the box; the desktop binary has the UI embedded.
- **Docs:** new Download section in the README (Windows x64 asset, unsigned-build and source-archive notes) and per-platform caveats in the release notes.

### 2026-12-22 — Lorebook transparency: per-reply context traces, hybrid modes, inspector UI
- **Every reply records what its prompt was made of.** `st-domain` assembles through `assemble_prompt_with_trace`, which returns a `ContextTrace` (mode, lorebook budget/used tokens, per-section token costs, each injected entry with book/title/origin `keyword|constant|recursive|semantic`/position/tokens/`shortened`, budget drops and the scored semantic candidates). `st-desktop` stores it as `extra.context_traces[i]` aligned with the swipe list, mirrors the active swipe into `extra.context_trace`, and restores it on swipe switch/regenerate/delete, so provenance always describes the reply on screen.
- **Hybrid retrieval.** Formatting gains `lore_mode` (`faithful` default / `balanced` / `wide`), `semantic_cap` (3), `semantic_min_score` (0.35) and `shorten_repeats`. Faithful is byte-identical to the previous scan; Balanced appends up to `semantic_cap` similarity hits from the entries keywords missed; Wide does the same with a deeper scan (12) and a 1200-token budget. Entries that fired within the last four turns are re-sent shortened (first sentence) instead of in full.
- **Inspector UI (opt-in).** A new `UiPrefs.context_advanced` flag (off by default, `serde(default)` so old `ui_state.json` files load) adds a `ctx` button to every assistant bubble that opens a per-message panel — budget bar, injected entries with origin badges, dropped entries with reasons, recalled candidates with scores and the section token table. The chat context and lorebook popovers now report the last reply's live trace numbers and the current lore mode. The Global Lorebooks drawer carries the Faithful/Balanced/Wide selector next to the scan-depth and budget block, with a collapsed `Advanced` disclosure for semantic cap, minimum score and repeat shortening. The same drawer gains two debug instruments: a dry run that assembles one probe message in Faithful and Balanced (no model call, `simulate_lorebook_context`) and lists entries only in Faithful, only in Balanced, both, plus token totals, and a turn-over-turn comparison that diffs the last two traced replies of the open chat (entries fired, tokens spent, delta) to expose how a reply seeds the next turn. Inside the per-message inspector, a message with several swipes lists each swipe (lore tokens, entries, drops, deltas against the swipe being viewed) and lets you flip between them without leaving the panel, so a second swipe spending more context is visible rather than inferred.

### 2026-12-23 — Reasoning tags survive the way models actually write them
- **Think tags are parsed tolerantly.** A model can emit a zero-width space inside the tag (`<​think>`), and the old `/<(think|thought|reasoning)>/` never matched it, so the tag rendered as literal text with the thought spilling into the bubble (one real reply leaked `<`, its image and a half-written `</think`). Markup is now normalised first — U+200B, U+200C and U+FEFF are dropped only where they sit inside a tag, never from prose, and ZWJ is untouched so emoji sequences stay intact — and the tag patterns accept attributes, padding, mixed case and the `think|thinking|thought|reasoning` family. Escaped `&lt;think&gt;` is recognised as a block instead of printed as entities, the configured `reasoning.prefix`/`suffix` are normalised the same way, a block whose closing tag is still being typed keeps its panel, an unclosed block becomes a live "Thinking…" panel while streaming (and a finished "Thought Process" otherwise), and a final sweep folds any surviving marker into a panel so nothing tag-shaped reaches the bubble. Thought bodies now render through the inline formatter, so an image inside a reasoning block shows as media instead of a raw data URL. `stripThinkingTags` and the quick-delete raw index map use the same tolerant matching.
- **The reply is never hidden by an unclosed thought block.** When a model opens a reasoning block and never closes it, the scene it writes inside that block is no longer paneled away: on a finished reply the parser finds the seam at the first line after a paragraph break that reads like scene text (quoted dialogue, `*action*`, a dash or bracket beat, or "Name says/does…"), panels only the reasoning above it and leaves the rest visible; with no detectable seam the text renders as prose with the marker dropped, because a stray marker is a smaller failure than an invisible reply. Streaming keeps the live "Thinking…" panel.
- **The chat scrolls with the reader, not against them.** Following a stream is now conditional on the reader being pinned to the bottom, and intent beats position: wheel-up, touch drag, ArrowUp/PageUp/Home and scrollbar drags release the pin immediately, the scroll handler ignores the app's own programmatic follows so a coalesced scroll cannot re-pin, and re-renders preserve the reader's position while unpinned. The "Jump to Latest" pill is the way back.
- **Individual swipes can be deleted.** The bubble's `n/n` counter is now a small menu: *Delete this swipe* and *Delete all other swipes* (confirmed, looped newest-first while keeping the swipe you are reading, stopping at the first backend refusal). The context inspector's swipe rows carry the same action. Refusals (last swipe, out of range) surface as toasts instead of no-ops, a message down to its last swipe offers deleting the whole message instead, the neighbouring swipe becomes the visible one, the chat keeps the reader's scroll position, and every affordance is disabled while a reply is generating.
- **Dialogue colour stays inside the quotes.** The quote wrapper used to demand the same delimiter on both ends, so `"…curly-closed` text paired the first straight quote with the next *straight* quote further down and swallowed an `*action*` beat into `<q>`; the dialogue-colour rules then painted the beat in the character's colour. Quotes now pair by role — straight, curly or low quote opens, the next delimiter closes, whichever glyph it is — an unmatched opener stays plain text instead of wrapping the rest of the reply, and `*beat*` emphasis is converted after the quotes so narration outside a quote is always `<em>` and never coloured.
