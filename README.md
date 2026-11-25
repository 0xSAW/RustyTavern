# RustyTavern

> A high-performance, single-binary Rust port of [SillyTavern](https://github.com/SillyTavern/SillyTavern) designed for low memory footprint, zero Node.js dependencies, and clean modular architecture.

![Status](https://img.shields.io/badge/status-Phase%200%20%E2%80%94%20Foundation-blue)
![Rust](https://img.shields.io/badge/rust-2024%20edition-orange)
![License](https://img.shields.io/badge/license-AGPL--3.0--or--later-green)

---

## Project Goals

- **Zero-Dependency Distribution:** Compile to a single native executable—no Node.js, `npm`, or `node_modules` required.
- **Lower Resource Footprint:** Reduce idle RAM usage and startup time compared to Node.js / Electron wrappers.
- **Full Data Compatibility:** Drop-in compatibility with existing SillyTavern `config.yaml`, V1/V2/V3 PNG character cards, `.jsonl` chat histories, and Lorebooks.
- **Fast Prompt & RAG Pipelines:** Leverage Rust (`tokio`, `serde`, `rayon`) for rapid JSONL streaming, World Info scanning, tokenization, and local vector search.
- **Modular Clean Architecture:** Separate pure domain logic (`st-domain`) from HTTP/WebSocket transport (`st-server`) and storage adapters.

---

## Development Progress

| Phase | Milestone | Status | Tasks |
| :--- | :--- | :--- | :---: |
| **Phase 0** | Foundation & Tooling | 🔄 In Progress | `3 / 4` |
| **Phase 1** | Storage & Data Compatibility | ⏳ Not Started | `0 / 4` |
| **Phase 2** | Core Server & Frontend Serving | ⏳ Not Started | `0 / 3` |
| **Phase 3** | Prompt Engine & Lorebooks | ⏳ Not Started | `0 / 4` |
| **Phase 4** | LLM API Connectors & Streaming | ⏳ Not Started | `0 / 3` |
| **Phase 5** | Extras, Extensions & Packaging | ⏳ Not Started | `0 / 4` |

See [PROGRESS.md](./PROGRESS.md) for the live status & activity log, and [ROADMAP.md](./ROADMAP.md) for technical details.

---

## Tasks & Roadmap

### Phase 0 — Foundation & Tooling
- [x] Initialize Cargo workspace (`st-domain`, `st-server`) and Git repository (`main`)
- [x] Verify offline build and initial unit tests (`cargo test`, `cargo run -p st-server`)
- [x] Push initial repository to GitHub (`0xSAW/RustyTavern`)
- [ ] Lock in Phase 1 architectural decisions & add core crates (`tokio`, `axum`, `serde`, `reqwest`, `tracing`)

### Phase 1 — Storage & Data Compatibility
- [ ] `config.yaml` and `settings.json` loader / writer
- [ ] PNG metadata chunk (`tEXt` / `iTXt` `chara` & `ccv3`) parser and writer for V1/V2/V3 character cards
- [ ] Streaming `.jsonl` chat history parser and atomic writer
- [ ] Multi-user directory layout (`data/<user>/...`) matching upstream SillyTavern

### Phase 2 — Core Server & Frontend Serving
- [ ] Serve static web UI assets (`public/`)
- [ ] Implement core REST endpoints (`/api/ping`, `/api/characters/*`, `/api/chats/*`, `/api/settings/*`)
- [ ] Security middleware (CSRF protection, basic auth, IP whitelist)

### Phase 3 — Prompt Engine & Lorebooks (World Info)
- [ ] Macro substitution engine (`{{user}}`, `{{char}}`, `{{random:...}}`, etc.)
- [ ] World Info / Lorebook keyword & regex scanner with recursion and token budgeting
- [ ] Tokenizer abstractions (`tiktoken-rs` / HuggingFace tokenizers)
- [ ] Prompt assembly pipeline (system prompt, character card, lorebooks, chat history, post-history)

### Phase 4 — LLM API Connectors & Streaming
- [ ] Unified SSE / WebSocket streaming proxy with request abort/cancellation
- [ ] Chat Completion adapters (OpenAI-compatible, Anthropic Claude, Google Gemini, OpenRouter, Ollama)
- [ ] Text Completion adapters (KoboldCpp, Text Generation WebUI, llama.cpp server)

### Phase 5 — Extras, Extensions & Packaging
- [ ] Local vector / RAG support (embeddings & similarity search)
- [ ] TTS / STT / Image Generation adapter endpoints
- [ ] Optional Tauri v2 desktop / mobile wrapper
- [ ] Cross-platform release builds (Windows `.exe`, Linux, macOS)

---

## Workspace Layout

```text
RustyTavern/
├── Cargo.toml              # Workspace manifest
├── README.md               # Project overview & progress tracker
├── ROADMAP.md              # Phased development plan
├── PROGRESS.md             # Detailed milestone status & activity log
└── crates/
    ├── st-domain/          # Pure domain models (cards, chats, lorebooks, macros)
    └── st-server/          # HTTP/WebSocket server binary and API layer
```

---

## Quickstart

```powershell
# Run unit tests
cargo test --target-dir D:\Repos\RustyTavern\target

# Run the server bootstrap
cargo run -p st-server --target-dir D:\Repos\RustyTavern\target
```
