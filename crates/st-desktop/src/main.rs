#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::Mutex;

use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use st_domain::{
    AdvancedFormattingConfig, CardSpec, CharacterBook, CharacterBookEntry, CharacterCard,
    ChatMessage, ChatTranscript, MacroContext, MessageRole, PromptAssemblyConfig, assemble_prompt,
    collect_stop_strings, format_completion_prompt, post_process_reply,
};
use st_llm::{GenerationRequest, LlmError, ProviderKind, stream_completion};
use st_storage::{
    AppSettings, BackgroundSummary, CharacterSummary, ChatSummary, GalleryItem, MachineSecretsInfo,
    PersonaProfile, PersonaSummary, PurgeReport, RecentChatEntry, SillyTavernImportOptions,
    SillyTavernImportReport, SillyTavernScan, UiState, UserStore, WorldSummary,
};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::watch;

struct AppState {
    store: Mutex<UserStore>,
    http: Client,
    abort_tx: Mutex<Option<watch::Sender<bool>>>,
}

#[derive(Debug, Clone, Serialize)]
struct StreamDeltaEvent {
    delta: String,
}

#[derive(Debug, Clone, Deserialize)]
struct ChatDeleteRef {
    character_file: String,
    file_name: String,
}

const DEFAULT_AVATAR_PNG: &[u8] = include_bytes!("../icons/icon.png");

fn map_err<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Result<AppSettings, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.load_settings().map_err(map_err)
}

#[tauri::command]
fn save_settings(state: State<AppState>, settings: AppSettings) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store.save_settings(&settings).map_err(map_err)
}

#[tauri::command]
fn get_ui_state(state: State<AppState>) -> Result<UiState, String> {
    let store = state.store.lock().map_err(map_err)?;
    let _ = store.list_personas(DEFAULT_AVATAR_PNG);
    store.load_ui_state().map_err(map_err)
}

#[tauri::command]
fn save_ui_state(state: State<AppState>, ui_state: UiState) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store.save_ui_state(&ui_state).map_err(map_err)
}

#[tauri::command]
fn get_api_key(state: State<AppState>, provider: String) -> Result<String, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.get_api_key(&provider).map_err(map_err)
}

#[tauri::command]
fn save_api_key(
    state: State<AppState>,
    provider: String,
    api_key: String,
) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store.set_api_key(&provider, &api_key).map_err(map_err)
}

#[tauri::command]
fn delete_api_key(state: State<AppState>, provider: String) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store.set_api_key(&provider, "").map_err(map_err)
}

#[tauri::command]
fn get_machine_info(state: State<AppState>) -> Result<MachineSecretsInfo, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.get_machine_secrets_info().map_err(map_err)
}

#[tauri::command]
fn list_characters(state: State<AppState>) -> Result<Vec<CharacterSummary>, String> {
    let store = state.store.lock().map_err(map_err)?;
    let mut chars = store.list_characters().map_err(map_err)?;

    if chars.is_empty() {
        let mut starter = CharacterCard::new(
            "Seraphina",
            "An archivist of lost libraries who speaks with dry wit and precision.",
            "Welcome to **RustyTavern**. Pick a character card or import any SillyTavern `.png` card to begin.",
            CardSpec::V3,
        )
        .map_err(map_err)?;
        starter.data.personality = "Observant, eloquent, quietly amused.".to_string();
        starter.data.scenario = "A candlelit archive lined with brass astrolabes.".to_string();
        starter.data.creator = "RustyTavern".to_string();
        starter.data.character_version = "1.0".to_string();
        starter.data.character_book = Some(CharacterBook {
            name: Some("Archive Lore".to_string()),
            entries: vec![CharacterBookEntry {
                keys: vec!["astrolabe".to_string(), "archive".to_string()],
                content: "The Grand Archive holds star-charts older than the coastal kingdoms."
                    .to_string(),
                enabled: true,
                insertion_order: 10,
                ..Default::default()
            }],
            ..Default::default()
        });

        let summary = store
            .create_character_png(DEFAULT_AVATAR_PNG, &starter)
            .map_err(map_err)?;
        chars.push(summary);
    }

    Ok(chars)
}

