# RustyTavern

> A high-performance, single-binary Rust port of [SillyTavern](https://github.com/SillyTavern/SillyTavern) designed for low memory footprint, zero Node.js dependencies, and clean modular architecture.

![Status](https://img.shields.io/badge/status-Phase%203%20%26%204%20%E2%80%94%20Prompt%20Engine%20%26%20LLM%20Streaming-blue)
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
| **Phase 0** | Foundation & Tooling | ✅ Complete | `4 / 4` |
| **Phase 1** | Storage & Data Compatibility | 🔄 In Progress | `3 / 4` |
| **Phase 2** | Desktop App Shell (Tauri v2) & UI | ✅ Complete | `3 / 3` |
| **Phase 3** | Prompt Engine & Lorebooks | 🔄 In Progress | `3 / 4` |
| **Phase 4** | LLM API Connectors & Streaming | 🔄 In Progress | `2 / 3` |
| **Phase 5** | Mode Launcher, Extras & Packaging | ⏳ Not Started | `0 / 4` |

See [PROGRESS.md](./PROGRESS.md) for the live status & activity log, and [ROADMAP.md](./ROADMAP.md) for technical details.

---

## Tasks & Roadmap

### Phase 0 — Foundation & Tooling
- [x] Initialize Cargo workspace (`st-domain`, `st-server`) and Git repository (`main`)
- [x] Verify offline build and initial unit tests (`cargo test`, `cargo run -p st-server`)
- [x] Push initial repository to GitHub (`0xSAW/RustyTavern`)
- [x] Add core async/HTTP/serialization crates (`tokio`, `axum`, `serde`, `tower-http`, `tracing`, `thiserror`) and `/api/ping` bootstrap
- [x] Lock in architectural decisions: Desktop-first (`Tauri v2`) with a mode launcher (Desktop App vs. Local Browser Server) sharing `st-domain` / `st-server`

### Phase 1 — Storage & Data Compatibility
- [x] `settings.json` loader / writer (`st-storage`)
- [x] PNG metadata chunk (`tEXt` `chara` & `ccv3`) parser and writer for V1/V2/V3 character cards (`st-domain`)
- [x] `.jsonl` chat history parser and atomic writer (`st-domain`, `st-storage`)
- [ ] `config.yaml` loader / writer and full multi-user account management (`data/<user>/...`)

### Phase 2 — Desktop App Shell (Tauri v2) & UI
- [x] Initialize Tauri v2 desktop shell (`st-desktop`) wired to `st-domain` and `st-storage`
- [x] Port **SAW MODERN UI** (`st-character-manager`) with Instagram-style left sidebar, grouped Main Menu, Fullscreen Character & Persona Manager, tri-state tags, dialogue colorizer, per-character backgrounds, gallery lightbox, and SillyTavern-style drawer panels
- [x] Message editing, deletion, swipes (`◀/▶`), PNG/JSON card import/export/editing, and live streaming generation controls

### Phase 3 — Prompt Engine & Lorebooks (World Info)
- [x] Macro substitution engine (`{{user}}`, `{{char}}`, `{{random:...}}`, `{{roll:XdY}}`, etc.)
- [x] World Info / Lorebook keyword & regex scanner with recursion and token budgeting
- [ ] Exact model tokenizers (`tiktoken-rs` / HuggingFace tokenizers, currently using fast UTF-8 heuristic)
- [x] Prompt assembly pipeline (system prompt, character card, lorebooks, chat history, post-history)

### Phase 4 — LLM API Connectors & Streaming
- [x] Unified SSE streaming client (`st-llm`) with abort/cancellation support
- [x] Chat Completion adapters (OpenAI-compatible / Ollama / llama.cpp, OpenAI, Anthropic Claude, Google Gemini)
- [ ] Text Completion adapters (KoboldCpp, Text Generation WebUI, llama.cpp raw `/completion`)

### Phase 5 — Mode Launcher, Extras & Packaging
- [ ] Startup launcher allowing the user to choose **Desktop App** or **Local Browser Server**
- [ ] Local vector / RAG support (embeddings & similarity search)
- [ ] TTS / STT / Image Generation adapter endpoints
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
    ├── st-domain/          # Pure domain models, PNG/JSONL parsers, macros, lorebooks, prompt builder
    ├── st-storage/         # SillyTavern-compatible data/<user>/ atomic storage & secrets.json
    ├── st-llm/             # Streaming LLM API connectors (OpenAI-compatible, Claude, Gemini)
    ├── st-desktop/         # Tauri v2 desktop app + lightweight Chat Botting UI
    └── st-server/          # HTTP/WebSocket server binary (Phase 5 browser mode)
```

---

## Quickstart

```powershell
# Run all workspace tests
cargo test --offline --target-dir D:\Repos\RustyTavern\target

# Launch the RustyTavern Desktop App
cargo run -p st-desktop --offline --target-dir D:\Repos\RustyTavern\target

# Run the standalone HTTP server bootstrap
cargo run -p st-server --offline --target-dir D:\Repos\RustyTavern\target
```
