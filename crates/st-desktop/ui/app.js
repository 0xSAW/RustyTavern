const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

const PROVIDER_DEFAULTS = {
  "openai-compatible": "http://127.0.0.1:11434/v1",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
};

const state = {
  characters: [],
  activeCharacter: null,
  activeCardData: null,
  chats: [],
  activeChatFile: null,
  transcript: null,
  settings: null,
  isGenerating: false,
  streamingText: "",
};

const els = {
  shell: document.querySelector(".app-shell"),
  charSearch: document.getElementById("char-search"),
  charList: document.getElementById("character-list"),
  chatList: document.getElementById("chat-list"),
  activeAvatar: document.getElementById("active-avatar"),
  activeCharName: document.getElementById("active-char-name"),
  activeChatName: document.getElementById("active-chat-name"),
  genStatus: document.getElementById("gen-status"),
  stream: document.getElementById("message-stream"),
  composer: document.getElementById("composer"),
  btnSend: document.getElementById("btn-send"),
  btnStop: document.getElementById("btn-stop"),
  btnRegen: document.getElementById("btn-regen"),
  btnNewChat: document.getElementById("btn-new-chat"),
  btnNewChar: document.getElementById("btn-new-char"),
  btnToggleInspector: document.getElementById("btn-toggle-inspector"),
  inputImportPng: document.getElementById("input-import-png"),
  modalNewChar: document.getElementById("modal-new-char"),
  formNewChar: document.getElementById("form-new-char"),
  btnCancelChar: document.getElementById("btn-cancel-char"),
  cardForm: document.getElementById("tab-card"),
  cardStatus: document.getElementById("card-status"),
  settingsForm: document.getElementById("tab-settings"),
  settingsStatus: document.getElementById("settings-status"),
  providerSelect: document.getElementById("set-provider"),
};

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function renderMessageText(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function setGenerating(active, statusText = "") {
  state.isGenerating = active;
  els.btnSend.classList.toggle("hidden", active);
  els.btnStop.classList.toggle("hidden", !active);
  els.btnRegen.disabled = active;
  els.genStatus.textContent = statusText;
}

function renderCharacters() {
  const query = els.charSearch.value.trim().toLowerCase();
  els.charList.innerHTML = "";

  const filtered = state.characters.filter(
    (c) =>
      c.name.toLowerCase().includes(query) ||
      c.tags.some((t) => t.toLowerCase().includes(query))
  );

  for (const char of filtered) {
    const li = document.createElement("li");
    li.className = "list-item";
    if (state.activeCharacter?.file_name === char.file_name) {
      li.classList.add("active");
    }

    li.innerHTML = `
      <img class="avatar-sm" src="${char.avatar_data_url}" alt="" />
      <div class="item-meta">
        <div class="item-title">${escapeHtml(char.name)}</div>
        <div class="item-sub">${escapeHtml(char.spec.toUpperCase())} card</div>
      </div>
    `;
    li.addEventListener("click", () => selectCharacter(char));
    els.charList.appendChild(li);
  }
}

function renderChats() {
  els.chatList.innerHTML = "";
  for (const chat of state.chats) {
    const li = document.createElement("li");
    li.className = "list-item";
    if (state.activeChatFile === chat.file_name) {
      li.classList.add("active");
    }
    li.innerHTML = `
      <div class="item-meta">
        <div class="item-title">${escapeHtml(chat.file_name.replace(".jsonl", ""))}</div>
        <div class="item-sub">${chat.message_count} msgs · ${escapeHtml(chat.preview)}</div>
      </div>
    `;
    li.addEventListener("click", () => openChat(chat.file_name));
    els.chatList.appendChild(li);
  }
}

function renderTranscript() {
  els.stream.innerHTML = "";
  if (!state.transcript) return;

  state.transcript.messages.forEach((msg, index) => {
    const card = document.createElement("article");
    card.className = `message ${msg.is_user ? "user" : "assistant"}`;

    const swipes = msg.swipes || [];
    const swipeId = msg.swipe_id ?? 0;
    const swipeControls =
      !msg.is_user && swipes.length > 1
        ? `<button class="msg-btn" data-swipe="-1">◀</button>
           <span>${swipeId + 1}/${swipes.length}</span>
           <button class="msg-btn" data-swipe="1">▶</button>`
        : "";

    card.innerHTML = `
      <div class="message-top">
        <span class="message-author">${escapeHtml(msg.name)}</span>
        <div class="message-actions">
          ${swipeControls}
          <button class="msg-btn" data-action="edit" title="Edit">✎</button>
          <button class="msg-btn" data-action="delete" title="Delete">✕</button>
        </div>
      </div>
      <div class="message-body">${renderMessageText(msg.mes)}</div>
    `;

    card.querySelectorAll("[data-swipe]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const dir = parseInt(btn.dataset.swipe, 10);
        state.transcript = await invoke("switch_swipe", {
          characterFile: state.activeCharacter.file_name,
          chatFile: state.activeChatFile,
          index,
          direction: dir,
        });
        renderTranscript();
      });
    });

    card.querySelector('[data-action="delete"]').addEventListener("click", async () => {
      state.transcript = await invoke("delete_message", {
        characterFile: state.activeCharacter.file_name,
        chatFile: state.activeChatFile,
        index,
      });
      renderTranscript();
      await refreshChatList();
    });

    card.querySelector('[data-action="edit"]').addEventListener("click", () => {
      const bodyEl = card.querySelector(".message-body");
      const textarea = document.createElement("textarea");
      textarea.className = "message-edit-box";
      textarea.rows = Math.max(3, msg.mes.split("\n").length + 1);
      textarea.value = msg.mes;

      const saveBtn = document.createElement("button");
      saveBtn.className = "btn tiny primary";
      saveBtn.textContent = "Save";

      const cancelBtn = document.createElement("button");
      cancelBtn.className = "btn tiny";
      cancelBtn.textContent = "Cancel";

      const actions = document.createElement("div");
      actions.className = "modal-actions";
      actions.append(cancelBtn, saveBtn);

      bodyEl.replaceWith(textarea);
      card.appendChild(actions);

      cancelBtn.addEventListener("click", renderTranscript);
      saveBtn.addEventListener("click", async () => {
        state.transcript = await invoke("edit_message", {
          characterFile: state.activeCharacter.file_name,
          chatFile: state.activeChatFile,
          index,
          newContent: textarea.value,
        });
        renderTranscript();
        await refreshChatList();
      });
    });

    els.stream.appendChild(card);
  });

  if (state.isGenerating) {
    const draft = document.createElement("article");
    draft.id = "streaming-bubble";
    draft.className = "message assistant";
    draft.innerHTML = `
      <div class="message-top">
        <span class="message-author">${escapeHtml(state.activeCharacter?.name || "Assistant")}</span>
        <span class="muted">streaming...</span>
      </div>
      <div class="message-body">${renderMessageText(state.streamingText || "…")}</div>
    `;
    els.stream.appendChild(draft);
  }

  els.stream.scrollTop = els.stream.scrollHeight;
}