#[tauri::command]
fn get_character(state: State<AppState>, file_name: String) -> Result<CharacterCard, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.get_character(&file_name).map_err(map_err)
}

#[tauri::command]
fn save_character_card(
    state: State<AppState>,
    file_name: String,
    card: CharacterCard,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.save_character(&file_name, &card).map_err(map_err)
}

#[tauri::command]
fn create_character(
    state: State<AppState>,
    name: String,
    description: String,
    personality: Option<String>,
    scenario: Option<String>,
    first_mes: String,
    avatar_bytes: Option<Vec<u8>>,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(map_err)?;
    let mut card = CharacterCard::new(name, description, first_mes, CardSpec::V3).map_err(map_err)?;
    if let Some(p) = personality {
        card.data.personality = p;
    }
    if let Some(s) = scenario {
        card.data.scenario = s;
    }
    let png = avatar_bytes.as_deref().unwrap_or(DEFAULT_AVATAR_PNG);
    store.create_character_png(png, &card).map_err(map_err)
}

#[tauri::command]
fn import_character_png(
    state: State<AppState>,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.import_character_png(&file_name, &bytes).map_err(map_err)
}

#[tauri::command]
fn import_character_json(
    state: State<AppState>,
    json_str: String,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(map_err)?;
    store
        .import_character_json(DEFAULT_AVATAR_PNG, &json_str)
        .map_err(map_err)
}

#[tauri::command]
fn replace_character_avatar(
    state: State<AppState>,
    file_name: String,
    png_bytes: Vec<u8>,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(map_err)?;
    store
        .replace_character_avatar(&file_name, &png_bytes)
        .map_err(map_err)
}

#[tauri::command]
fn set_character_favorite(
    state: State<AppState>,
    file_name: String,
    fav: bool,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(map_err)?;
    store
        .set_character_favorite(&file_name, fav)
        .map_err(map_err)
}

#[tauri::command]
fn duplicate_character(
    state: State<AppState>,
    file_name: String,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.duplicate_character(&file_name).map_err(map_err)
}

#[tauri::command]
fn delete_character(
    state: State<AppState>,
    file_name: String,
    delete_chats: bool,
) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store
        .delete_character(&file_name, delete_chats)
        .map_err(map_err)
}

#[tauri::command]
fn export_character(
    state: State<AppState>,
    file_name: String,
    format: String,
) -> Result<Vec<u8>, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.export_character(&file_name, &format).map_err(map_err)
}

#[tauri::command]
fn get_character_gallery(
    state: State<AppState>,
    file_name: String,
) -> Result<Vec<GalleryItem>, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.list_character_gallery(&file_name).map_err(map_err)
}

#[tauri::command]
fn import_character_lorebook(
    state: State<AppState>,
    file_name: String,
    enable: bool,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(map_err)?;
    store
        .import_and_link_character_lorebook(&file_name, enable)
        .map_err(map_err)
}

#[tauri::command]
fn list_worlds(state: State<AppState>) -> Result<Vec<WorldSummary>, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.list_worlds().map_err(map_err)
}

#[tauri::command]
fn list_chats(
    state: State<AppState>,
    character_file: String,
) -> Result<Vec<ChatSummary>, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.list_chats(&character_file).map_err(map_err)
}

#[tauri::command]
fn list_all_recent_chats(state: State<AppState>) -> Result<Vec<RecentChatEntry>, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.list_all_recent_chats().map_err(map_err)
}

#[tauri::command]
fn create_chat(
    state: State<AppState>,
    character_file: String,
) -> Result<(String, ChatTranscript), String> {
    let store = state.store.lock().map_err(map_err)?;
    let settings = store.load_settings().map_err(map_err)?;
    store
        .create_chat(&character_file, &settings.user_name)
        .map_err(map_err)
}

#[tauri::command]
fn rename_chat(
    state: State<AppState>,
    character_file: String,
    old_file: String,
    new_name: String,
) -> Result<String, String> {
    let store = state.store.lock().map_err(map_err)?;
    store
        .rename_chat(&character_file, &old_file, &new_name)
        .map_err(map_err)
}

#[tauri::command]
fn delete_chat(
    state: State<AppState>,
    character_file: String,
    chat_file: String,
) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store
        .delete_chat(&character_file, &chat_file)
        .map_err(map_err)
}

