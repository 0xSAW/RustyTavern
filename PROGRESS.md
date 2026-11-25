# RustyTavern — Progress Tracker

**Repository:** `D:\Repos\RustyTavern`  
**Branch:** `main`  
**Last Updated:** 2026-11-24

---

## Phase Overview

| Phase | Name | Status | Progress |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Foundation & Tooling | In Progress | 2 / 4 |
| **Phase 1** | Storage & Data Compatibility | Not Started | 0 / 4 |
| **Phase 2** | Core Server & Frontend Serving | Not Started | 0 / 3 |
| **Phase 3** | Prompt Engine & Lorebooks | Not Started | 0 / 4 |
| **Phase 4** | LLM API Connectors & Streaming | Not Started | 0 / 3 |
| **Phase 5** | Extras, Extensions & Packaging | Not Started | 0 / 4 |

---

## Current Milestone: Phase 0 — Foundation & Tooling

- [x] Initialize Cargo workspace (`st-domain`, `st-server`) and Git repository (`main`).
- [x] Verify offline build and unit tests (`cargo test`, `cargo run -p st-server`).
- [x] Configure Git identity (`0xSAW` / `dogegames20@gmail.com`) and create initial commit.
- [ ] Push `main` branch to `https://github.com/0xSAW/RustyTavern.git`.
- [ ] Lock in Phase 1 architectural decisions (UI strategy, form factor, first module).

---

## Blockers / Pending User Input

1. **GitHub Upload:**
   - Remote set to `https://github.com/0xSAW/RustyTavern.git` (ensure the empty repo exists on GitHub before pushing).
2. **Design Decisions:**
   - Frontend strategy (serve upstream SillyTavern `public/` UI vs. new UI).
   - Form factor (standalone server first vs. Tauri v2 desktop app).
   - First Phase 1 target (data parsers vs. Axum HTTP server).

---

## Activity Log

### 2026-11-24
- Created `D:\Repos\RustyTavern` Cargo workspace (`st-domain`, `st-server`).
- Added initial `CharacterCard` / `CardSpec` domain types and passing unit test.
- Added [ROADMAP.md](./ROADMAP.md), [README.md](./README.md), [.gitignore](./.gitignore), and `PROGRESS.md`.