async function refreshChatList() {
  if (!state.activeCharacter) return;
  state.chats = await invoke("list_chats", {
    characterFile: state.activeCharacter.file_name,
  });
  renderChats();
}

function populateCardEditor(fullCard) {
  state.activeCardData = fullCard;
  document.getElementById("card-name").value = fullCard.data.name || "";
  document.getElementById("card-spec").value = fullCard.spec.toUpperCase();
  document.getElementById("card-desc").value = fullCard.data.description || "";
  document.getElementById("card-personality").value = fullCard.data.personality || "";
  document.getElementById("card-scenario").value = fullCard.data.scenario || "";
  document.getElementById("card-first-mes").value = fullCard.data.first_mes || "";
  document.getElementById("card-sysprompt").value = fullCard.data.system_prompt || "";
  document.getElementById("card-post-history").value =
    fullCard.data.post_history_instructions || "";

  const entries = fullCard.data.character_book?.entries || [];
  document.getElementById("lore-count").textContent = String(entries.length);
  const lorePreview = document.getElementById("lore-preview");
  lorePreview.innerHTML = entries.length
    ? entries
        .map(
          (e) =>
            `<div><strong>${escapeHtml((e.keys || []).join(", "))}</strong>: ${escapeHtml(
              (e.content || "").slice(0, 90)
            )}</div>`
        )
        .join("")
    : `<span class="muted">No embedded lorebook entries</span>`;
}