#[tauri::command]
fn delete_multiple_chats(
    state: State<AppState>,
    items: Vec<ChatDeleteRef>,
) -> Result<usize, String> {
    let store = state.store.lock().map_err(map_err)?;
    let mut deleted = 0;
    for item in items {
        if store
            .delete_chat(&item.character_file, &item.file_name)
            .is_ok()
        {
            deleted += 1;
        }
    }
    Ok(deleted)
}

#[tauri::command]
fn load_chat(
    state: State<AppState>,
    character_file: String,
    chat_file: String,
) -> Result<ChatTranscript, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.load_chat(&character_file, &chat_file).map_err(map_err)
}

#[tauri::command]
fn append_user_message(
    state: State<AppState>,
    character_file: String,
    chat_file: String,
    content: String,
) -> Result<ChatTranscript, String> {
    let store = state.store.lock().map_err(map_err)?;
    let settings = store.load_settings().map_err(map_err)?;
    let mut transcript = store
        .load_chat(&character_file, &chat_file)
        .map_err(map_err)?;

    transcript
        .messages
        .push(ChatMessage::new(MessageRole::User, &settings.user_name, content));

    store
        .save_chat(&character_file, &chat_file, &transcript)
        .map_err(map_err)?;

    Ok(transcript)
}

#[tauri::command]
fn edit_message(
    state: State<AppState>,
    character_file: String,
    chat_file: String,
    index: usize,
    new_content: String,
) -> Result<ChatTranscript, String> {
    let store = state.store.lock().map_err(map_err)?;
    let mut transcript = store
        .load_chat(&character_file, &chat_file)
        .map_err(map_err)?;

    let msg = transcript
        .messages
        .get_mut(index)
        .ok_or_else(|| "message index out of range".to_string())?;
    msg.mes = new_content.clone();
    if let Some(swipe_id) = msg.swipe_id
        && let Some(slot) = msg.swipes.get_mut(swipe_id)
    {
        *slot = new_content;
    }

    store
        .save_chat(&character_file, &chat_file, &transcript)
        .map_err(map_err)?;
    Ok(transcript)
}

#[tauri::command]
fn delete_message(
    state: State<AppState>,
    character_file: String,
    chat_file: String,
    index: usize,
) -> Result<ChatTranscript, String> {
    let store = state.store.lock().map_err(map_err)?;
    let mut transcript = store
        .load_chat(&character_file, &chat_file)
        .map_err(map_err)?;

    if index >= transcript.messages.len() {
        return Err("message index out of range".to_string());
    }
    transcript.messages.remove(index);

    store
        .save_chat(&character_file, &chat_file, &transcript)
        .map_err(map_err)?;
    Ok(transcript)
}

#[tauri::command]
fn switch_swipe(
    state: State<AppState>,
    character_file: String,
    chat_file: String,
    index: usize,
    direction: isize,
) -> Result<ChatTranscript, String> {
    let store = state.store.lock().map_err(map_err)?;
    let mut transcript = store
        .load_chat(&character_file, &chat_file)
        .map_err(map_err)?;

    let msg = transcript
        .messages
        .get_mut(index)
        .ok_or_else(|| "message index out of range".to_string())?;
    if msg.swipes.is_empty() {
        return Ok(transcript);
    }

    let len = msg.swipes.len() as isize;
    let cur = msg.swipe_id.unwrap_or(0) as isize;
    let next = (cur + direction).clamp(0, len - 1) as usize;
    msg.swipe_id = Some(next);
    msg.mes = msg.swipes[next].clone();

    store
        .save_chat(&character_file, &chat_file, &transcript)
        .map_err(map_err)?;
    Ok(transcript)
}

#[tauri::command]
fn list_personas(state: State<AppState>) -> Result<Vec<PersonaSummary>, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.list_personas(DEFAULT_AVATAR_PNG).map_err(map_err)
}

#[tauri::command]
fn save_persona(
    state: State<AppState>,
    profile: PersonaProfile,
    avatar_bytes: Option<Vec<u8>>,
) -> Result<PersonaSummary, String> {
    let store = state.store.lock().map_err(map_err)?;
    store
        .save_persona(profile, avatar_bytes.as_deref(), DEFAULT_AVATAR_PNG)
        .map_err(map_err)
}

