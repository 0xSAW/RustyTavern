# RustyTavern

A Rust port of SillyTavern focused on low memory footprint, single-binary distribution, and clean modular architecture.

## Workspace Layout

- `crates/st-domain` — Pure domain models (Character Cards V1/V2/V3, chats, lorebooks, macros).
- `crates/st-server` — HTTP/WebSocket server binary and API layer.

## Development

```powershell
cargo test --target-dir D:\Repos\RustyTavern\target
cargo run -p st-server --target-dir D:\Repos\RustyTavern\target
```

See [ROADMAP.md](./ROADMAP.md) for the phased development plan.
