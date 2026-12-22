RustyTavern 0.1.0 — Windows x64
==============================

A local roleplay chat app in Rust. This package is the Windows x64 build: the desktop
app plus the optional browser server. No runtime to install, no Node.js.

What is in this folder
----------------------
RustyTavern.exe   Desktop app. Start here: double-click it.
st-server.exe     Optional: browser-server mode (HTTP API + static UI).
README.txt        This file.

Running the desktop app
-----------------------
Double-click RustyTavern.exe. Windows SmartScreen may warn because the build is not
code-signed: "More info" -> "Run anyway".

Running the browser server (optional)
-------------------------------------
There is no login: the server listens on 127.0.0.1 only and is meant for this machine.
  st-server.exe --port 8000
Then open http://127.0.0.1:8000

The server serves its web UI from a `ui` folder next to where you run it. This zip does
not include that folder; copy `crates/st-desktop/ui` from the source archive
("Source code (zip)" on the release page) next to st-server.exe if you want the browser
UI. Its API (/api/ping, /api/config, /api/users, /api/characters, /api/worlds, ...) works
without it.

To serve another machine, set `listen: true` in config.yaml AND list the client
addresses in `whitelist` with `whitelistMode: true`. Without an enforced whitelist the
server refuses to start, on purpose, because it has no authentication.

Where your data lives
---------------------
%LOCALAPPDATA%\RustyTavern\data

Characters, chats, worlds, settings.json, ui_state.json and the per-machine
machines\<machine_id>\secrets.json all live under data\<user>\. Set RUSTYTAVERN_DATA to
use another folder.

Not in this release
-------------------
No installer and no auto-update: this is a plain binary in a zip. The build is not
code-signed. macOS and Linux builds are planned but not published yet.

Source code
-----------
https://github.com/0xSAW/RustyTavern  (AGPL-3.0-or-later)
