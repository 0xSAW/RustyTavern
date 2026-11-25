# RustyTavern Development Roadmap

This project is structured as a phased, AI-implemented / human-directed port of SillyTavern to Rust.

## Phase 0 — Foundation & Tooling (Current)
- [x] Initialize Cargo workspace (`st-domain`, `st-server`) and Git repository.
- [ ] Lock in architectural decisions (backend-only vs. Tauri desktop, upstream frontend parity vs. new UI).
- [ ] Add core async/HTTP/serialization crates (`tokio`, `axum`, `serde`, `serde_json`, `reqwest`, `tower-http`, `tracing`).

## Phase 1 — Storage & Data Compatibility
- [ ] `config.yaml` / `settings.json` loader and writer.
- [ ] PNG metadata chunk (`tEXt` / `iTXt` `chara` / `ccv3`) reader & writer for V1/V2/V3 character cards.
- [ ] `.jsonl` chat history streaming parser and atomic writer.
- [ ] User/multi-user directory layout (`data/<user>/...`) compatible with upstream SillyTavern.

## Phase 2 — Core Server & Frontend Serving
- [ ] Serve static web UI assets (upstream `public/` or bundled assets).
- [ ] Implement core REST endpoints (`/api/characters/*`, `/api/chats/*`, `/api/settings/*`, `/api/ping`).
- [ ] CSRF / basic auth / whitelist middleware matching SillyTavern security defaults.

## Phase 3 — Prompt Engine & Lorebooks (World Info)
- [ ] Macro substitution engine (`{{user}}`, `{{char}}`, `{{random:...}}`, etc.).
- [ ] World Info / Lorebook keyword & regex scanner with recursion and token-budgeting.
- [ ] Tokenizer abstractions (tiktoken-rs / HuggingFace tokenizers).
- [ ] Prompt assembly pipeline (system prompt, character card, lorebooks, chat history, post-history instructions).

## Phase 4 — LLM API Connectors & Streaming
- [ ] Unified streaming proxy (SSE / WebSockets) with abort/cancel support.
- [ ] Chat Completion adapters (OpenAI-compatible, Anthropic Claude, Google Gemini, OpenRouter, Ollama).
- [ ] Text Completion adapters (KoboldCpp, Text Generation WebUI / oobabooga, llama.cpp server).

## Phase 5 — Extras, Extensions & Packaging
- [ ] Local vector/RAG (embeddings & similarity search).
- [ ] TTS / STT / Image-Gen adapter endpoints.
- [ ] Optional Tauri v2 desktop/mobile wrapper.
- [ ] Release CI (Windows `.exe`, Linux, macOS single-binary builds).
