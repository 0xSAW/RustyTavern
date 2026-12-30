RustyTavern 1.1.4 — Windows x64
==============================

A local roleplay chat app in Rust. This package is the Windows x64 build: the desktop
app plus the optional browser server. No Node.js required.

What is in this folder
----------------------
RustyTavern.exe   Desktop app. Start here: double-click it.
st-server.exe     Optional: browser-server mode.
ui\               The web UI that st-server.exe serves.
README.txt        This file.

Running the desktop app
-----------------------
Double-click RustyTavern.exe. It has the interface built in and needs nothing else from
this folder. Windows SmartScreen may warn because the build is not code-signed:
"More info" -> "Run anyway".

Pairing a browser with the desktop app
--------------------------------------
Open Settings > Browser Mode in RustyTavern. Start Browser Mode, open the displayed
address on a device on the same local network, and enter the pairing code.
Keep the desktop app running and use a trusted network because the connection uses HTTP.

Running the standalone browser server (optional)
------------------------------------------------
Start it from this folder, because st-server.exe serves the web UI out of .\ui:
  st-server.exe --port 8000
Then open http://127.0.0.1:8000

It listens on 127.0.0.1 only and has no login: it is meant for this machine. To serve
another machine, set `listen: true` in config.yaml AND list the client addresses in
`whitelist` with `whitelistMode: true`. Without an enforced whitelist the server refuses
to start, on purpose, because it has no authentication.

Where your data lives
---------------------
%LOCALAPPDATA%\RustyTavern\data

Characters, chats, worlds, settings.json, ui_state.json and the per-machine
machines\<machine_id>\secrets.json all live under data\<user>\. Set RUSTYTAVERN_DATA to
use another folder.

Not in this release
-------------------
No installer and no auto-update: these are plain binaries in a zip. The build is not
code-signed. macOS and Linux builds are planned but not published yet.

Source code
-----------
https://github.com/0xSAW/RustyTavern  (AGPL-3.0-or-later)