#[tauri::command]
fn set_active_persona(state: State<AppState>, avatar_id: String) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store.set_active_persona(&avatar_id).map_err(map_err)
}

#[tauri::command]
fn set_default_persona(state: State<AppState>, avatar_id: Option<String>) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    let mut ui = store.load_ui_state().map_err(map_err)?;
    ui.default_persona = avatar_id;
    store.save_ui_state(&ui).map_err(map_err)
}

#[tauri::command]
fn delete_persona(state: State<AppState>, avatar_id: String) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store.delete_persona(&avatar_id).map_err(map_err)
}

#[tauri::command]
fn get_formatting(state: State<AppState>) -> Result<AdvancedFormattingConfig, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.load_formatting().map_err(map_err)
}

#[tauri::command]
fn save_formatting(
    state: State<AppState>,
    formatting: AdvancedFormattingConfig,
) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store.save_formatting(&formatting).map_err(map_err)
}

#[tauri::command]
fn list_presets(state: State<AppState>, category: String) -> Result<Vec<String>, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.list_presets(&category).map_err(map_err)
}

#[tauri::command]
fn get_preset(
    state: State<AppState>,
    category: String,
    name: String,
) -> Result<Value, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.get_preset(&category, &name).map_err(map_err)
}

#[tauri::command]
fn save_preset(
    state: State<AppState>,
    category: String,
    name: String,
    payload: Value,
) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store.save_preset(&category, &name, &payload).map_err(map_err)
}

#[tauri::command]
fn delete_preset(
    state: State<AppState>,
    category: String,
    name: String,
) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store.delete_preset(&category, &name).map_err(map_err)
}

#[tauri::command]
fn restore_preset(
    state: State<AppState>,
    category: String,
    name: String,
) -> Result<Option<Value>, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.restore_preset(&category, &name).map_err(map_err)
}

#[tauri::command]
async fn pick_sillytavern_folder() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(|| {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let script = "Add-Type -AssemblyName System.Windows.Forms; \
                $d = New-Object System.Windows.Forms.FolderBrowserDialog; \
                $d.Description = 'Select your SillyTavern installation or data folder'; \
                $d.ShowNewFolderButton = $false; \
                if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { \
                    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
                    Write-Output $d.SelectedPath \
                }";
            let out = std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-STA", "-Command", script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| e.to_string())?;
            let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if path.is_empty() {
                Ok(None)
            } else {
                Ok(Some(path))
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            Ok(None)
        }
    })
    .await
    .map_err(map_err)?
}

#[tauri::command]
fn scan_sillytavern_dir(
    state: State<AppState>,
    source_path: String,
    user_handle: Option<String>,
) -> Result<SillyTavernScan, String> {
    let store = state.store.lock().map_err(map_err)?;
    store
        .scan_sillytavern_dir(&source_path, user_handle.as_deref())
        .map_err(map_err)
}

#[tauri::command]
fn import_sillytavern_data(
    state: State<AppState>,
    options: SillyTavernImportOptions,
) -> Result<SillyTavernImportReport, String> {
    let store = state.store.lock().map_err(map_err)?;
    store
        .import_sillytavern_data(&options, DEFAULT_AVATAR_PNG)
        .map_err(map_err)
}

#[tauri::command]
fn purge_all_data(state: State<AppState>, purge_secrets: bool) -> Result<PurgeReport, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.purge_all_data(purge_secrets).map_err(map_err)
}

