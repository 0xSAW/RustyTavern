RustyTavern
===========

A local roleplay chat app in Rust. Each ZIP includes the desktop app and the optional
browser server. Node.js is only used for development tests.

What is in this folder
----------------------
RustyTavern.exe / RustyTavern  Desktop app.
st-server.exe / st-server     Optional browser server.
ui/                           Web UI served by st-server.
README.txt                    This file.

Running the desktop app
-----------------------
Windows x64: double-click RustyTavern.exe. The desktop app uses WebView2. Windows
SmartScreen may warn about the unsigned executable.

Linux x64: open a terminal in this folder and run ./RustyTavern. The desktop app
requires WebKitGTK 4.1 (libwebkit2gtk-4.1-0 on Ubuntu).

macOS: choose arm64 for Apple Silicon or x64 for Intel. Open Terminal in this folder
and run ./RustyTavern. The executable is distributed without Apple notarization, so
Gatekeeper may block it.

Running the browser server (optional)
-------------------------------------
Start it from this folder so it can find the ui/ directory:
  Windows: .\st-server.exe --port 8000
  Linux and macOS:      ./st-server --port 8000
Then open http://127.0.0.1:8000

It listens on 127.0.0.1 only and has no login: it is meant for this machine. To serve
another machine, set `listen: true` in config.yaml AND list the client addresses in
`whitelist` with `whitelistMode: true`. Without an enforced whitelist the server refuses
to start, on purpose, because it has no authentication.

Where your data lives
---------------------
Windows: %LOCALAPPDATA%\RustyTavern\data
Linux:   $XDG_DATA_HOME/RustyTavern/data (default: ~/.local/share/RustyTavern/data)
macOS:   ~/Library/Application Support/RustyTavern/data

Characters, chats, worlds, settings.json, ui_state.json and the per-machine
machines\<machine_id>\secrets.json all live under data\<user>\. Set RUSTYTAVERN_DATA to
use another folder.

Source code
-----------
https://github.com/0xSAW/RustyTavern  (AGPL-3.0-or-later)

See LICENSE for the project license, THIRD_PARTY.md for credits and sound origins,
and THIRD_PARTY_LICENSES.txt for dependency licenses.
