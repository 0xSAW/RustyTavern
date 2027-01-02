<p align="center">
  <img src="docs/showcase/brand.png" width="64%" alt="RustyTavern">
</p>

<p align="center">
  <strong>AI roleplay for stories that grow across sessions.</strong><br>
  Start a scene with your own model, explore alternate outcomes, and carry the right memories into the next chapter.
</p>

<h2 align="center">⚠️ RustyTavern has no official website ⚠️</h2>

> [!CAUTION]
> **RustyTavern is completely free and open source.** [0xSAW/RustyTavern](https://github.com/0xSAW/RustyTavern) is the only official source for project news, documentation, and downloads. **Download RustyTavern only from [our GitHub Releases page](https://github.com/0xSAW/RustyTavern/releases).**
>
> We have no website, registered domain, social media accounts, or GitHub organization under the RustyTavern name. Other projects using the same name are unaffiliated with us.

<p align="center">
  <a href="https://github.com/0xSAW/RustyTavern/releases"><strong>Download RustyTavern</strong></a><br>
  Windows x64 &nbsp; · &nbsp; macOS Apple Silicon and Intel &nbsp; · &nbsp; Linux x64
</p>

<p align="center">
  <a href="#what-makes-rustytavern-different">Core features</a>
  &nbsp; · &nbsp; <a href="#your-roleplay-workspace">Interface</a>
  &nbsp; · &nbsp; <a href="#getting-started">Getting started</a>
  &nbsp; · &nbsp; <a href="#credits">Credits</a>
</p>

![The same RustyTavern conversation cycling through 11 built-in themes, from Midnight to Daylight](docs/showcase/themes.webp)

*The Thirteenth Bell is a fictional scene. [View the static preview](docs/showcase/themes-still.png).*

## What makes RustyTavern different

### Fork the scene. Keep both outcomes.

Mara slides a wet envelope across the table. Open it in one branch and follow the captain in another. Fork from any message, or try another reply with a swipe. In solo chats, you can even fork with a different character card. Chapters can be reordered independently of where they branched.

![Home showing the expanded collection for The Thirteenth Bell, with three chapters and the people who appear in each](docs/showcase/home.png)

### Carry the right memories into the next chapter

**Wipe & Continue** summarizes a long session and opens a fresh chapter in the same story. Side characters and writing notes carry forward. Keep notes outside the model's context and use **Quick Memories** for details it should have.

Save a revelation as a **Canon Event** with its source message and keywords. If the scene mentions the missing island again, RustyTavern checks for matching events in the active branch and includes those that fit the context budget. Matching runs locally without another model call. Open the **reply inspector** to see which events were used, which keywords matched, and how many tokens they took.

![Context Inspector showing the canon event that matched island and chart, where it came from, and its token cost](docs/showcase/canon-inspector.png)

### Read the story you made

Archive finished sessions, rate your favorites, and choose which chapters to revisit. **Read Together** lets you put selected sessions in order and read their chosen replies as one continuous story. Each chapter stays available as its own chat.

![Archive showing illustrated story covers, star ratings, session counts and restore controls](docs/showcase/archive.png)

## Your roleplay workspace

In **Settings → Accessibility**, choose a reading layout, configure dictation and find read-aloud controls. Open **Font size & bubbles** to adjust interface text, chat text and bubble size independently under **Appearance**. On Mac, focus the message field and use your system Dictation shortcut. Turn on **Review before sending** to use Enter for new lines and ⌘ + Enter to send.

- **Characters, Personas & group chats.** Import compatible character cards, create a Persona for yourself, and choose who speaks next in a group scene.
- **Library & writing controls.** Organize lorebooks, tune keyword matching and context budgets, and adjust narrative style, Anti-Parrot and Anti-Slop.
- **Your model, your choice.** Use a local inference server or a hosted API. Quick Model Swap brings your recent models into the chat, with separate history for each provider.
- **Browser Mode.** Pair a phone with the desktop app and continue on the same local network. Open the address and pairing code from **Settings → Browser Mode** while RustyTavern is running on your PC. Use a trusted network because the connection uses HTTP.

![Characters library showing portraits and short biographies for Mara Venn, Elias North, Iris and Captain Orlo](docs/showcase/characters.png)

<details>
<summary><strong>See the desktop and phone layouts</strong></summary>

<p align="center">
  <img src="docs/showcase/chat.png" width="74%" alt="Desktop chat between the lighthouse keeper and the cartographer">
  <img src="docs/showcase/phone.png" width="23%" alt="The same conversation in the mobile browser layout">
</p>

</details>

## Getting started

1. Download the Windows x64 package from [Releases](https://github.com/0xSAW/RustyTavern/releases), extract it, and open RustyTavern.
2. In **API Connections**, choose a provider and enter your model ID. Bring a local inference server or a hosted API. The app doesn't include a model.
3. Open **Characters**, create or import a card, choose your Persona, and start a chat.

RustyTavern stores conversations locally. Hosted models receive the context needed to generate a reply.

<details>
<summary><strong>Build from source</strong></summary>

On Windows, install Rust with the MSVC toolchain, the C++ build tools, and WebView2. From the repository root, run

```sh
cargo build --release --locked -p st-desktop -p st-server
```

Open `target/release/st-desktop.exe`. The desktop app uses Rust, Tauri, and local ES modules. Node.js is optional for development tests.

For distribution, use the Release workflow. It remaps local source and toolchain paths in the compiled binaries.

</details>

## Project

RustyTavern is an independent, open-source project with its own Rust and Tauri codebase.

[Report an issue](https://github.com/0xSAW/RustyTavern/issues) with the app version, operating system, and steps to reproduce it. Please use a fictional example and remove private chats, cards, and API keys.

## License

RustyTavern and its six original notification sounds are distributed under the [GNU Affero General Public License, version 3 or later](LICENSE). See [Third-party notices](THIRD_PARTY.md) for component licenses, sound origins and attribution. The [dependency inventory](THIRD_PARTY_LICENSES.txt) includes license texts for offline use.

## Credits

- **[SillyTavern](https://github.com/SillyTavern/SillyTavern)** and its contributors inspired RustyTavern's roleplay workflow. Earlier RustyTavern builds included the Message Alert sound from [SillyTavern's message.mp3](https://github.com/SillyTavern/SillyTavern/blob/ee4bd4fd7bcafc58e35bbad0df2af8b8498859e4/public/sounds/message.mp3).
- **[Quren (Supker)](https://github.com/Supker)** wrote the notification sound code for [ST-Copilot](https://github.com/Supker/ST-Copilot), credited to QQ-Corporation. Earlier RustyTavern builds adapted its [Web Audio code](https://github.com/Supker/ST-Copilot/blob/7ec8de6c7a395a7866a2ed73c9759061e2403d1a/index.js#L7027-L7081) for Chime, Bell, Soft Ping, Digital Blip, and Pop.
- **XanadusWorks** inspired the dialogue highlighting feature with its SillyTavern extension. [SillyTavern Dialogue Colorizer](https://github.com/XanadusWorks/SillyTavern-Dialogue-Colorizer)
- **dptgreg, Leovarian, Ryah, and the Freaky Frankenstein community** created the preset series whose 5.4 Internal States prompts informed RustyTavern's Anti-Parrot and Anti-Slop writing controls. [Preset archive](https://rentry.org/freaky-frankenstein-presets#freaky-frankenstein-54-internal-states) · [Project history](https://www.reddit.com/r/SillyTavernAI/comments/1yfwnwm/freaky_frankenstein_a_community_built_preset_new/)
- **LobeHub** provides model and provider icons through Lobe Icons. [Icon credits and licenses](crates/st-desktop/ui/model-icons/CREDITS.md)

<details>
<summary>ST-Copilot notification sounds · MIT License</summary>

MIT License

Copyright (c) 2026 Quaren

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

</details>

<p align="center">
  <a href="https://github.com/0xSAW">0xSAW</a> &nbsp; · &nbsp; AGPL-3.0-or-later
</p>

---

<h3 align="center">Support RustyTavern</h3>

<p align="center">
  RustyTavern is an independent project. Voluntary donations on Ko-fi help support its continued development.
</p>

<p align="center">
  <a href="https://ko-fi.com/0xsaw/">
    <img src="docs/showcase/kofi-support.svg" width="144" height="36" alt="Donate on Ko-fi">
  </a>
</p>