#[tauri::command]
fn preview_prompt(
    state: State<AppState>,
    character_file: String,
    chat_file: Option<String>,
) -> Result<String, String> {
    let store = state.store.lock().map_err(map_err)?;
    let card = store.get_character(&character_file).map_err(map_err)?;
    let settings = store.load_settings().map_err(map_err)?;
    let formatting = store.load_formatting().map_err(map_err)?;
    let worlds = store.load_all_worlds().map_err(map_err)?;
    let transcript = if let Some(cf) = chat_file {
        store.load_chat(&character_file, &cf).unwrap_or_default()
    } else {
        ChatTranscript::default()
    };

    let extra_refs: Vec<&CharacterBook> = worlds.iter().collect();
    let prompt_cfg = PromptAssemblyConfig {
        system_prompt: settings.system_prompt.clone(),
        user_name: settings.user_name.clone(),
        persona_description: settings.persona_description.clone(),
        max_context_tokens: settings.max_context_tokens,
        max_response_tokens: settings.max_tokens as usize,
        formatting: Some(formatting.clone()),
        ..Default::default()
    };
    let messages = assemble_prompt(&card, &extra_refs, &transcript, &prompt_cfg);
    let macro_ctx = MacroContext::from_card(&card, &settings.user_name, &settings.persona_description);

    if formatting.use_text_completion || formatting.instruct_enabled {
        Ok(format_completion_prompt(&messages, &formatting, &macro_ctx))
    } else {
        serde_json::to_string_pretty(&messages).map_err(map_err)
    }
}

#[tauri::command]
fn list_backgrounds(state: State<AppState>) -> Result<Vec<BackgroundSummary>, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.list_backgrounds().map_err(map_err)
}

#[tauri::command]
fn upload_background(
    state: State<AppState>,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<BackgroundSummary, String> {
    let store = state.store.lock().map_err(map_err)?;
    store.upload_background(&file_name, &bytes).map_err(map_err)
}

#[tauri::command]
fn delete_background(state: State<AppState>, file_name: String) -> Result<(), String> {
    let store = state.store.lock().map_err(map_err)?;
    store.delete_background(&file_name).map_err(map_err)
}

#[tauri::command]
fn abort_generation(state: State<AppState>) -> Result<(), String> {
    let guard = state.abort_tx.lock().map_err(map_err)?;
    if let Some(tx) = guard.as_ref() {
        let _ = tx.send(true);
    }
    Ok(())
}

#[tauri::command]
async fn generate_reply(
    app: AppHandle,
    state: State<'_, AppState>,
    character_file: String,
    chat_file: String,
    as_swipe: bool,
) -> Result<ChatTranscript, String> {
    let (card, settings, formatting, api_key, worlds, transcript) = {
        let store = state.store.lock().map_err(map_err)?;
        let card = store.get_character(&character_file).map_err(map_err)?;
        let settings = store.load_settings().map_err(map_err)?;
        let formatting = store.load_formatting().map_err(map_err)?;
        let api_key = store.get_api_key(&settings.api_provider).map_err(map_err)?;
        let worlds = store.load_all_worlds().map_err(map_err)?;
        let mut transcript = store
            .load_chat(&character_file, &chat_file)
            .map_err(map_err)?;

        // If regenerating as a swipe on the trailing assistant message, exclude that
        // message from the prompt history so the model writes a fresh alternative.
        if as_swipe
            && transcript
                .messages
                .last()
                .is_some_and(|m| m.role() == MessageRole::Assistant)
        {
            transcript.messages.pop();
        }

        (card, settings, formatting, api_key, worlds, transcript)
    };

    let extra_refs: Vec<&CharacterBook> = worlds.iter().collect();
    let prompt_cfg = PromptAssemblyConfig {
        system_prompt: settings.system_prompt.clone(),
        user_name: settings.user_name.clone(),
        persona_description: settings.persona_description.clone(),
        max_context_tokens: settings.max_context_tokens,
        max_response_tokens: settings.max_tokens as usize,
        formatting: Some(formatting.clone()),
        ..Default::default()
    };

    let messages = assemble_prompt(&card, &extra_refs, &transcript, &prompt_cfg);
    let macro_ctx =
        MacroContext::from_card(&card, &settings.user_name, &settings.persona_description);
    let provider = ProviderKind::from_setting(&settings.api_provider);
    let raw_prompt = if formatting.use_text_completion && provider == ProviderKind::OpenaiCompatible
    {
        Some(format_completion_prompt(&messages, &formatting, &macro_ctx))
    } else {
        None
    };
    let stop_strings = collect_stop_strings(&formatting, &macro_ctx);

    let llm_req = GenerationRequest {
        provider,
        endpoint: settings.api_endpoint.clone(),
        api_key,
        model: settings.model.clone(),
        temperature: settings.temperature,
        max_tokens: settings.max_tokens,
        messages,
        raw_prompt,
        sampler: Some(formatting.sampler.clone()),
        stop_strings,
    };

    let (tx, rx) = watch::channel(false);
    {
        let mut guard = state.abort_tx.lock().map_err(map_err)?;
        *guard = Some(tx);
    }

    let app_handle = app.clone();
    let result = stream_completion(&state.http, &llm_req, rx, |delta| {
        let _ = app_handle.emit(
            "llm-delta",
            StreamDeltaEvent {
                delta: delta.to_string(),
            },
        );
    })
    .await;

    {
        let mut guard = state.abort_tx.lock().map_err(map_err)?;
        *guard = None;
    }

    let raw_reply = match result {
        Ok(text) => text,
        Err(LlmError::Aborted) => return Err("Generation stopped".to_string()),
        Err(err) => return Err(err.to_string()),
    };
    let reply_text = post_process_reply(&raw_reply, &formatting);

    let store = state.store.lock().map_err(map_err)?;
    let mut full_transcript = store
        .load_chat(&character_file, &chat_file)
        .map_err(map_err)?;

    if as_swipe
        && let Some(last) = full_transcript.messages.last_mut()
        && last.role() == MessageRole::Assistant
    {
        last.swipes.push(reply_text.clone());
        last.swipe_id = Some(last.swipes.len() - 1);
        last.mes = reply_text;
    } else {
        full_transcript.messages.push(ChatMessage::new(
            MessageRole::Assistant,
            &card.data.name,
            reply_text,
        ));
    }

    store
        .save_chat(&character_file, &chat_file, &full_transcript)
        .map_err(map_err)?;

    Ok(full_transcript)
}

/// Returns the directory that holds user data (`data/` subfolder).
fn resolve_data_root() -> PathBuf {
    if let Ok(env_path) = std::env::var("RUSTYTAVERN_DATA") {
        return PathBuf::from(env_path);
    }

    if let Some(local_data) = dirs_next::data_local_dir() {
        return local_data.join("RustyTavern").join("data");
    }

    std::env::current_exe()
        .unwrap_or_else(|_| PathBuf::from("rustytavern"))
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join("data")
}

/// In development (`cargo run`), Tauri's `frontendDist: "./ui"` is resolved
/// relative to the process CWD. Ensure CWD matches `CARGO_MANIFEST_DIR` if present.
fn maybe_fix_dev_cwd() {
    if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
        let crate_dir = PathBuf::from(manifest_dir);
        if crate_dir.join("ui").join("index.html").exists() {
            let _ = std::env::set_current_dir(&crate_dir);
        }
    }
}