async function selectCharacter(summary) {
  state.activeCharacter = summary;
  els.activeAvatar.src = summary.avatar_data_url;
  els.activeCharName.textContent = summary.name;
  renderCharacters();

  const fullCard = await invoke("get_character", { fileName: summary.file_name });
  populateCardEditor(fullCard);

  state.chats = await invoke("list_chats", { characterFile: summary.file_name });
  if (state.chats.length === 0) {
    await startNewChat();
  } else {
    await openChat(state.chats[0].file_name);
  }
}

async function openChat(chatFile) {
  if (!state.activeCharacter) return;
  state.activeChatFile = chatFile;
  els.activeChatName.textContent = chatFile;
  state.transcript = await invoke("load_chat", {
    characterFile: state.activeCharacter.file_name,
    chatFile,
  });
  renderChats();
  renderTranscript();
}

async function startNewChat() {
  if (!state.activeCharacter) return;
  const [fileName, transcript] = await invoke("create_chat", {
    characterFile: state.activeCharacter.file_name,
  });
  await refreshChatList();
  state.activeChatFile = fileName;
  state.transcript = transcript;
  els.activeChatName.textContent = fileName;
  renderChats();
  renderTranscript();
}

async function runGeneration(asSwipe = false) {
  if (!state.activeCharacter || !state.activeChatFile || state.isGenerating) return;
  state.streamingText = "";
  setGenerating(true, "Generating...");
  renderTranscript();

  try {
    state.transcript = await invoke("generate_reply", {
      characterFile: state.activeCharacter.file_name,
      chatFile: state.activeChatFile,
      asSwipe,
    });
    setGenerating(false, "");
  } catch (err) {
    setGenerating(false, String(err));
  }

  state.streamingText = "";
  renderTranscript();
  await refreshChatList();
}

async function sendMessage() {
  const content = els.composer.value.trim();
  if (!content || !state.activeCharacter || !state.activeChatFile || state.isGenerating) {
    return;
  }

  els.composer.value = "";
  state.transcript = await invoke("append_user_message", {
    characterFile: state.activeCharacter.file_name,
    chatFile: state.activeChatFile,
    content,
  });
  renderTranscript();
  await refreshChatList();
  await runGeneration(false);
}

async function loadSettings() {
  const s = await invoke("get_settings");
  state.settings = s;
  document.getElementById("set-user-name").value = s.user_name;
  document.getElementById("set-persona").value = s.persona_description || "";
  document.getElementById("set-provider").value = s.api_provider;
  document.getElementById("set-endpoint").value = s.api_endpoint;
  document.getElementById("set-model").value = s.model;
  document.getElementById("set-temp").value = s.temperature;
  document.getElementById("set-context").value = s.max_context_tokens || 4096;
  document.getElementById("set-max-tokens").value = s.max_tokens;
  document.getElementById("set-sysprompt").value = s.system_prompt;

  const key = await invoke("get_api_key", { provider: s.api_provider });
  document.getElementById("set-api-key").value = key || "";
}

