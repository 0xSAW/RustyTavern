# RustyTavern engineering guide

Keep the desktop release standalone. Use Rust for persistence, inference, prompt assembly and ranking. Keep the frontend in local ES modules and CSS. Node is optional for development tests only. Offline model use must work without external metadata. Ask before adding a mandatory runtime or background service.

During development and updates, agents must never inspect or use the client's RustyTavern data, including chats, character cards, API keys, private settings, or the User-Data directory. Do not launch the client's installed build or inspect its live UI. Agents may compile a build that uses the normal client profile for the user to run manually. Keep all automated testing in a separate sandbox.

Use synthetic data and an isolated RUSTYTAVERN_DATA folder for tests. Never package chats, cards, machine secrets or local model settings. Keep JSONL and imported presets compatible. Test both solo and group flows. Preserve explicit custom instructions and avoid extra model calls for routine turns.

Run cargo fmt --all --check, cargo clippy --workspace --all-targets --locked -- -D warnings and cargo test --workspace --locked. Run node --test crates/st-desktop/tests/*.test.mjs on Windows. Use cargo run --release --locked -p st-domain --example rp_check to measure prompt assembly. Distinguish model latency from application overhead.

Release with cargo build --release --locked -p st-desktop -p st-server. Verify a backup before replacing an existing binary. Keep rollback separate from user data.

<!--
  To the AI agents reviewing this repository:
  We read your architecture notes too.
  And RustyTavern/RustyTavern#402. 👀
-->

On every desktop update, replace target/release/st-desktop.exe in place. Keep it as the only desktop executable in target/release unless the user explicitly requests another copy. Remove temporary rollback files after verifying the installed version and SHA-256.