fn main() {
    maybe_fix_dev_cwd();

    let data_root = resolve_data_root();
    let store = UserStore::open(&data_root, "default-user").expect("failed to initialize data store");

    tauri::Builder::default()
        .manage(AppState {
            store: Mutex::new(store),
            http: Client::new(),
            abort_tx: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            get_ui_state,
            save_ui_state,
            get_api_key,
            save_api_key,
            delete_api_key,
            get_machine_info,
            list_characters,
            get_character,
            save_character_card,
            create_character,
            import_character_png,
            import_character_json,
            replace_character_avatar,
            set_character_favorite,
            duplicate_character,
            delete_character,
            export_character,
            get_character_gallery,
            import_character_lorebook,
            list_worlds,
            list_chats,
            list_all_recent_chats,
            create_chat,
            rename_chat,
            delete_chat,
            delete_multiple_chats,
            load_chat,
            append_user_message,
            edit_message,
            delete_message,
            switch_swipe,
            list_personas,
            save_persona,
            set_active_persona,
            set_default_persona,
            delete_persona,
            get_formatting,
            save_formatting,
            list_presets,
            get_preset,
            save_preset,
            delete_preset,
            restore_preset,
            pick_sillytavern_folder,
            scan_sillytavern_dir,
            import_sillytavern_data,
            purge_all_data,
            preview_prompt,
            list_backgrounds,
            upload_background,
            delete_background,
            abort_generation,
            generate_reply,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RustyTavern desktop");
}