function wireEvents() {
  els.charSearch.addEventListener("input", renderCharacters);
  els.btnSend.addEventListener("click", sendMessage);
  els.btnStop.addEventListener("click", () => invoke("abort_generation"));
  els.btnRegen.addEventListener("click", () => runGeneration(true));
  els.btnNewChat.addEventListener("click", startNewChat);
  els.btnToggleInspector.addEventListener("click", () => {
    els.shell.classList.toggle("inspector-hidden");
  });

  els.composer.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  els.btnNewChar.addEventListener("click", () => els.modalNewChar.showModal());
  els.btnCancelChar.addEventListener("click", () => els.modalNewChar.close());

  els.formNewChar.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("new-char-name").value.trim();
    const description = document.getElementById("new-char-desc").value.trim();
    const firstMes = document.getElementById("new-char-first").value.trim();
    const created = await invoke("create_character", { name, description, firstMes });
    els.modalNewChar.close();
    els.formNewChar.reset();
    state.characters = await invoke("list_characters");
    await selectCharacter(created);
  });

  els.inputImportPng.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    const bytes = Array.from(new Uint8Array(buf));
    const imported = await invoke("import_character_png", {
      fileName: file.name,
      bytes,
    });
    state.characters = await invoke("list_characters");
    await selectCharacter(imported);
    e.target.value = "";
  });

  els.cardForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.activeCharacter || !state.activeCardData) return;

    const updated = structuredClone(state.activeCardData);
    updated.data.name = document.getElementById("card-name").value.trim();
    updated.data.description = document.getElementById("card-desc").value;
    updated.data.personality = document.getElementById("card-personality").value;
    updated.data.scenario = document.getElementById("card-scenario").value;
    updated.data.first_mes = document.getElementById("card-first-mes").value;
    updated.data.system_prompt = document.getElementById("card-sysprompt").value;
    updated.data.post_history_instructions =
      document.getElementById("card-post-history").value;

    const summary = await invoke("save_character_card", {
      fileName: state.activeCharacter.file_name,
      card: updated,
    });
    state.activeCardData = updated;
    state.activeCharacter = summary;
    state.characters = await invoke("list_characters");
    els.activeCharName.textContent = summary.name;
    renderCharacters();
    els.cardStatus.textContent = "Saved to PNG card";
    setTimeout(() => {
      els.cardStatus.textContent = "";
    }, 2500);
  });

  els.providerSelect.addEventListener("change", async () => {
    const provider = els.providerSelect.value;
    document.getElementById("set-endpoint").value = PROVIDER_DEFAULTS[provider] || "";
    const key = await invoke("get_api_key", { provider });
    document.getElementById("set-api-key").value = key || "";
  });

  for (const tab of document.querySelectorAll(".tab")) {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add("active");
    });
  }

  els.settingsForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const provider = document.getElementById("set-provider").value;
    const apiKey = document.getElementById("set-api-key").value;
    const settings = {
      user_name: document.getElementById("set-user-name").value.trim() || "User",
      persona_description: document.getElementById("set-persona").value,
      api_provider: provider,
      api_endpoint: document.getElementById("set-endpoint").value.trim(),
      model: document.getElementById("set-model").value.trim(),
      temperature: parseFloat(document.getElementById("set-temp").value) || 0.8,
      max_context_tokens:
        parseInt(document.getElementById("set-context").value, 10) || 4096,
      max_tokens: parseInt(document.getElementById("set-max-tokens").value, 10) || 512,
      system_prompt: document.getElementById("set-sysprompt").value,
    };

    await invoke("save_settings", { settings });
    await invoke("save_api_key", { provider, apiKey });
    state.settings = settings;
    els.settingsStatus.textContent = "Saved settings & secrets";
    setTimeout(() => {
      els.settingsStatus.textContent = "";
    }, 2500);
  });
}

async function bootstrap() {
  wireEvents();
  await listen("llm-delta", (event) => {
    if (!state.isGenerating) return;
    state.streamingText += event.payload.delta;
    const bubble = document.querySelector("#streaming-bubble .message-body");
    if (bubble) {
      bubble.innerHTML = renderMessageText(state.streamingText);
      els.stream.scrollTop = els.stream.scrollHeight;
    }
  });

  await loadSettings();
  state.characters = await invoke("list_characters");
  renderCharacters();
  if (state.characters.length > 0) {
    await selectCharacter(state.characters[0]);
  }
}

bootstrap().catch((err) => {
  console.error("Bootstrap failed:", err);
});
