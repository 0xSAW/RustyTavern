# RustyTavern

Local development version 0.1.1 · [Changes](CHANGELOG.md) · [Roleplay evaluation](RP-EVALUATION.md)

> A fast, single-binary Rust roleplay desktop & local server application built with **Tauri v2**, **Axum**, and **Vanilla ES Modules** — engineered for low memory footprint, zero Node.js runtime dependencies, instant UI navigation, and modern aesthetics.

![Status](https://img.shields.io/badge/status-Phase%205%20%E2%80%94%20Desktop%20%26%20Browser%20Server-blue)
![Rust](https://img.shields.io/badge/rust-2024%20edition-orange)
![Tests](https://img.shields.io/badge/tests-passing-brightgreen)
![License](https://img.shields.io/badge/license-AGPL--3.0--or--later-green)

---

## Download

Prebuilt binaries for **v0.1.0 (Windows x64)** are on the [Releases page](https://github.com/0xSAW/RustyTavern/releases) — unzip, run `RustyTavern.exe`, no runtime to install.

| Platform | Asset |
| :-- | :-- |
| Windows 10/11 x64 | `RustyTavern-0.1.0-windows-x64.zip` |

The zip contains the desktop app (`RustyTavern.exe`), the optional browser server (`st-server.exe`) with the `ui/` folder it serves, and a `README.txt` with the run instructions.

- The build is not code-signed, so SmartScreen needs "More info" → "Run anyway".
- There is no installer and no auto-update yet; it is a plain binary in a zip.
- **macOS and Linux builds are planned but not published yet** — nothing to download for them today. `st-server` is loopback-only by default and has no authentication.

Source code ships with every release as the automatically attached **Source code (zip)** / **Source code (tar.gz)** archives, and the repository itself is browsable at [github.com/0xSAW/RustyTavern](https://github.com/0xSAW/RustyTavern). To build from source: `cargo build --release -p st-desktop -p st-server`.

---

## Why RustyTavern?

- **Zero Runtime Bloat:** Compiles to native Rust binaries (`st-desktop` & `st-server`). No Node.js, `npm`, or `node_modules` required to run.
- **Responsive UI & Low Resource Usage:** Lazy async image decoding, client-side WebP attachment optimization, and `requestAnimationFrame`-coalesced token streaming.
- **Standard Roleplay Data Format Support:** Supports `config.yaml`, V1/V2/V3 PNG character cards (`chara` / `ccv3` `tEXt` chunks), `.jsonl` transcripts, World Info lorebooks, and Context / Instruct / System Prompt / Reasoning / OpenAI / TextGen presets.
- **Per-Machine Secret Isolation:** API keys are stored per host under `machines/<machine_id>/secrets.json` (plus optional untracked `secrets.local.json` / env overrides), keeping user sync folders safe to back up or share.

---

## Features & Improvements

### Chat, Multimodal & Group Conversations
- **Solo & Group Chats:** Create multi-character Group Chats (`Natural` mention detection, `Sequential` round-robin, `Random`, or manual speaker turn triggers) with shared group scenarios and strict per-speaker turn framing.
- **Quick Live Persona Swap:** Switch Personas mid-chat in one click from the top bar in both Solo and Group chats — no menu detour required.
- **Rich Message Rendering & Swipes:** Multi-swipe generation (`◀/▶`, where `▶` on the final swipe generates a fresh one), inline message editing, deletion, `<think>` / `<details>` collapsible blocks, inline HTML color overrides, dialogue quote colorizing from character avatars, and clickable full-res lightbox previews.
- **Per-Bubble AI Provenance & Timer:** Every assistant bubble stores and displays its exact AI brand icon (`DeepSeek`, `KoboldCpp`, `Claude`, `Gemini`, `OpenAI`, `Llama/Ollama`, `Mistral`, `Qwen`, `xAI`), model ID, elapsed generation time (`0.0s`), and token usage.
- **Multimodal Vision & Image Gen:** Attach images via button, `Ctrl+V` paste, or drag-and-drop (automatically optimized before storage), manage Character Galleries (upload/delete), send Vision payloads to OpenAI/Claude/Gemini, or generate images inline via `/imagine` (`OpenAI DALL·E`, `SD WebUI / A1111`, or Pollinations fallback).
- **Text-to-Speech (TTS) & Alerts:** Read replies aloud via System Web Speech voices or OpenAI-compatible `/v1/audio/speech` endpoints (with Auto-Read & voice/rate settings), plus customizable unfocused desktop alerts and completion sounds.

### Prompt Engine, Tokenizers & Local RAG
- **Full Prompt Pipeline:** Bundled 96+ presets, editable OpenAI Chat Completion prompt marker tables (`main`, `charDescription`, `worldInfoBefore/After`, `chatHistory`, `jailbreak`, depth injections), and 3-column Advanced Text Formatting (Context, Instruct, System Prompt, Stop Strings, Reasoning).
- **Model-Family Tokenizers:** `BestMatch`, `DeepSeek V3`, `Qwen`, `Gemma / Gemini`, `Llama 3`, `Mistral Nemo`, and `OpenAI` calibrated token counters wired to prompt budgeting and live top-bar stats.
- **Opt-In Global Lorebooks & Vector RAG:** Keyword/regex recursive World Info scanner (strictly opt-in so unused lorebooks never bloat prompts) plus pure-Rust TF-IDF + char-trigram cosine RAG recall (`[Recalled Memory]`).
- **Lorebook Editing Everywhere:** Two-pane entry editor (add, edit, reorder, delete) for both `worlds/*.json` books and a character card's embedded `character_book`, saved back into the PNG card; the same book is scanned once even when it arrives from both the card and an enabled world.
- **Reasoning Controls:** Model reasoning toggle + `auto`, `low`, `medium`, `high`, and `xhigh` (Maximum) effort mapping across supported APIs.

### LLM Connectors (Chat & Text Completion)
- **Cloud Chat APIs:** OpenAI, Anthropic Claude, Google Gemini / Vertex AI, DeepSeek (`deepseek-chat` / `deepseek-reasoner`), OpenRouter, xAI (Grok), Groq, Mistral AI, Cohere, Perplexity, Fireworks, Moonshot, MiniMax, and more.
- **Local Text & Chat Engines:** Native KoboldCpp (`/api/extra/generate/stream` + `/api/v1/model`), native llama.cpp (`/completion`), oobabooga Text Generation WebUI extended samplers (`typical_p`, `repeat_last_n`, `mirostat`), Ollama, LM Studio, vLLM, Aphrodite, and TabbyAPI.

### Customizable Desktop & Server Workspace
- **Flexible Navigation & Display:** Switch navigation sidebar between **Left** and **Right** with mouse-proximity **Auto-Hide**, toggle **Fullscreen (`F11`)**, live top-bar **PC Clock** (`12h`/`24h`), customizable **Background Dim & Blur** filters, and **UI Feature Visibility** switches (show/hide TTS, image attach, and image-gen icons).
- **Browser & Multi-User Modes:** Full `config.yaml` support with Settings user-profile switching (`data/<user>/...`), non-destructive external data importer, and standalone `st-server` HTTP/static UI mode (`--server` / `--port`). The server has no login: it listens on `127.0.0.1` only unless you set `listen: true`, and a `0.0.0.0` bind is refused unless `whitelistMode` is on with a non-empty `whitelist` that then admits only those client addresses and Origins.
- **Browser-Style Controls:** `Esc` closes modals/drawers/chat back to Home, `Mouse4` navigates back step-by-step, and `F11` toggles fullscreen.

---

## Workspace Architecture

| Crate | Responsibility |
| :--- | :--- |
| [st-domain](./crates/st-domain) | Pure domain models, PNG `chara`/`ccv3` metadata codecs, `.jsonl` transcripts, macros, World Info scanner, RAG cosine search, model-family tokenizers, and prompt assembly |
| [st-storage](./crates/st-storage) | Atomic filesystem storage (`config.yaml`, `data/<user>/...`, `GroupProfile`, presets, per-machine `secrets.json`, non-destructive importer) |
| [st-llm](./crates/st-llm) | Unified async SSE streaming client, Chat & native Text Completion adapters, multimodal Vision payloads, Image Gen, and TTS speech synthesis |
| [st-desktop](./crates/st-desktop) | Tauri v2 desktop binary (`--server` / `--port` launcher flags) and lightweight modular frontend (`crates/st-desktop/ui/`) |
| [st-server](./crates/st-server) | Standalone Axum HTTP server (`config.yaml`, multi-user routes, REST endpoints, static UI serving) |

---

## Development Progress

| Phase | Milestone | Status | Tasks |
| :--- | :--- | :--- | :---: |
| **Phase 0** | Foundation & Tooling | Complete | `4 / 4` |
| **Phase 1** | Storage, `config.yaml` & Multi-User Compatibility | Complete | `4 / 4` |
| **Phase 2** | Desktop App Shell (Tauri v2), Groups & Desktop UI | Complete | `3 / 3` |
| **Phase 3** | Prompt Engine, Lorebooks, Tokenizers & RAG | Complete | `4 / 4` |
| **Phase 4** | LLM API Connectors (Chat & Text Completion) | Complete | `3 / 3` |
| **Phase 5** | Mode Launcher, Extras & Release CI | In Progress | `3 / 4` |

CI (`.github/workflows/ci.yml`) runs rustfmt, clippy `-D warnings` and `cargo test --workspace` on every push and PR. `.github/workflows/release.yml` builds and publishes the **Windows x64** zips on a `v*` tag; the macOS and Linux legs are planned.

See [ROADMAP.md](./ROADMAP.md) and [PROGRESS.md](./PROGRESS.md) for detailed milestone tracking.

---

## Quickstart

```powershell
# Run workspace unit tests
cargo test --workspace

# Same gates CI runs on every push and PR (.github/workflows/ci.yml)
cargo fmt -p st-llm -p st-server -p st-desktop --check
cargo clippy -p st-llm -p st-server -p st-desktop --all-targets -- -D warnings

# Launch the RustyTavern Desktop App
cargo run -p st-desktop

# Or launch directly into Browser Server mode (default http://127.0.0.1:8000)
cargo run -p st-server
```

---

## License

Licensed under **AGPL-3.0-or-later**.
