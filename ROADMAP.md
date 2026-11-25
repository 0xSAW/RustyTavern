# RustyTavern Development Roadmap

This project is structured as a phased, AI-implemented / human-directed port of SillyTavern to Rust.

## Phase 0 — Foundation & Tooling (Complete)
- [x] Initialize Cargo workspace (`st-domain`, `st-server`) and Git repository.
- [x] Lock in architectural decisions: Desktop-first (`Tauri v2`) with a mode launcher (Desktop App vs. Local Browser Server).
- [x] Add core async/HTTP/serialization crates (`tokio`, `axum`, `serde`, `serde_json`, `tower-http`, `tracing`, `thiserror`).

## Phase 1 — Storage & Data Compatibility
- [ ] `config.yaml` loader and writer / multi-user profile switcher.
- [x] `settings.json` and `secrets.json` loader and writer (`st-storage`).
- [x] PNG metadata chunk (`tEXt` `chara` / `ccv3`) reader & writer for V1/V2/V3 character cards (`st-domain`).
- [x] `.jsonl` chat history parser and atomic writer (`st-domain`, `st-storage`).

## Phase 2 — Desktop App Shell (Tauri v2) & UI (Complete)
- [x] Initialize Tauri v2 desktop shell (`st-desktop`) wired to `st-domain` / `st-storage`.
- [x] Lightweight Chat Botting UI (`crates/st-desktop/ui/`) with PNG import, card editor, chat list, and API settings.
- [x] Live message editing, deletion, swipes (`◀/▶`), and streaming generation controls.

## Phase 3 — Prompt Engine & Lorebooks (World Info)
- [x] Macro substitution engine (`{{user}}`, `{{char}}`, `{{random:...}}`, `{{roll:XdY}}`, etc.).
- [x] World Info / Lorebook keyword & regex scanner with recursion and token-budgeting.
- [ ] Tokenizer abstractions (`tiktoken-rs` / HuggingFace tokenizers).
- [x] Prompt assembly pipeline (system prompt, character card, lorebooks, chat history, post-history instructions).

## Phase 4 — LLM API Connectors & Streaming
- [x] Unified SSE streaming client (`st-llm`) with abort/cancel support.
- [x] Chat Completion adapters (OpenAI-compatible / Ollama / llama.cpp, OpenAI, Anthropic Claude, Google Gemini).
- [ ] Text Completion adapters (KoboldCpp, Text Generation WebUI / oobabooga, llama.cpp server).

## Phase 5 — Mode Launcher, Extras & Packaging
- [ ] Startup launcher allowing the user to choose **Desktop App** or **Local Browser Server**.
- [ ] Local vector/RAG (embeddings & similarity search).
- [ ] TTS / STT / Image-Gen adapter endpoints.
- [ ] Release CI (Windows `.exe`, Linux, macOS single-binary builds).
