#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::Mutex;

use reqwest::Client;
use serde::Serialize;
use st_domain::{
    CardSpec, CharacterBook, CharacterBookEntry, CharacterCard, ChatMessage, ChatTranscript,
    MessageRole, PromptAssemblyConfig, assemble_prompt,
};
use st_llm::{GenerationRequest, LlmError, ProviderKind, stream_completion};
use st_storage::{AppSettings, CharacterSummary, ChatSummary, UserStore};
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

const DEFAULT_AVATAR_PNG: &[u8] = include_bytes!("../icons/icon.png");

#[tauri::command]
fn get_settings(state: State<AppState>) -> Result<AppSettings, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store.load_settings().map_err(|e| e.to_string())
}

#[tauri::command]
fn save_settings(state: State<AppState>, settings: AppSettings) -> Result<(), String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store.save_settings(&settings).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_api_key(state: State<AppState>, provider: String) -> Result<String, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store.get_api_key(&provider).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_api_key(
    state: State<AppState>,
    provider: String,
    api_key: String,
) -> Result<(), String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store
        .set_api_key(&provider, &api_key)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_characters(state: State<AppState>) -> Result<Vec<CharacterSummary>, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    let mut chars = store.list_characters().map_err(|e| e.to_string())?;

    if chars.is_empty() {
        let mut starter = CharacterCard::new(
            "Seraphina",
            "An archivist of lost libraries who speaks with dry wit and precision.",
            "Welcome to **RustyTavern**. Pick a character card or import any SillyTavern `.png` card to begin.",
            CardSpec::V3,
        )
        .map_err(|e| e.to_string())?;
        starter.data.personality = "Observant, eloquent, quietly amused.".to_string();
        starter.data.scenario = "A candlelit archive lined with brass astrolabes.".to_string();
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
            .map_err(|e| e.to_string())?;
        chars.push(summary);
    }

    Ok(chars)
}

#[tauri::command]
fn get_character(state: State<AppState>, file_name: String) -> Result<CharacterCard, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store.get_character(&file_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_character_card(
    state: State<AppState>,
    file_name: String,
    card: CharacterCard,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store
        .save_character(&file_name, &card)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn create_character(
    state: State<AppState>,
    name: String,
    description: String,
    first_mes: String,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    let card = CharacterCard::new(name, description, first_mes, CardSpec::V3)
        .map_err(|e| e.to_string())?;
    store
        .create_character_png(DEFAULT_AVATAR_PNG, &card)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn import_character_png(
    state: State<AppState>,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<CharacterSummary, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store
        .import_character_png(&file_name, &bytes)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_chats(
    state: State<AppState>,
    character_file: String,
) -> Result<Vec<ChatSummary>, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store.list_chats(&character_file).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_chat(
    state: State<AppState>,
    character_file: String,
) -> Result<(String, ChatTranscript), String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    let settings = store.load_settings().map_err(|e| e.to_string())?;
    store
        .create_chat(&character_file, &settings.user_name)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn load_chat(
    state: State<AppState>,
    character_file: String,
    chat_file: String,
) -> Result<ChatTranscript, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store
        .load_chat(&character_file, &chat_file)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn append_user_message(
    state: State<AppState>,
    character_file: String,
    chat_file: String,
    content: String,
) -> Result<ChatTranscript, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    let settings = store.load_settings().map_err(|e| e.to_string())?;
    let mut transcript = store
        .load_chat(&character_file, &chat_file)
        .map_err(|e| e.to_string())?;

    transcript
        .messages
        .push(ChatMessage::new(MessageRole::User, &settings.user_name, content));

    store
        .save_chat(&character_file, &chat_file, &transcript)
        .map_err(|e| e.to_string())?;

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
    let store = state.store.lock().map_err(|e| e.to_string())?;
    let mut transcript = store
        .load_chat(&character_file, &chat_file)
        .map_err(|e| e.to_string())?;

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
        .map_err(|e| e.to_string())?;
    Ok(transcript)
}

#[tauri::command]
fn delete_message(
    state: State<AppState>,
    character_file: String,
    chat_file: String,
    index: usize,
) -> Result<ChatTranscript, String> {
    let store = state.store.lock().map_err(|e| e.to_string())?;
    let mut transcript = store
        .load_chat(&character_file, &chat_file)
        .map_err(|e| e.to_string())?;

    if index >= transcript.messages.len() {
        return Err("message index out of range".to_string());
    }
    transcript.messages.remove(index);

    store
        .save_chat(&character_file, &chat_file, &transcript)
        .map_err(|e| e.to_string())?;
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
    let store = state.store.lock().map_err(|e| e.to_string())?;
    let mut transcript = store
        .load_chat(&character_file, &chat_file)
        .map_err(|e| e.to_string())?;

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
        .map_err(|e| e.to_string())?;
    Ok(transcript)
}

#[tauri::command]
fn abort_generation(state: State<AppState>) -> Result<(), String> {
    let guard = state.abort_tx.lock().map_err(|e| e.to_string())?;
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
    let (card, settings, api_key, worlds, transcript) = {
        let store = state.store.lock().map_err(|e| e.to_string())?;
        let card = store.get_character(&character_file).map_err(|e| e.to_string())?;
        let settings = store.load_settings().map_err(|e| e.to_string())?;
        let api_key = store
            .get_api_key(&settings.api_provider)
            .map_err(|e| e.to_string())?;
        let worlds = store.load_all_worlds().map_err(|e| e.to_string())?;
        let mut transcript = store
            .load_chat(&character_file, &chat_file)
            .map_err(|e| e.to_string())?;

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

        (card, settings, api_key, worlds, transcript)
    };

    let extra_refs: Vec<&CharacterBook> = worlds.iter().collect();
    let prompt_cfg = PromptAssemblyConfig {
        system_prompt: settings.system_prompt.clone(),
        user_name: settings.user_name.clone(),
        persona_description: settings.persona_description.clone(),
        max_context_tokens: settings.max_context_tokens,
        max_response_tokens: settings.max_tokens as usize,
        ..Default::default()
    };

    let messages = assemble_prompt(&card, &extra_refs, &transcript, &prompt_cfg);
    let llm_req = GenerationRequest {
        provider: ProviderKind::from_setting(&settings.api_provider),
        endpoint: settings.api_endpoint.clone(),
        api_key,
        model: settings.model.clone(),
        temperature: settings.temperature,
        max_tokens: settings.max_tokens,
        messages,
    };

    let (tx, rx) = watch::channel(false);
    {
        let mut guard = state.abort_tx.lock().map_err(|e| e.to_string())?;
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
        let mut guard = state.abort_tx.lock().map_err(|e| e.to_string())?;
        *guard = None;
    }

    let reply_text = match result {
        Ok(text) => text,
        Err(LlmError::Aborted) => return Err("Generation stopped".to_string()),
        Err(err) => return Err(err.to_string()),
    };

    let store = state.store.lock().map_err(|e| e.to_string())?;
    let mut full_transcript = store
        .load_chat(&character_file, &chat_file)
        .map_err(|e| e.to_string())?;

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
        .map_err(|e| e.to_string())?;

    Ok(full_transcript)
}

fn resolve_data_root() -> PathBuf {
    std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("data")
}

fn main() {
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
            get_api_key,
            save_api_key,
            list_characters,
            get_character,
            save_character_card,
            create_character,
            import_character_png,
            list_chats,
            create_chat,
            load_chat,
            append_user_message,
            edit_message,
            delete_message,
            switch_swipe,
            abort_generation,
            generate_reply,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RustyTavern desktop");
}
