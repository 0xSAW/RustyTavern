<p align="center">
  <img src="docs/showcase/brand.png" width="100%" alt="RustyTavern">
</p>

<p align="center">
  <strong>A desktop app for AI roleplay and stories that span many sessions.</strong><br>
  Bring your own model, build a cast, and follow a conversation down more than one path.
</p>

<p align="center">
  <a href="https://github.com/0xSAW/RustyTavern/releases"><strong>Download for Windows</strong></a>
  &nbsp; · &nbsp; <a href="#features">Features</a>
  &nbsp; · &nbsp; <a href="#a-story-in-three-chapters">Interface</a>
  &nbsp; · &nbsp; <a href="#getting-started">Getting started</a>
</p>

![The Characters library showing Mara, Elias, Iris and Captain Orlo, each with a portrait and a short biography](docs/showcase/characters.png)

RustyTavern is an independent open-source project inspired by [SillyTavern](https://github.com/SillyTavern/SillyTavern). It has its own Rust and Tauri codebase, with a focus on long-running stories, branching conversations and the people in them.

> **Development preview** · The gallery and features below show the 1.1.3 development build with a fictional cast and sample conversations. Check the [release notes](https://github.com/0xSAW/RustyTavern/releases) for what’s available in each download.

## Features

| | What you can do |
| --- | --- |
| **Fork a scene** | Start a new branch at a message and keep the original conversation. Try a different answer without losing the first ending. |
| **Wipe & Continue** | Summarize a long session and pick up in a fresh chat. Personal notes and side characters carry over to the new branch. |
| **Read Together** | Drag archived sessions into reading order. Read the selected replies as one continuous story while keeping each chat separate. |
| **Side Characters** | Give a recurring character a name, an optional portrait and a description. Compact one entry at a time and review it before saving. |
| **Notes & Quick Memories** | Keep private writing notes outside the model’s context. Use Quick Memories for details you want the model to remember. |
| **Group chats & Personas** | Let characters take turns or choose who speaks next. Switch the Persona you play without leaving the scene. |
| **Quick Model Swap** | Return to one of your three most recent alternatives per provider directly from chat. Choose custom icons for local models. |
| **Writing controls** | Choose a narrative style, adjust Anti-Parrot and Anti-Slop, and inspect which context shaped a reply. |

## A story in three chapters

*The lighthouse has been dark for six years. Tonight, a cartographer hears its bell ring thirteen times.*

### See who was there

Home groups the chapters of **The Thirteenth Bell** into a single collection. The portraits at the top show the full cast. Expand the collection to see exactly when each character joined the story.

![Home expanded to show three chapters and the different portraits attached to each session](docs/showcase/home.png)

### Stay in the scene

Mara remembers an island that Elias erased from his chart. Try another reply, edit a line, or fork the conversation at the moment he reaches for his compass.

<p align="center">
  <img src="docs/showcase/chat.png" width="74%" alt="Desktop conversation between the lighthouse keeper and the cartographer, with dialogue highlighted in amber">
  <img src="docs/showcase/phone.png" width="22.6%" alt="The same conversation in the narrower mobile browser layout">
</p>

**Browser Mode** lets you continue from a phone on the same local network. Keep the desktop app running, open the address shown in Settings and enter the pairing code. You can revoke remembered devices from the PC. Use a trusted network because the connection uses unencrypted HTTP.

### Return to a favorite ending

Rate a collection from one to five stars, browse individual forks or select several sessions for **Read Together**. Sorting by rating makes favorite stories easy to find months later.

![Archived chats with illustrated covers, star ratings, session counts and restore controls](docs/showcase/archive.png)

## Getting started

1. Download the Windows x64 package from [Releases](https://github.com/0xSAW/RustyTavern/releases), extract it and open the desktop app.
2. In **API Connections**, select a provider and enter a model ID. Use a local inference server or a hosted API. RustyTavern does not bundle an AI model.
3. Open **Characters** and create a character or import a compatible card. Choose a Persona and start a chat.

RustyTavern stores conversations locally. When you use a hosted model, the context needed to generate a response goes to that provider. Node.js is not required to run the desktop app.

<details>
<summary><strong>Build from source</strong></summary>

On Windows, install Rust with the MSVC toolchain, the C++ build tools and WebView2. From the repository root, run

```sh
cargo build --release --locked -p st-desktop -p st-server
```

The desktop executable is `target/release/st-desktop.exe`. Features depend on the revision you build.

</details>

## Feedback

[Report an issue](https://github.com/0xSAW/RustyTavern/issues) with the app version, operating system and steps to reproduce it. Use a fictional example and remove private conversations, character cards and API keys before posting.

<p align="center">
  <a href="https://github.com/0xSAW">0xSAW</a> &nbsp; · &nbsp; AGPL-3.0-or-later
</p>
