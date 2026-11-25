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
- [x] `st-storage`: `UserStore` for `data/<user>/characters`, `chats`, `worlds`, `settings.json`, and `secrets.json` (API keys) with in-place PNG card updates.
- [x] `st-llm`: Streaming SSE client (`reqwest`) for OpenAI-compatible (Ollama/llama.cpp/vLLM/OpenAI), Anthropic Claude, and Google Gemini with user abort support.
- [x] `st-desktop`: Tauri v2 desktop app + lightweight Chat Botting UI with token streaming, stop/regenerate, swipes (`◀/▶`), inline message edit/delete, and PNG card editing.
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
