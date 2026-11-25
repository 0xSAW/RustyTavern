# RustyTavern — Progress Tracker

**Repository:** `D:\Repos\RustyTavern`  
**Branch:** `main`  
**Last Updated:** 2026-11-24

---

## Phase Overview

| Phase | Name | Status | Progress |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Foundation & Tooling | Complete | 4 / 4 |
| **Phase 1** | Storage & Data Compatibility | In Progress | 3 / 4 |
| **Phase 2** | Desktop App Shell (Tauri v2) & UI | Complete | 3 / 3 |
| **Phase 3** | Prompt Engine & Lorebooks | In Progress | 3 / 4 |
| **Phase 4** | LLM API Connectors & Streaming | In Progress | 2 / 3 |
| **Phase 5** | Mode Launcher, Extras & Packaging | Not Started | 0 / 4 |

---

## Current Milestone: Phase 2 Complete + Phase 3/4 Core Engine

- [x] `st-domain`: SillyTavern V1/V2/V3 Character Card models, PNG `chara`/`ccv3` parser/writer, `.jsonl` `ChatTranscript`, macro substitution (`macros.rs`), World Info scanner (`lorebook.rs`), and prompt assembler (`prompt.rs`).
- [x] `st-storage`: `UserStore` for `data/<user>/characters`, `chats`, `worlds`, `backgrounds`, `User Avatars`, `images`, `settings.json`, `secrets.json`, and `ui_state.json` (tags, personas, preferences).
- [x] `st-llm`: Streaming SSE client (`reqwest`) for OpenAI-compatible (Ollama/llama.cpp/vLLM/OpenAI), Anthropic Claude, and Google Gemini with user abort support.
- [x] `st-desktop`: Tauri v2 desktop app with **SAW MODERN UI** ported from `st-character-manager` (Instagram left sidebar, grouped Recent Conversations Main Menu with bulk delete, Fullscreen Character & Persona Manager, tri-state tag filtering & color manager, inline card/greeting editing, per-character backgrounds, dialogue colorizer, gallery lightbox, and SillyTavern-style Generation/API/Formatting/World Info/Backgrounds/Extensions drawers).
- [ ] Remaining: `config.yaml` + multi-user switcher, exact `tiktoken` tokenizers, Text Completion adapters (KoboldCpp/oobabooga), and Phase 5 Mode Launcher.

---

## Active Decisions

- **Form Factor:** Mode launcher at startup (Desktop App vs. Local Browser Server).
- **Development Order:** Focus on the **Desktop App** first, then expose the local browser server mode once core app features are solid.

---

## Activity Log

### 2026-11-24
- Created `D:\Repos\RustyTavern` Cargo workspace (`st-domain`, `st-server`).
- Added initial `CharacterCard` / `CardSpec` domain types and passing unit test.
- Added [ROADMAP.md](./ROADMAP.md), [README.md](./README.md), [.gitignore](./.gitignore), and `PROGRESS.md`.
- Ported **SAW MODERN UI** (`st-character-manager`) into `crates/st-desktop/ui/` along with `st-storage` / Tauri IPC support and SillyTavern-style default placeholder drawers.
- Polished UI port (Tag Manager, Persona options, background previews, quote colorizer regex, textarea auto-resize, Escape/click-outside drawers) and bundled 96 official SillyTavern Context, Instruct, System Prompt, Reasoning, and Sampler profiles for local LLMs.
- Fixed Character Card Manager & Tag Manager colorpickers with an in-app HSV + swatch popover, implemented SillyTavern-style `[data-cc-null]` Chat Completion locking in Advanced Formatting, wiped placeholder clutter from Settings/World Info down to working controls, added DeepSeek API (`deepseek-chat` / `deepseek-reasoner` SSE reasoning support), and isolated secrets per-machine with untracked local dev overrides (`DEEPSEEK_API_KEY` / `secrets.local.json`).
- Implemented non-destructive **Port Data from SillyTavern** copier (Backgrounds, Characters, Personas, LoreBooks, Advanced Formatting presets, and Chat Generation OpenAI/TextGen presets) with folder browser + scan report, plus **Purge All Data & Reset Defaults** and `openai` Chat Generation preset support.
