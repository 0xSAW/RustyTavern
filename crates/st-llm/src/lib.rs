//! Streaming LLM API connectors for RustyTavern.
//!
//! Supports OpenAI-compatible (`/chat/completions` & local `/completions`),
//! Anthropic Claude (`/v1/messages`), and Google Gemini (`streamGenerateContent?alt=sse`)
//! via `reqwest` SSE streams with local LLM sampler parameters and stop strings.

use std::time::{Duration, Instant};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use st_domain::{MessageRole, PromptMessage, SamplerProfile};
use thiserror::Error;
use tokio::sync::watch;

/// Supported LLM API dialects.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProviderKind {
    /// Local / generic OpenAI-compatible servers (Ollama, llama.cpp, KoboldCpp, LM Studio, oobabooga, Tabby, vLLM, Aphrodite).
    OpenaiCompatible,
    Openai,
    #[serde(rename = "deepseek")]
    DeepSeek,
    #[serde(rename = "openrouter")]
    OpenRouter,
    #[serde(rename = "xai")]
    Xai,
    Groq,
    #[serde(rename = "mistralai")]
    MistralAi,
    Cohere,
    Anthropic,
    Gemini,
    AzureOpenAi,
    /// Hosted OpenAI-compatible cloud providers (Fireworks, Together, Chutes, ElectronHub, SiliconFlow, Moonshot, MiniMax, Z.AI, AI21, AIMLAPI, NanoGPT, Perplexity, Pollinations, CometAPI, Workers AI, Featherless, InfermaticAI, Mancer, DreamGen, HuggingFace).
    CloudOpenAi,
}

impl ProviderKind {
    pub fn from_setting(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "openai" => Self::Openai,
            "deepseek" => Self::DeepSeek,
            "openrouter" => Self::OpenRouter,
            "xai" => Self::Xai,
            "groq" => Self::Groq,
            "mistralai" | "mistral" => Self::MistralAi,
            "cohere" => Self::Cohere,
            "anthropic" | "claude" => Self::Anthropic,
            "gemini" | "google" | "makersuite" | "vertexai" => Self::Gemini,
            "azure_openai" | "azure-openai" | "azure" => Self::AzureOpenAi,
            "fireworks" | "togetherai" | "chutes" | "electronhub" | "siliconflow"
            | "siliconflow_cn" | "moonshot" | "minimax" | "minimax_cn" | "zai" | "zai_coding"
            | "ai21" | "aimlapi" | "nanogpt" | "perplexity" | "pollinations" | "cometapi"
            | "workers_ai" | "featherless" | "infermaticai" | "mancer" | "dreamgen"
            | "huggingface" => Self::CloudOpenAi,
            _ => Self::OpenaiCompatible,
        }
    }

    pub fn supports_text_completion(self) -> bool {
        matches!(
            self,
            Self::OpenaiCompatible | Self::OpenRouter | Self::CloudOpenAi
        )
    }

    fn is_openai_dialect(self) -> bool {
        matches!(
            self,
            Self::OpenaiCompatible
                | Self::Openai
                | Self::DeepSeek
                | Self::OpenRouter
                | Self::Xai
                | Self::Groq
                | Self::MistralAi
                | Self::AzureOpenAi
                | Self::CloudOpenAi
        )
    }
}

/// Returns `true` if a raw RustyTavern provider ID supports Text Completion (`/completions`).
pub fn provider_supports_text_completion(raw: &str) -> bool {
    matches!(
        raw.trim().to_ascii_lowercase().as_str(),
        "openai-compatible"
            | "custom"
            | "ollama"
            | "llamacpp"
            | "lmstudio"
            | "koboldcpp"
            | "ooba"
            | "vllm"
            | "aphrodite"
            | "tabby"
            | "openrouter"
            | "togetherai"
            | "featherless"
            | "infermaticai"
            | "mancer"
            | "dreamgen"
            | "huggingface"
    )
}

/// Request configuration for generating an assistant completion.
#[derive(Debug, Clone)]
pub struct GenerationRequest {
    pub provider: ProviderKind,
    pub raw_provider_id: String,
    pub endpoint: String,
    pub api_key: String,
    pub model: String,
    pub temperature: f32,
    pub max_tokens: u32,
    pub max_context_tokens: usize,
    pub messages: Vec<PromptMessage>,
    pub raw_prompt: Option<String>,
    pub sampler: Option<SamplerProfile>,
    pub stop_strings: Vec<String>,
    pub request_reasoning: bool,
    pub reasoning_effort: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TextDialect {
    OpenAiCompletions,
    KoboldNative,
    LlamaCppNative,
}

fn detect_text_dialect(raw_provider_id: &str, endpoint: &str) -> TextDialect {
    let lower_prov = raw_provider_id.trim().to_ascii_lowercase();
    let lower_ep = endpoint.trim().trim_end_matches('/').to_ascii_lowercase();
    if lower_ep.contains("/api/extra/generate") || lower_ep.contains("/api/v1") {
        return TextDialect::KoboldNative;
    }
    if lower_prov == "koboldcpp"
        && !lower_ep.ends_with("/v1")
        && !lower_ep.ends_with("/completions")
    {
        return TextDialect::KoboldNative;
    }
    if lower_ep.ends_with("/completion") && !lower_ep.ends_with("/chat/completions") {
        return TextDialect::LlamaCppNative;
    }
    if lower_prov == "llamacpp" && !lower_ep.ends_with("/v1") && !lower_ep.ends_with("/completions")
    {
        return TextDialect::LlamaCppNative;
    }
    TextDialect::OpenAiCompletions
}

/// Diagnostic output returned by `test_connection`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub status: Option<u16>,
    pub latency_ms: u64,
    pub endpoint_tested: String,
    pub key_hint: String,
    pub message: String,
    pub models: Vec<String>,
}

/// Strips accidental whitespace, quotes, or `"Bearer "` prefix from an API key.
pub fn clean_api_key(raw: &str) -> String {
    let mut s = raw.trim().trim_matches(|c| c == '"' || c == '\'').trim();
    if let Some(rest) = s
        .strip_prefix("Bearer ")
        .or_else(|| s.strip_prefix("bearer "))
    {
        s = rest.trim().trim_matches(|c| c == '"' || c == '\'').trim();
    }
    s.chars().filter(|c| !c.is_control()).collect()
}

/// Formats a non-sensitive key hint (`****abcd (len N)`) for diagnostics.
pub fn mask_key_hint(raw: &str) -> String {
    let clean = clean_api_key(raw);
    if clean.is_empty() {
        return "none".to_string();
    }
    let len = clean.chars().count();
    let tail: String = clean
        .chars()
        .rev()
        .take(4)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    if len <= 4 {
        format!("**** (len {len})")
    } else {
        format!("****{tail} (len {len})")
    }
}

fn apply_provider_auth_headers(
    mut builder: reqwest::RequestBuilder,
    provider: ProviderKind,
    endpoint: &str,
    clean_key: &str,
) -> reqwest::RequestBuilder {
    let lower_ep = endpoint.to_ascii_lowercase();
    if provider == ProviderKind::OpenRouter
        || lower_ep.contains("openrouter.ai")
        || lower_ep.contains("aimlapi.com")
        || lower_ep.contains("featherless.ai")
    {
        builder = builder
            .header("HTTP-Referer", "https://rustytavern.app")
            .header("X-Title", "RustyTavern");
    }

    match provider {
        ProviderKind::Anthropic => {
            if !clean_key.is_empty() {
                builder = builder
                    .header("x-api-key", clean_key)
                    .header("anthropic-version", "2023-06-01");
            }
        }
        ProviderKind::AzureOpenAi => {
            if !clean_key.is_empty() {
                builder = builder.header("api-key", clean_key);
            }
        }
        ProviderKind::Gemini => {
            if clean_key.starts_with("ya29.") {
                builder = builder.bearer_auth(clean_key);
            }
        }
        _ => {
            if !clean_key.is_empty() {
                builder = builder.bearer_auth(clean_key);
            }
        }
    }
    builder
}

fn append_azure_api_version(url: &str) -> String {
    if url.contains("api-version=") {
        url.to_string()
    } else if url.contains('?') {
        format!("{url}&api-version=2024-10-21")
    } else {
        format!("{url}?api-version=2024-10-21")
    }
}

fn build_models_url(provider: ProviderKind, endpoint: &str, api_key: &str) -> String {
    let base = endpoint.trim().trim_end_matches('/');
    let lower = base.to_ascii_lowercase();
    match provider {
        ProviderKind::Gemini => {
            if api_key.is_empty() || api_key.starts_with("ya29.") {
                format!("{base}/models")
            } else {
                format!("{base}/models?key={api_key}")
            }
        }
        ProviderKind::Anthropic => {
            let root = base.trim_end_matches("/messages");
            format!("{root}/models")
        }
        ProviderKind::Cohere => {
            let root = base.trim_end_matches("/chat").trim_end_matches("/v2");
            if root == base && base.ends_with("/v1") {
                format!("{base}/models")
            } else if root.ends_with("/v1") {
                format!("{root}/models")
            } else {
                format!("{root}/v1/models")
            }
        }
        ProviderKind::AzureOpenAi => {
            let url = if lower.contains("/openai/deployments/") {
                let prefix = base
                    .split("/openai/deployments/")
                    .next()
                    .unwrap_or(base)
                    .trim_end_matches('/');
                format!("{prefix}/openai/models")
            } else {
                format!("{base}/models")
            };
            append_azure_api_version(&url)
        }
        _ => {
            if lower.contains("api.cloudflare.com/client/v4/accounts") && lower.ends_with("/ai/v1")
            {
                let account_root = base.trim_end_matches("/ai/v1").trim_end_matches("/ai/V1");
                return format!(
                    "{account_root}/ai/models/search?task=Text+Generation&per_page=1000"
                );
            }
            if lower.contains("pollinations.ai") && lower.ends_with("/v1") {
                return format!("{}/models", base.trim_end_matches("/v1"));
            }
            if lower.ends_with("/api/v1") || lower.contains("/api/extra/generate") {
                let root = base
                    .split("/api/")
                    .next()
                    .unwrap_or(base)
                    .trim_end_matches('/');
                return format!("{root}/api/v1/model");
            }
            let root = base
                .trim_end_matches("/chat/completions")
                .trim_end_matches("/completions")
                .trim_end_matches("/completion");
            format!("{root}/models")
        }
    }
}

/// Tests API connectivity, credentials, and available models for the selected provider.
pub async fn test_connection(
    client: &Client,
    provider: ProviderKind,
    endpoint: &str,
    api_key: &str,
    model: &str,
) -> ConnectionTestResult {
    let base = endpoint.trim().trim_end_matches('/');
    let clean_key = clean_api_key(api_key);
    let key_hint = mask_key_hint(&clean_key);
    let started = Instant::now();

    if !base.starts_with("http://") && !base.starts_with("https://") {
        return ConnectionTestResult {
            ok: false,
            status: None,
            latency_ms: 0,
            endpoint_tested: base.to_string(),
            key_hint,
            message: "Endpoint URL must start with http:// or https://".to_string(),
            models: Vec::new(),
        };
    }

    let is_pollinations = base.to_ascii_lowercase().contains("pollinations.ai");
    let requires_key = matches!(
        provider,
        ProviderKind::DeepSeek
            | ProviderKind::Openai
            | ProviderKind::Anthropic
            | ProviderKind::Gemini
            | ProviderKind::OpenRouter
            | ProviderKind::Xai
            | ProviderKind::Groq
            | ProviderKind::MistralAi
            | ProviderKind::Cohere
            | ProviderKind::AzureOpenAi
    ) || (provider == ProviderKind::CloudOpenAi && !is_pollinations);

    if requires_key && clean_key.is_empty() {
        return ConnectionTestResult {
            ok: false,
            status: None,
            latency_ms: 0,
            endpoint_tested: base.to_string(),
            key_hint,
            message: "API key is empty.".to_string(),
            models: Vec::new(),
        };
    }

    let models_url = build_models_url(provider, base, &clean_key);
    let req_builder = apply_provider_auth_headers(
        client.get(&models_url).timeout(Duration::from_secs(12)),
        provider,
        base,
        &clean_key,
    );

    match req_builder.send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let latency_ms = started.elapsed().as_millis() as u64;
            let body = resp.text().await.unwrap_or_default();

            if (200..300).contains(&status) {
                let models = extract_model_ids(provider, &body);
                return ConnectionTestResult {
                    ok: true,
                    status: Some(status),
                    latency_ms,
                    endpoint_tested: redact_url_key(&models_url),
                    key_hint,
                    message: format!("Connected ({latency_ms} ms) — {} model(s).", models.len()),
                    models,
                };
            }

            // Endpoints that do not expose GET /models (e.g. Perplexity, KoboldCpp, TabbyAPI).
            if matches!(status, 404 | 405 | 501)
                && matches!(
                    provider,
                    ProviderKind::OpenaiCompatible | ProviderKind::CloudOpenAi
                )
            {
                return probe_minimal_completion(
                    client, provider, base, &clean_key, model, started,
                )
                .await;
            }

            let detail = extract_api_error(&body);
            let key_note = if provider == ProviderKind::DeepSeek
                && clean_key.len() == 32
                && !clean_key.starts_with("sk-")
            {
                " (missing sk- prefix?)"
            } else {
                ""
            };
            let message = format!("HTTP {status} ({key_hint}): {detail}{key_note}");
            ConnectionTestResult {
                ok: false,
                status: Some(status),
                latency_ms,
                endpoint_tested: redact_url_key(&models_url),
                key_hint,
                message,
                models: Vec::new(),
            }
        }
        Err(err) => ConnectionTestResult {
            ok: false,
            status: None,
            latency_ms: started.elapsed().as_millis() as u64,
            endpoint_tested: redact_url_key(&models_url),
            key_hint,
            message: format!("Network error reaching endpoint: {err}"),
            models: Vec::new(),
        },
    }
}

async fn probe_minimal_completion(
    client: &Client,
    provider: ProviderKind,
    base: &str,
    clean_key: &str,
    model: &str,
    started: Instant,
) -> ConnectionTestResult {
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };
    let probe_model = if model.trim().is_empty() {
        "local-model"
    } else {
        model.trim()
    };
    let payload = json!({
        "model": probe_model,
        "messages": [{"role": "user", "content": "Hi"}],
        "max_tokens": 1,
        "stream": false,
    });
    let builder = apply_provider_auth_headers(
        client
            .post(&url)
            .timeout(Duration::from_secs(12))
            .json(&payload),
        provider,
        base,
        clean_key,
    );
    let key_hint = mask_key_hint(clean_key);
    match builder.send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let latency_ms = started.elapsed().as_millis() as u64;
            let body = resp.text().await.unwrap_or_default();
            if (200..300).contains(&status) {
                ConnectionTestResult {
                    ok: true,
                    status: Some(status),
                    latency_ms,
                    endpoint_tested: url,
                    key_hint,
                    message: format!(
                        "Connected via chat/completions probe in {latency_ms} ms ({provider:?})."
                    ),
                    models: Vec::new(),
                }
            } else {
                ConnectionTestResult {
                    ok: false,
                    status: Some(status),
                    latency_ms,
                    endpoint_tested: url,
                    key_hint,
                    message: format!("HTTP {status}: {}", extract_api_error(&body)),
                    models: Vec::new(),
                }
            }
        }
        Err(err) => ConnectionTestResult {
            ok: false,
            status: None,
            latency_ms: started.elapsed().as_millis() as u64,
            endpoint_tested: url,
            key_hint,
            message: format!("Connection failed: {err}"),
            models: Vec::new(),
        },
    }
}

fn redact_url_key(url: &str) -> String {
    if let Some((left, _)) = url.split_once("key=") {
        format!("{left}key=****")
    } else {
        url.to_string()
    }
}

fn extract_api_error(body: &str) -> String {
    if let Ok(v) = serde_json::from_str::<Value>(body)
        && let Some(msg) = v
            .get("error")
            .and_then(|e| e.get("message").or(Some(e)))
            .and_then(|m| m.as_str())
    {
        return msg.to_string();
    }
    let trimmed = body.trim();
    if trimmed.is_empty() {
        "Empty response body".to_string()
    } else {
        trimmed.chars().take(240).collect()
    }
}

fn push_model_entries(ids: &mut Vec<String>, provider: ProviderKind, arr: &[Value]) {
    for item in arr {
        if let Some(s) = item.as_str() {
            ids.push(s.to_string());
            continue;
        }
        if let Some(name) = item
            .get("id")
            .or_else(|| item.get("name"))
            .or_else(|| item.get("model"))
            .and_then(|n| n.as_str())
        {
            let cleaned = if provider == ProviderKind::Gemini {
                name.strip_prefix("models/").unwrap_or(name)
            } else {
                name
            };
            if !cleaned.is_empty() {
                ids.push(cleaned.to_string());
            }
        }
    }
}

fn extract_model_ids(provider: ProviderKind, body: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return Vec::new();
    };
    let mut ids = Vec::new();
    if let Some(arr) = v.as_array() {
        push_model_entries(&mut ids, provider, arr);
    }
    for key in ["data", "models", "result"] {
        if let Some(arr) = v.get(key).and_then(|m| m.as_array()) {
            push_model_entries(&mut ids, provider, arr);
        } else if key == "result"
            && let Some(single) = v.get(key).and_then(|m| m.as_str())
            && !single.is_empty()
        {
            ids.push(single.to_string());
        }
    }
    ids.sort();
    ids.dedup();
    ids
}

/// Fetches the live model IDs exposed by the selected provider endpoint.
pub async fn fetch_models(
    client: &Client,
    provider: ProviderKind,
    endpoint: &str,
    api_key: &str,
) -> Result<Vec<String>, String> {
    let res = test_connection(client, provider, endpoint, api_key, "").await;
    if res.ok {
        Ok(res.models)
    } else {
        Err(res.message)
    }
}

/// Errors returned by LLM connectors.
#[derive(Debug, Error)]
pub enum LlmError {
    #[error("HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),

    #[error("API returned status {status}: {body}")]
    ApiStatus { status: u16, body: String },

    #[error("{0}")]
    Stream(&'static str),

    #[error("generation aborted by user")]
    Aborted,
}

/// Token usage reported by an LLM provider during streaming.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TokenUsage {
    pub reasoning_tokens: Option<u32>,
    pub prompt_tokens: Option<u32>,
    pub completion_tokens: Option<u32>,
    pub total_tokens: Option<u32>,
}

/// Completed stream text plus optional API-reported token usage.
#[derive(Debug, Clone, Default)]
pub struct CompletionOutput {
    pub text: String,
    pub usage: TokenUsage,
    pub aborted: bool,
    /// Set when the stream died mid-reply and `text` is the salvaged partial.
    pub interrupted: Option<String>,
}

/// Streams tokens for `req`, invoking `on_delta` for each incremental text chunk,
/// and returns the complete assembled assistant response and token usage.
pub async fn stream_completion<F>(
    client: &Client,
    req: &GenerationRequest,
    abort_rx: watch::Receiver<bool>,
    on_delta: F,
) -> Result<CompletionOutput, LlmError>
where
    F: FnMut(&str) + Send,
{
    let first = stream_limit("RT_FIRST_TOKEN_SECONDS", 180);
    let idle = stream_limit("RT_STREAM_IDLE_SECONDS", 60);
    let open = async {
        let response = open_completion(client, req).await?;
        let json = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|s| s.starts_with("application/json"));
        Ok((response.bytes_stream(), json))
    };
    drive_completion(open, req.provider, abort_rx, on_delta, first, idle).await
}

async fn drive_completion<S, B>(
    open: impl Future<Output = Result<(S, bool), LlmError>>,
    provider: ProviderKind,
    mut abort_rx: watch::Receiver<bool>,
    mut on_delta: impl FnMut(&str),
    first: Duration,
    idle: Duration,
) -> Result<CompletionOutput, LlmError>
where
    S: futures_util::Stream<Item = Result<B, reqwest::Error>> + Unpin,
    B: AsRef<[u8]>,
{
    let deadline = tokio::time::Instant::now() + first;
    let (mut stream, mut json_body) = tokio::select! {
        biased;
        _ = cancelled(&mut abort_rx) => return Err(LlmError::Aborted),
        _ = tokio::time::sleep_until(deadline) => return Err(LlmError::Stream("Timed out waiting for response headers")),
        result = open => result?,
    };
    let mut body = Vec::new();
    let mut aggregator = StreamAggregator::default();
    let mut next_deadline = deadline;
    let mut phase = "Timed out waiting for the first token";
    loop {
        tokio::select! {
            biased;
            _ = cancelled(&mut abort_rx) => {
                if aggregator.is_empty() { return Err(LlmError::Aborted); }
                let mut out = aggregator.finish();
                out.aborted = true;
                return Ok(out);
            }
            _ = tokio::time::sleep_until(next_deadline) => {
                if aggregator.finished_choice { break; }
                return finish_on_stream_error(aggregator, LlmError::Stream(phase));
            }
            next = stream.next() => {
                let bytes = match next {
                    None => {
                        if !body.is_empty() {
                            let json = serde_json::from_slice::<Value>(&body)
                                .map_err(|_| LlmError::Stream("Invalid JSON completion"))?;
                            aggregator.push_bytes(format!("data: {json}\n").as_bytes(), provider, &mut on_delta);
                        }
                        // A final SSE line need not be followed by a newline.
                        if !aggregator.buffer.is_empty() {
                            aggregator.push_bytes(b"\n", provider, &mut on_delta);
                        }
                        break;
                    }
                    Some(Err(_)) if aggregator.finished_choice => break,
                    Some(Err(err)) => return finish_on_stream_error(aggregator, err.into()),
                    Some(Ok(bytes)) => bytes,
                };
                if aggregator.buffer.len().saturating_add(body.len()).saturating_add(bytes.as_ref().len()) > 16 * 1024 * 1024 {
                    return finish_on_stream_error(aggregator, LlmError::Stream("Response frame too large"));
                }
                if json_body {
                    body.extend_from_slice(bytes.as_ref());
                    match body.iter().find(|b| !b.is_ascii_whitespace()) {
                        Some(b'{') | None => continue,
                        _ => json_body = false, // SSE with an incorrect Content-Type.
                    }
                }
                let was_finished = aggregator.finished_choice;
                let previous = aggregator.full_text.len();
                if body.is_empty() {
                    aggregator.push_bytes(bytes.as_ref(), provider, &mut on_delta);
                } else {
                    aggregator.push_bytes(&body, provider, &mut on_delta);
                    body.clear();
                }
                if aggregator.done || aggregator.failed { break; }
                if !was_finished && aggregator.finished_choice {
                    // Allow a trailing usage frame but never wait indefinitely for [DONE].
                    next_deadline = tokio::time::Instant::now() + Duration::from_secs(1);
                } else if !aggregator.finished_choice && aggregator.full_text.len() > previous {
                    // Comments, role-only deltas and heartbeat frames aren't progress.
                    phase = "Generation stalled while waiting for more text";
                    next_deadline = tokio::time::Instant::now() + idle;
                }
            }
        }
    }
    if aggregator.failed {
        return finish_on_stream_error(
            aggregator,
            LlmError::Stream("Provider returned a stream error"),
        );
    }
    if aggregator.expects_finish && !aggregator.finished_choice && !aggregator.done {
        return finish_on_stream_error(
            aggregator,
            LlmError::Stream("Stream closed without a completion marker"),
        );
    }
    if aggregator.is_empty() {
        return Err(LlmError::Stream("Provider returned no usable text"));
    }
    Ok(aggregator.finish())
}

fn stream_limit(key: &str, fallback: u64) -> Duration {
    Duration::from_secs(
        std::env::var(key)
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|v| (1..=3600).contains(v))
            .unwrap_or(fallback),
    )
}

async fn cancelled(rx: &mut watch::Receiver<bool>) {
    // Losing the owner is cancellation, never a successful completion.
    let _ = rx.wait_for(|stop| *stop).await;
}

async fn open_completion(
    client: &Client,
    req: &GenerationRequest,
) -> Result<reqwest::Response, LlmError> {
    let is_text_completion = req.provider.supports_text_completion() && req.raw_prompt.is_some();
    let response = if is_text_completion {
        match detect_text_dialect(&req.raw_provider_id, &req.endpoint) {
            TextDialect::KoboldNative => send_kobold_request(client, req).await?,
            TextDialect::LlamaCppNative => send_llamacpp_request(client, req).await?,
            TextDialect::OpenAiCompletions => send_openai_request(client, req, true).await?,
        }
    } else if req.provider.is_openai_dialect() {
        send_openai_request(client, req, false).await?
    } else {
        match req.provider {
            ProviderKind::Anthropic => send_anthropic_request(client, req).await?,
            ProviderKind::Gemini => send_gemini_request(client, req).await?,
            ProviderKind::Cohere => send_cohere_request(client, req).await?,
            _ => send_openai_request(client, req, false).await?,
        }
    };

    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        eprintln!(
            "[LLM ERROR] status={} body={}",
            status.as_u16(),
            body.chars().take(300).collect::<String>()
        );
        return Err(LlmError::ApiStatus {
            status: status.as_u16(),
            body,
        });
    }

    Ok(response)
}

/// Accumulates one streaming completion: SSE framing, delta text and token usage.
#[derive(Default)]
struct StreamAggregator {
    buffer: Vec<u8>,
    full_text: String,
    in_thinking: bool,
    usage: TokenUsage,
    done: bool,
    finished_choice: bool,
    failed: bool,
    expects_finish: bool,
}

impl StreamAggregator {
    fn is_empty(&self) -> bool {
        self.full_text.trim().is_empty()
    }

    /// Feeds raw bytes from the response body, emitting every complete SSE delta.
    fn push_bytes<F>(&mut self, bytes: &[u8], provider: ProviderKind, on_delta: &mut F)
    where
        F: FnMut(&str),
    {
        // HTTP reads can split a UTF-8 scalar. Decode only complete SSE lines.
        let mut rest = bytes;
        while let Some(end) = rest.iter().position(|&b| b == b'\n') {
            let part = &rest[..end];
            rest = &rest[end + 1..];
            let bytes = if self.buffer.is_empty() {
                part
            } else {
                self.buffer.extend_from_slice(part);
                &self.buffer
            };
            let line = String::from_utf8_lossy(bytes);
            let line = line.trim_end_matches('\r');
            if is_stream_end_line(line) {
                self.buffer.clear();
                self.done = true;
                return;
            }
            // JSON completions use choices[].message instead of choices[].delta.
            let payload = line
                .strip_prefix("data:")
                .map(str::trim)
                .unwrap_or(line.trim());
            let delta = if let Ok(json) = serde_json::from_str::<Value>(payload) {
                if !json["error"].is_null() || json["type"] == "error" {
                    self.failed = true;
                    self.buffer.clear();
                    return;
                }
                // EOF after a chat delta without a stop marker can be a truncated reply.
                self.expects_finish |= json["choices"][0]["delta"].is_object();
                if json["choices"][0]["finish_reason"]
                    .as_str()
                    .is_some_and(|s| !s.is_empty())
                    || json["candidates"][0]["finishReason"]
                        .as_str()
                        .is_some_and(|s| !s.is_empty())
                    || json["stop"] == true
                    || json["done"] == true
                {
                    self.finished_choice = true;
                }
                parse_delta_json(provider, &json)
            } else {
                SseDelta::default()
            };
            self.buffer.clear();
            if delta.usage.reasoning_tokens.is_some() {
                self.usage.reasoning_tokens = delta.usage.reasoning_tokens;
            }
            if delta.usage.prompt_tokens.is_some() {
                self.usage.prompt_tokens = delta.usage.prompt_tokens;
            }
            if delta.usage.completion_tokens.is_some() {
                self.usage.completion_tokens = delta.usage.completion_tokens;
            }
            if delta.usage.total_tokens.is_some() {
                self.usage.total_tokens = delta.usage.total_tokens;
            }
            if let Some(reason) = delta.reasoning
                && !reason.is_empty()
            {
                if !self.in_thinking {
                    self.in_thinking = true;
                    self.emit("<\u{200b}think>\n", on_delta);
                }
                self.emit(&reason, on_delta);
            }
            if let Some(content) = delta.content
                && !content.is_empty()
            {
                if self.in_thinking {
                    self.in_thinking = false;
                    self.emit("\n<\u{200b}/think>\n\n", on_delta);
                }
                self.emit(&content, on_delta);
            }
        }
        self.buffer.extend_from_slice(rest);
    }

    fn emit<F>(&mut self, chunk: &str, on_delta: &mut F)
    where
        F: FnMut(&str),
    {
        if !chunk.is_empty() {
            self.full_text.push_str(chunk);
            on_delta(chunk);
        }
    }

    /// Closes any unterminated reasoning block and derives the missing token totals.
    fn finish(mut self) -> CompletionOutput {
        if self.in_thinking {
            self.full_text.push_str("\n<\u{200b}/think>\n");
        }
        if self.usage.total_tokens.is_none()
            && let (Some(p), Some(c)) = (self.usage.prompt_tokens, self.usage.completion_tokens)
        {
            self.usage.total_tokens = Some(p + c);
        }
        CompletionOutput {
            text: self.full_text,
            usage: self.usage,
            aborted: false,
            interrupted: None,
        }
    }
}

/// Keeps the text that already arrived when the connection dies mid-stream, and only
/// reports a hard error when nothing was streamed at all.
fn finish_on_stream_error(
    aggregator: StreamAggregator,
    err: LlmError,
) -> Result<CompletionOutput, LlmError> {
    if aggregator.is_empty() {
        return Err(err);
    }
    eprintln!(
        "[LLM] stream interrupted after {} chars: {}",
        aggregator.full_text.chars().count(),
        err
    );
    let mut out = aggregator.finish();
    out.aborted = true;
    out.interrupted = Some(err.to_string());
    Ok(out)
}

fn apply_sampling(
    body: &mut Map<String, Value>,
    req: &GenerationRequest,
    text_completion: bool,
    is_deepseek_reasoner: bool,
) {
    if !is_deepseek_reasoner {
        body.insert("temperature".to_string(), json!(req.temperature));
    }
    if !is_deepseek_reasoner && let Some(sampler) = &req.sampler {
        body.insert("top_p".to_string(), json!(sampler.top_p));
        body.insert("frequency_penalty".to_string(), json!(sampler.freq_pen));
        body.insert("presence_penalty".to_string(), json!(sampler.presence_pen));
        if matches!(
            req.provider,
            ProviderKind::OpenaiCompatible | ProviderKind::OpenRouter | ProviderKind::CloudOpenAi
        ) {
            let explicit = req.raw_provider_id == "featherless"
                || req.endpoint.to_ascii_lowercase().contains("featherless.ai")
                || req.provider == ProviderKind::OpenaiCompatible;
            if sampler.top_k > 0 {
                body.insert("top_k".to_string(), json!(sampler.top_k));
            }
            if explicit || sampler.min_p > 0.0 {
                body.insert("min_p".to_string(), json!(sampler.min_p));
            }
            if explicit || (sampler.rep_pen - 1.0).abs() > 0.001 {
                body.insert("repetition_penalty".to_string(), json!(sampler.rep_pen));
            }
            if text_completion && req.provider == ProviderKind::OpenaiCompatible {
                if (sampler.typical_p - 1.0).abs() > 0.001 {
                    body.insert("typical_p".to_string(), json!(sampler.typical_p));
                }
                if sampler.rep_pen_range > 0 {
                    body.insert("repeat_last_n".to_string(), json!(sampler.rep_pen_range));
                }
                if sampler.mirostat_mode > 0 {
                    body.insert("mirostat".to_string(), json!(sampler.mirostat_mode));
                    body.insert("mirostat_tau".to_string(), json!(sampler.mirostat_tau));
                    body.insert("mirostat_eta".to_string(), json!(sampler.mirostat_eta));
                }
            }
        }
    }
}

async fn send_openai_request(
    client: &Client,
    req: &GenerationRequest,
    text_completion: bool,
) -> Result<reqwest::Response, LlmError> {
    let base = req.endpoint.trim().trim_end_matches('/');
    let mut url = if text_completion && req.provider != ProviderKind::OpenRouter {
        if base.ends_with("/completions") && !base.ends_with("/chat/completions") {
            base.to_string()
        } else if base.ends_with("/chat/completions") {
            format!("{}/completions", base.trim_end_matches("/chat/completions"))
        } else {
            format!("{base}/completions")
        }
    } else if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };
    if req.provider == ProviderKind::AzureOpenAi {
        url = append_azure_api_version(&url);
    }

    let is_deepseek_reasoner = req.provider == ProviderKind::DeepSeek
        && req.model.trim().to_ascii_lowercase().contains("reasoner");

    let max_tokens = if req.provider == ProviderKind::DeepSeek && !is_deepseek_reasoner {
        req.max_tokens.clamp(1, 8192)
    } else {
        req.max_tokens
    };

    let mut body = Map::new();
    body.insert("model".to_string(), json!(req.model.trim()));
    body.insert("max_tokens".to_string(), json!(max_tokens));
    let stream = req.sampler.as_ref().is_none_or(|s| s.streaming);
    body.insert("stream".to_string(), json!(stream));
    if stream && !text_completion && req.provider != ProviderKind::OpenaiCompatible {
        body.insert(
            "stream_options".to_string(),
            json!({ "include_usage": true }),
        );
    }

    if text_completion {
        body.insert(
            "prompt".to_string(),
            json!(req.raw_prompt.as_deref().unwrap_or("")),
        );
    } else {
        let messages: Vec<Value> = req
            .messages
            .iter()
            .map(|m| {
                let role_str = match m.role {
                    MessageRole::System => "system",
                    MessageRole::User => "user",
                    MessageRole::Assistant => "assistant",
                };
                if m.images.is_empty() {
                    json!({
                        "role": role_str,
                        "content": m.content,
                    })
                } else {
                    let mut parts = vec![json!({ "type": "text", "text": m.content })];
                    for img in &m.images {
                        parts.push(json!({
                            "type": "image_url",
                            "image_url": {
                                "url": format!("data:{};base64,{}", img.mime_type, img.base64_data)
                            }
                        }));
                    }
                    json!({
                        "role": role_str,
                        "content": parts,
                    })
                }
            })
            .collect();
        body.insert("messages".to_string(), Value::Array(messages));
    }

    if !is_deepseek_reasoner && !text_completion && req.request_reasoning {
        let effort = req.reasoning_effort.trim().to_ascii_lowercase();
        if !effort.is_empty() && effort != "auto" {
            body.insert("reasoning_effort".to_string(), json!(effort));
        }
    }

    apply_sampling(&mut body, req, text_completion, is_deepseek_reasoner);
    eprintln!(
        "[LLM HTTP] POST {} model={} mode={} temp={} max_tokens={}",
        url,
        req.model.trim(),
        if text_completion {
            "text/completions"
        } else {
            "chat/completions"
        },
        req.temperature,
        max_tokens
    );

    let mut stops: Vec<&str> = req
        .stop_strings
        .iter()
        .map(|s| s.as_str())
        .filter(|s| !s.is_empty())
        .collect();
    match req.provider {
        ProviderKind::Openai | ProviderKind::AzureOpenAi => stops.truncate(4),
        ProviderKind::DeepSeek => stops.truncate(16),
        _ => {}
    }
    if !stops.is_empty() {
        body.insert("stop".to_string(), json!(stops));
    }

    let clean_key = clean_api_key(&req.api_key);
    let builder = apply_provider_auth_headers(
        client.post(url).json(&Value::Object(body)),
        req.provider,
        base,
        &clean_key,
    );
    Ok(builder.send().await?)
}

async fn send_kobold_request(
    client: &Client,
    req: &GenerationRequest,
) -> Result<reqwest::Response, LlmError> {
    let base = req.endpoint.trim().trim_end_matches('/');
    let root = base
        .split("/api/")
        .next()
        .unwrap_or(base)
        .trim_end_matches('/');
    let url = format!("{root}/api/extra/generate/stream");
    let samp = req.sampler.clone().unwrap_or_default();
    let mut body = json!({
        "prompt": req.raw_prompt.as_deref().unwrap_or(""),
        "max_context_length": req.max_context_tokens.max(512),
        "max_length": req.max_tokens,
        "temperature": req.temperature,
        "top_p": samp.top_p,
        "top_k": samp.top_k,
        "min_p": samp.min_p,
        "typical": samp.typical_p,
        "rep_pen": samp.rep_pen,
        "rep_pen_range": samp.rep_pen_range,
        "ban_eos_token": samp.ban_eos_token,
        "stop_sequence": req.stop_strings,
    });
    if samp.mirostat_mode > 0 {
        body["mirostat"] = json!(samp.mirostat_mode);
        body["mirostat_tau"] = json!(samp.mirostat_tau);
        body["mirostat_eta"] = json!(samp.mirostat_eta);
    }
    eprintln!(
        "[LLM HTTP KoboldCpp] POST {} max_len={}",
        url, req.max_tokens
    );
    Ok(client.post(url).json(&body).send().await?)
}

async fn send_llamacpp_request(
    client: &Client,
    req: &GenerationRequest,
) -> Result<reqwest::Response, LlmError> {
    let base = req.endpoint.trim().trim_end_matches('/');
    let url = if base.ends_with("/completion") {
        base.to_string()
    } else {
        format!("{base}/completion")
    };
    let samp = req.sampler.clone().unwrap_or_default();
    let mut body = json!({
        "prompt": req.raw_prompt.as_deref().unwrap_or(""),
        "n_predict": req.max_tokens,
        "temperature": req.temperature,
        "top_p": samp.top_p,
        "top_k": samp.top_k,
        "min_p": samp.min_p,
        "typical_p": samp.typical_p,
        "repeat_penalty": samp.rep_pen,
        "frequency_penalty": samp.freq_pen,
        "presence_penalty": samp.presence_pen,
        "repeat_last_n": samp.rep_pen_range,
        "stop": req.stop_strings,
        "stream": true,
    });
    if samp.mirostat_mode > 0 {
        body["mirostat"] = json!(samp.mirostat_mode);
        body["mirostat_tau"] = json!(samp.mirostat_tau);
        body["mirostat_eta"] = json!(samp.mirostat_eta);
    }
    eprintln!(
        "[LLM HTTP llama.cpp] POST {} n_predict={}",
        url, req.max_tokens
    );
    Ok(client.post(url).json(&body).send().await?)
}

async fn send_cohere_request(
    client: &Client,
    req: &GenerationRequest,
) -> Result<reqwest::Response, LlmError> {
    let base = req.endpoint.trim().trim_end_matches('/');
    let url = if base.ends_with("/chat") {
        base.to_string()
    } else if base.ends_with("/v1") {
        format!("{}/v2/chat", base.trim_end_matches("/v1"))
    } else {
        format!("{base}/chat")
    };

    let messages: Vec<Value> = req
        .messages
        .iter()
        .map(|m| {
            json!({
                "role": match m.role {
                    MessageRole::System => "system",
                    MessageRole::User => "user",
                    MessageRole::Assistant => "assistant",
                },
                "content": m.content,
            })
        })
        .collect();

    let mut body = Map::new();
    body.insert("model".to_string(), json!(req.model.trim()));
    body.insert("messages".to_string(), Value::Array(messages));
    body.insert("temperature".to_string(), json!(req.temperature));
    body.insert("max_tokens".to_string(), json!(req.max_tokens));
    body.insert("stream".to_string(), json!(true));
    if let Some(sampler) = &req.sampler {
        body.insert("p".to_string(), json!(sampler.top_p.clamp(0.01, 0.99)));
        if sampler.top_k > 0 {
            body.insert("k".to_string(), json!(sampler.top_k));
        }
        body.insert(
            "frequency_penalty".to_string(),
            json!(sampler.freq_pen.clamp(0.0, 1.0)),
        );
        body.insert(
            "presence_penalty".to_string(),
            json!(sampler.presence_pen.clamp(0.0, 1.0)),
        );
    }
    let stops: Vec<&str> = req
        .stop_strings
        .iter()
        .map(|s| s.as_str())
        .filter(|s| !s.is_empty())
        .collect();
    if !stops.is_empty() {
        body.insert("stop_sequences".to_string(), json!(stops));
    }

    let clean_key = clean_api_key(&req.api_key);
    Ok(client
        .post(url)
        .bearer_auth(clean_key)
        .json(&Value::Object(body))
        .send()
        .await?)
}

async fn send_anthropic_request(
    client: &Client,
    req: &GenerationRequest,
) -> Result<reqwest::Response, LlmError> {
    let base = req.endpoint.trim_end_matches('/');
    let url = if base.ends_with("/messages") {
        base.to_string()
    } else {
        format!("{base}/messages")
    };

    let mut system_parts = Vec::new();
    let mut messages = Vec::new();
    for m in &req.messages {
        match m.role {
            MessageRole::System => system_parts.push(m.content.clone()),
            MessageRole::User => {
                if m.images.is_empty() {
                    messages.push(json!({ "role": "user", "content": m.content }));
                } else {
                    let mut parts: Vec<Value> = m
                        .images
                        .iter()
                        .map(|img| {
                            json!({
                                "type": "image",
                                "source": {
                                    "type": "base64",
                                    "media_type": img.mime_type,
                                    "data": img.base64_data,
                                }
                            })
                        })
                        .collect();
                    parts.push(json!({ "type": "text", "text": m.content }));
                    messages.push(json!({ "role": "user", "content": parts }));
                }
            }
            MessageRole::Assistant => {
                messages.push(json!({ "role": "assistant", "content": m.content }))
            }
        }
    }

    let mut payload = json!({
        "model": req.model,
        "system": system_parts.join("\n\n"),
        "messages": messages,
        "temperature": req.temperature,
        "max_tokens": req.max_tokens,
        "stream": true,
    });
    if req.request_reasoning {
        let budget = match req.reasoning_effort.trim().to_ascii_lowercase().as_str() {
            "low" => 2048,
            "medium" => 6000,
            "high" => 12000,
            "xhigh" => 24000,
            _ => 8192,
        };
        let capped = budget.min(req.max_tokens.saturating_sub(256).max(1024));
        payload["temperature"] = json!(1.0);
        payload["thinking"] = json!({ "type": "enabled", "budget_tokens": capped });
    }
    if !req.stop_strings.is_empty() {
        payload["stop_sequences"] = json!(req.stop_strings);
    }

    let clean_key = clean_api_key(&req.api_key);
    Ok(client
        .post(url)
        .header("x-api-key", clean_key)
        .header("anthropic-version", "2023-06-01")
        .json(&payload)
        .send()
        .await?)
}

async fn send_gemini_request(
    client: &Client,
    req: &GenerationRequest,
) -> Result<reqwest::Response, LlmError> {
    let base = req.endpoint.trim().trim_end_matches('/');
    let clean_key = clean_api_key(&req.api_key);
    let url = if clean_key.starts_with("ya29.") || clean_key.is_empty() {
        format!(
            "{base}/models/{}:streamGenerateContent?alt=sse",
            req.model.trim()
        )
    } else {
        format!(
            "{base}/models/{}:streamGenerateContent?alt=sse&key={clean_key}",
            req.model.trim()
        )
    };

    let mut system_parts = Vec::new();
    let mut contents = Vec::new();
    for m in &req.messages {
        match m.role {
            MessageRole::System => system_parts.push(m.content.clone()),
            MessageRole::User => {
                let mut parts = vec![json!({ "text": m.content })];
                for img in &m.images {
                    parts.push(json!({
                        "inlineData": {
                            "mimeType": img.mime_type,
                            "data": img.base64_data,
                        }
                    }));
                }
                contents.push(json!({
                    "role": "user",
                    "parts": parts,
                }));
            }
            MessageRole::Assistant => contents.push(json!({
                "role": "model",
                "parts": [{ "text": m.content }]
            })),
        }
    }

    let mut gen_cfg = json!({
        "temperature": req.temperature,
        "maxOutputTokens": req.max_tokens,
    });
    if let Some(sampler) = &req.sampler {
        gen_cfg["topP"] = json!(sampler.top_p);
        if sampler.top_k > 0 {
            gen_cfg["topK"] = json!(sampler.top_k);
        }
    }
    if !req.stop_strings.is_empty() {
        gen_cfg["stopSequences"] = json!(req.stop_strings);
    }
    if req.request_reasoning {
        let budget = match req.reasoning_effort.trim().to_ascii_lowercase().as_str() {
            "low" => 2048,
            "medium" => 8192,
            "high" => 16384,
            "xhigh" => 24576,
            _ => 8192,
        };
        if req.reasoning_effort.trim() != "auto" {
            gen_cfg["thinkingConfig"] = json!({ "thinkingBudget": budget });
        }
    }

    let mut payload = json!({
        "contents": contents,
        "generationConfig": gen_cfg,
    });

    if !system_parts.is_empty() {
        payload["systemInstruction"] = json!({
            "parts": [{ "text": system_parts.join("\n\n") }]
        });
    }

    let builder = apply_provider_auth_headers(
        client.post(url).json(&payload),
        req.provider,
        base,
        &clean_key,
    );
    Ok(builder.send().await?)
}

#[derive(Debug, Default)]
struct SseDelta {
    reasoning: Option<String>,
    content: Option<String>,
    usage: TokenUsage,
}

fn extract_sse_usage(provider: ProviderKind, json: &Value) -> TokenUsage {
    match provider {
        ProviderKind::Anthropic => {
            let u = json
                .get("usage")
                .or_else(|| json.get("message").and_then(|m| m.get("usage")));
            TokenUsage {
                reasoning_tokens: None,
                prompt_tokens: u
                    .and_then(|x| x.get("input_tokens"))
                    .and_then(|n| n.as_u64())
                    .map(|n| n as u32),
                completion_tokens: u
                    .and_then(|x| x.get("output_tokens"))
                    .and_then(|n| n.as_u64())
                    .map(|n| n as u32),
                total_tokens: None,
            }
        }
        ProviderKind::Gemini => {
            let u = json.get("usageMetadata");
            let thoughts = json
                .pointer("/usageMetadata/thoughtsTokenCount")
                .and_then(Value::as_u64)
                .map(|n| n as u32);
            TokenUsage {
                reasoning_tokens: thoughts,
                prompt_tokens: u
                    .and_then(|x| x.get("promptTokenCount"))
                    .and_then(|n| n.as_u64())
                    .map(|n| n as u32),
                completion_tokens: u
                    .and_then(|x| x.get("candidatesTokenCount"))
                    .and_then(|n| n.as_u64())
                    .map(|n| (n as u32).saturating_add(thoughts.unwrap_or_default())),
                total_tokens: u
                    .and_then(|x| x.get("totalTokenCount"))
                    .and_then(|n| n.as_u64())
                    .map(|n| n as u32),
            }
        }
        ProviderKind::Cohere => {
            let u = json
                .get("delta")
                .and_then(|d| d.get("usage"))
                .and_then(|u| u.get("tokens").or_else(|| u.get("billed_units")));
            TokenUsage {
                reasoning_tokens: None,
                prompt_tokens: u
                    .and_then(|x| x.get("input_tokens"))
                    .and_then(|n| n.as_u64())
                    .map(|n| n as u32),
                completion_tokens: u
                    .and_then(|x| x.get("output_tokens"))
                    .and_then(|n| n.as_u64())
                    .map(|n| n as u32),
                total_tokens: None,
            }
        }
        _ => {
            let u = json.get("usage");
            TokenUsage {
                reasoning_tokens: json
                    .pointer("/usage/completion_tokens_details/reasoning_tokens")
                    .or_else(|| json.pointer("/usage/reasoning_tokens"))
                    .and_then(Value::as_u64)
                    .map(|n| n as u32),
                prompt_tokens: u
                    .and_then(|x| x.get("prompt_tokens"))
                    .and_then(|n| n.as_u64())
                    .map(|n| n as u32),
                completion_tokens: u
                    .and_then(|x| x.get("completion_tokens"))
                    .and_then(|n| n.as_u64())
                    .map(|n| n as u32),
                total_tokens: u
                    .and_then(|x| x.get("total_tokens"))
                    .and_then(|n| n.as_u64())
                    .map(|n| n as u32),
            }
        }
    }
}

/// True for the terminal SSE frame of a provider stream: OpenAI's `data: [DONE]` or the
/// Anthropic/Cohere stop event. The connection may stay open (HTTP/2 or keep-alive); the stream is
/// finished as soon as this frame arrives, not when the socket closes.
fn is_stream_end_line(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed == "event: message_stop" || trimmed == "event: message-end" {
        return true;
    }
    let Some(data) = trimmed.strip_prefix("data:").map(str::trim) else {
        return false;
    };
    if data == "[DONE]" {
        return true;
    }
    if !(data.contains("message_stop") || data.contains("message-end")) {
        return false;
    }
    serde_json::from_str::<Value>(data)
        .ok()
        .and_then(|json| {
            json.get("type")
                .and_then(|kind| kind.as_str())
                .map(|kind| matches!(kind, "message_stop" | "message-end"))
        })
        .unwrap_or(false)
}

fn parse_sse_delta(provider: ProviderKind, line: &str) -> SseDelta {
    let Some(data) = line.strip_prefix("data:").map(str::trim) else {
        return SseDelta::default();
    };
    if data.is_empty() || data == "[DONE]" {
        return SseDelta::default();
    }

    let Ok(json) = serde_json::from_str::<Value>(data) else {
        return SseDelta::default();
    };

    parse_delta_json(provider, &json)
}

fn parse_delta_json(provider: ProviderKind, json: &Value) -> SseDelta {
    let usage = extract_sse_usage(provider, json);

    match provider {
        ProviderKind::Anthropic => {
            if json.get("type").and_then(|t| t.as_str()) != Some("content_block_delta") {
                return SseDelta {
                    usage,
                    ..Default::default()
                };
            }
            let delta = json.get("delta");
            let reasoning = delta
                .and_then(|d| d.get("thinking"))
                .and_then(|t| t.as_str())
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            let content = delta
                .and_then(|d| d.get("text"))
                .and_then(|t| t.as_str())
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            SseDelta {
                reasoning,
                content,
                usage,
            }
        }
        ProviderKind::Gemini => {
            let Some(parts) = json
                .get("candidates")
                .and_then(|c| c.get(0))
                .and_then(|c| c.get("content"))
                .and_then(|c| c.get("parts"))
                .and_then(|p| p.as_array())
            else {
                return SseDelta {
                    usage,
                    ..Default::default()
                };
            };
            let mut reasoning = String::new();
            let mut content = String::new();
            for part in parts {
                let Some(text) = part.get("text").and_then(|t| t.as_str()) else {
                    continue;
                };
                if text.is_empty() {
                    continue;
                }
                if part.get("thought").and_then(|t| t.as_bool()) == Some(true) {
                    reasoning.push_str(text);
                } else {
                    content.push_str(text);
                }
            }
            SseDelta {
                reasoning: (!reasoning.is_empty()).then_some(reasoning),
                content: (!content.is_empty()).then_some(content),
                usage,
            }
        }
        ProviderKind::Cohere => {
            let msg = json.get("delta").and_then(|d| d.get("message"));
            let content = msg
                .and_then(|m| m.get("content").and_then(|c| c.get("text")))
                .and_then(|t| t.as_str())
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            let reasoning = msg
                .and_then(|m| m.get("tool_plan"))
                .and_then(|t| t.as_str())
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            SseDelta {
                reasoning,
                content,
                usage,
            }
        }
        _ => {
            // Handle native KoboldCpp (`{"token": "..."}`) and native llama.cpp (`{"content": "..."}`) SSE frames
            if json.get("choices").is_none() {
                let native_txt = json
                    .get("token")
                    .or_else(|| json.get("content"))
                    .and_then(|t| t.as_str())
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned);
                return SseDelta {
                    content: native_txt,
                    usage,
                    ..Default::default()
                };
            }
            let Some(choice) = json.get("choices").and_then(|c| c.get(0)) else {
                return SseDelta {
                    usage,
                    ..Default::default()
                };
            };
            let delta = choice.get("delta").or_else(|| choice.get("message"));
            let mut reasoning = delta
                .and_then(|d| d.get("reasoning_content").or_else(|| d.get("reasoning")))
                .and_then(|r| r.as_str())
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            let mut content = delta
                .and_then(|d| d.get("content"))
                .and_then(|c| c.as_str())
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .or_else(|| {
                    choice
                        .get("text")
                        .and_then(|t| t.as_str())
                        .filter(|s| !s.is_empty())
                        .map(ToOwned::to_owned)
                });
            // Mistral interleaved content/thinking array support
            if content.is_none()
                && let Some(arr) = delta
                    .and_then(|d| d.get("content"))
                    .and_then(|c| c.as_array())
            {
                let mut txt = String::new();
                let mut rsn = String::new();
                for block in arr {
                    if let Some(t) = block.get("text").and_then(|x| x.as_str()) {
                        txt.push_str(t);
                    }
                    if let Some(th) = block.get("thinking").and_then(|x| x.as_array()) {
                        for item in th {
                            if let Some(t) = item.get("text").and_then(|x| x.as_str()) {
                                rsn.push_str(t);
                            }
                        }
                    }
                }
                if !txt.is_empty() {
                    content = Some(txt);
                }
                if reasoning.is_none() && !rsn.is_empty() {
                    reasoning = Some(rsn);
                }
            }
            SseDelta {
                reasoning,
                content,
                usage,
            }
        }
    }
}

/// Generates an image via OpenAI `/v1/images/generations`, Automatic1111/Forge `/sdapi/v1/txt2img`,
/// or Pollinations fallback, returning raw PNG/JPEG bytes and extension.
pub async fn generate_image(
    client: &Client,
    endpoint: &str,
    api_key: &str,
    model: &str,
    prompt: &str,
) -> Result<(Vec<u8>, String), String> {
    let base = endpoint.trim().trim_end_matches('/');
    let lower = base.to_ascii_lowercase();
    let clean_key = clean_api_key(api_key);

    if lower.contains("7860") || lower.contains("/sdapi/") {
        let url = if lower.ends_with("/txt2img") {
            base.to_string()
        } else {
            format!("{base}/sdapi/v1/txt2img")
        };
        let resp = client
            .post(&url)
            .json(&json!({ "prompt": prompt, "steps": 24, "width": 768, "height": 768 }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let val: Value = resp.json().await.map_err(|e| e.to_string())?;
        let b64 = val
            .get("images")
            .and_then(|a| a.get(0))
            .and_then(|s| s.as_str())
            .ok_or_else(|| "No image returned from SD WebUI".to_string())?;
        let bytes = BASE64.decode(b64).map_err(|e| e.to_string())?;
        return Ok((bytes, "png".to_string()));
    }

    if base.is_empty() || lower.contains("pollinations") {
        let encoded: String = prompt
            .bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => {
                    (b as char).to_string()
                }
                b' ' => "%20".to_string(),
                _ => format!("%{b:02X}"),
            })
            .collect();
        let url = format!(
            "https://image.pollinations.ai/prompt/{encoded}?width=768&height=768&nologo=true"
        );
        let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Image HTTP {}", resp.status()));
        }
        let bytes = resp.bytes().await.map_err(|e| e.to_string())?.to_vec();
        return Ok((bytes, "jpg".to_string()));
    }

    let url = if lower.ends_with("/images/generations") {
        base.to_string()
    } else {
        format!("{base}/images/generations")
    };
    let mut builder = client.post(&url).json(&json!({
        "model": if model.trim().is_empty() { "dall-e-3" } else { model.trim() },
        "prompt": prompt,
        "n": 1,
        "size": "1024x1024",
        "response_format": "b64_json",
    }));
    if !clean_key.is_empty() {
        builder = builder.bearer_auth(&clean_key);
    }
    let resp = builder.send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    let val: Value = resp.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!(
            "Image API {}: {}",
            status.as_u16(),
            extract_api_error(&val.to_string())
        ));
    }
    let item = val
        .get("data")
        .and_then(|d| d.get(0))
        .ok_or_else(|| "Image API returned empty data".to_string())?;
    if let Some(b64) = item.get("b64_json").and_then(|v| v.as_str()) {
        let bytes = BASE64.decode(b64).map_err(|e| e.to_string())?;
        return Ok((bytes, "png".to_string()));
    }
    if let Some(img_url) = item.get("url").and_then(|v| v.as_str()) {
        let bytes = client
            .get(img_url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .bytes()
            .await
            .map_err(|e| e.to_string())?
            .to_vec();
        return Ok((bytes, "png".to_string()));
    }
    Err("Image response contained neither b64_json nor url".to_string())
}

/// Synthesizes speech via an OpenAI-compatible `/v1/audio/speech` endpoint.
pub async fn synthesize_speech(
    client: &Client,
    endpoint: &str,
    api_key: &str,
    voice: &str,
    text: &str,
) -> Result<Vec<u8>, String> {
    let base = endpoint.trim().trim_end_matches('/');
    let url = if base.ends_with("/audio/speech") {
        base.to_string()
    } else {
        format!("{base}/audio/speech")
    };
    let clean_key = clean_api_key(api_key);
    let mut builder = client.post(&url).json(&json!({
        "model": "tts-1",
        "voice": if voice.trim().is_empty() { "alloy" } else { voice.trim() },
        "input": text,
        "response_format": "mp3",
    }));
    if !clean_key.is_empty() {
        builder = builder.bearer_auth(&clean_key);
    }
    let resp = builder.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("TTS HTTP {}", resp.status()));
    }
    Ok(resp.bytes().await.map_err(|e| e.to_string())?.to_vec())
}

/// Parses a single `data: ...` SSE line into an incremental text delta.
pub fn parse_sse_line(provider: ProviderKind, line: &str) -> Option<String> {
    let delta = parse_sse_delta(provider, line);
    delta.content.or(delta.reasoning)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn featherless_sampler_preserves_zero_in_both_modes() {
        let req = GenerationRequest {
            provider: ProviderKind::CloudOpenAi,
            raw_provider_id: "featherless".into(),
            endpoint: String::new(),
            api_key: String::new(),
            model: "test".into(),
            temperature: 0.0,
            max_tokens: 256,
            max_context_tokens: 4096,
            messages: vec![],
            raw_prompt: None,
            stop_strings: vec![],
            request_reasoning: false,
            reasoning_effort: String::new(),
            sampler: Some(SamplerProfile {
                top_p: 0.95,
                top_k: 63,
                min_p: 0.0,
                rep_pen: 0.99,
                freq_pen: 0.0,
                presence_pen: 0.0,
                ..Default::default()
            }),
        };
        for text in [true, false] {
            let mut body = Map::new();
            apply_sampling(&mut body, &req, text, false);
            assert_eq!(body["temperature"], 0.0);
            assert_eq!(body["top_k"], 63);
            assert_eq!(body["min_p"], 0.0);
            assert_eq!(body["presence_penalty"], 0.0);
            assert_eq!(body["frequency_penalty"], 0.0);
            assert!((body["top_p"].as_f64().unwrap() - 0.95).abs() < 1e-6);
            assert!((body["repetition_penalty"].as_f64().unwrap() - 0.99).abs() < 1e-6);
        }
    }

    #[test]
    fn reasoning_usage_is_not_double_counted() {
        let usage = extract_sse_usage(
            ProviderKind::OpenaiCompatible,
            &json!({"usage":{"completion_tokens":50,"completion_tokens_details":{"reasoning_tokens":23}}}),
        );
        assert_eq!(
            (usage.completion_tokens, usage.reasoning_tokens),
            (Some(50), Some(23))
        );
        let gemini = extract_sse_usage(
            ProviderKind::Gemini,
            &json!({"usageMetadata":{"candidatesTokenCount":27,"thoughtsTokenCount":23}}),
        );
        assert_eq!(
            (gemini.completion_tokens, gemini.reasoning_tokens),
            (Some(50), Some(23))
        );
    }
    #[test]
    fn parses_openai_deepseek_cohere_anthropic_and_gemini_sse_deltas() {
        let openai_line = r#"data: {"choices":[{"delta":{"content":"Hello"}}]}"#;
        assert_eq!(
            parse_sse_line(ProviderKind::OpenaiCompatible, openai_line).as_deref(),
            Some("Hello")
        );
        let openrouter_reason = r#"data: {"choices":[{"delta":{"reasoning":"Step 1"}}]}"#;
        assert_eq!(
            parse_sse_delta(ProviderKind::OpenRouter, openrouter_reason)
                .reasoning
                .as_deref(),
            Some("Step 1")
        );
        let cohere_line =
            r#"data: {"type":"content-delta","delta":{"message":{"content":{"text":"Cohere!"}}}}"#;
        assert_eq!(
            parse_sse_line(ProviderKind::Cohere, cohere_line).as_deref(),
            Some("Cohere!")
        );
        let text_comp_line = r#"data: {"choices":[{"text":" raw"}]}"#;
        assert_eq!(
            parse_sse_line(ProviderKind::OpenaiCompatible, text_comp_line).as_deref(),
            Some(" raw")
        );
        assert_eq!(
            parse_sse_line(
                ProviderKind::OpenaiCompatible,
                r#"data: {"token":" kobold"}"#
            )
            .as_deref(),
            Some(" kobold")
        );
        assert_eq!(
            parse_sse_line(
                ProviderKind::OpenaiCompatible,
                r#"data: {"content":" llamacpp"}"#
            )
            .as_deref(),
            Some(" llamacpp")
        );
        assert_eq!(
            detect_text_dialect("koboldcpp", "http://127.0.0.1:5001"),
            TextDialect::KoboldNative
        );
        assert_eq!(
            detect_text_dialect("llamacpp", "http://127.0.0.1:8080"),
            TextDialect::LlamaCppNative
        );
        assert_eq!(
            detect_text_dialect("koboldcpp", "http://127.0.0.1:5001/v1"),
            TextDialect::OpenAiCompletions
        );
        assert_eq!(parse_sse_line(ProviderKind::Openai, "data: [DONE]"), None);

        let ds_reason_line =
            r#"data: {"choices":[{"delta":{"reasoning_content":"Let me think"}}]}"#;
        let ds_delta = parse_sse_delta(ProviderKind::DeepSeek, ds_reason_line);
        assert_eq!(ds_delta.reasoning.as_deref(), Some("Let me think"));
        assert_eq!(ds_delta.content, None);

        let ds_content_line = r#"data: {"choices":[{"delta":{"content":"Final answer"}}]}"#;
        let ds_c_delta = parse_sse_delta(ProviderKind::DeepSeek, ds_content_line);
        assert_eq!(ds_c_delta.content.as_deref(), Some("Final answer"));

        let claude_line =
            r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":" world"}}"#;
        assert_eq!(
            parse_sse_line(ProviderKind::Anthropic, claude_line).as_deref(),
            Some(" world")
        );

        let gemini_line = r#"data: {"candidates":[{"content":{"parts":[{"text":"!"}]}}]}"#;
        assert_eq!(
            parse_sse_line(ProviderKind::Gemini, gemini_line).as_deref(),
            Some("!")
        );
    }

    #[test]

    fn unicode_survives_every_split() {
        let raw = "data: {\"choices\":[{\"delta\":{\"content\":\"Moonlight — 🌙\"}}]}\r\n\r\n";
        for n in 1..=raw.len() {
            let mut agg = StreamAggregator::default();
            let mut observed = String::new();
            for chunk in raw.as_bytes().chunks(n) {
                agg.push_bytes(chunk, ProviderKind::OpenaiCompatible, &mut |s| {
                    observed.push_str(s)
                });
            }
            assert_eq!(observed, "Moonlight — 🌙");
            assert_eq!(agg.finish().text, observed);
        }
    }

    #[test]
    fn done_marker_finishes_the_aggregator_and_ignores_trailing_frames() {
        let mut aggregator = StreamAggregator::default();
        let mut observed = String::new();
        let mut on_delta = |chunk: &str| observed.push_str(chunk);
        aggregator.push_bytes(
            b"data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\n\ndata: [DONE]\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"late\"}}]}\n\n",
            ProviderKind::OpenaiCompatible,
            &mut on_delta,
        );
        assert!(aggregator.done);
        assert_eq!(observed, "Hi");
        assert_eq!(aggregator.finish().text, "Hi");
    }

    // The same read loop as the HTTP adapter, without sockets or an API key.
    async fn stalled(frames: &'static str) -> Result<CompletionOutput, LlmError> {
        let (_tx, rx) = watch::channel(false);
        let stream = futures_util::stream::iter([Ok(frames.as_bytes())])
            .chain(futures_util::stream::pending());
        drive_completion(
            async { Ok((stream, false)) },
            ProviderKind::OpenaiCompatible,
            rx,
            |_| {},
            Duration::from_secs(2),
            Duration::from_millis(30),
        )
        .await
    }

    #[tokio::test]
    async fn terminal_frame_finishes_a_never_ending_body() {
        let out =
            stalled("data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\n\ndata: [DONE]\n\n")
                .await
                .unwrap();
        assert_eq!(out.text, "Hi");
        assert!(!out.aborted);
    }

    #[tokio::test]
    async fn finish_reason_keeps_trailing_usage_without_done() {
        let out = stalled("data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"},\"finish_reason\":\"stop\"}]}\n\ndata: {\"choices\":[],\"usage\":{\"total_tokens\":9}}\n\n").await.unwrap();
        assert_eq!(out.usage.total_tokens, Some(9));
        assert!(!out.aborted);
    }

    #[tokio::test]
    async fn idle_timeout_preserves_visible_text_and_marks_partial() {
        let out = stalled(
            "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n: heartbeat\n\n",
        )
        .await
        .unwrap();
        assert_eq!(out.text, "partial");
        assert!(out.aborted && out.interrupted.is_some());
    }

    #[tokio::test]
    async fn abort_works_before_headers() {
        let (tx, rx) = watch::channel(false);
        let open = std::future::pending::<
            Result<
                (
                    futures_util::stream::Pending<Result<Vec<u8>, reqwest::Error>>,
                    bool,
                ),
                LlmError,
            >,
        >();
        let cancel = async {
            tokio::task::yield_now().await;
            tx.send(true).unwrap();
        };
        let (result, ()) = tokio::join!(
            drive_completion(
                open,
                ProviderKind::Openai,
                rx,
                |_| {},
                Duration::from_secs(2),
                Duration::from_secs(2)
            ),
            cancel
        );
        assert!(matches!(result, Err(LlmError::Aborted)));
    }

    #[tokio::test]
    async fn heartbeat_does_not_reset_first_token_timer() {
        let (_tx, rx) = watch::channel(false);
        let stream = futures_util::stream::iter([Ok(
            b": heartbeat\n\ndata: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\n",
        )])
        .chain(futures_util::stream::pending());
        let result = drive_completion(
            async { Ok((stream, false)) },
            ProviderKind::Openai,
            rx,
            |_| {},
            Duration::from_millis(25),
            Duration::from_secs(1),
        )
        .await;
        assert!(matches!(result, Err(LlmError::Stream(msg)) if msg.contains("first token")));
    }

    #[tokio::test]
    async fn json_completion_handles_pretty_printed_fragmented_data() {
        let (_tx, rx) = watch::channel(false);
        let stream = futures_util::stream::iter([
            Ok("{\n \"choices\": [".as_bytes()),
            Ok("{\"message\":{\"content\":\"Hello\"}}]\n}".as_bytes()),
        ]);
        let out = drive_completion(
            async { Ok((stream, true)) },
            ProviderKind::Openai,
            rx,
            |_| {},
            Duration::from_secs(1),
            Duration::from_secs(1),
        )
        .await
        .unwrap();
        assert_eq!(out.text, "Hello");
        assert!(!out.aborted);
    }

    #[tokio::test]
    async fn eof_after_unfinished_delta_is_partial() {
        let (_tx, rx) = watch::channel(false);
        let stream = futures_util::stream::iter([Ok(
            b"data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}",
        )]);
        let out = drive_completion(
            async { Ok((stream, false)) },
            ProviderKind::Openai,
            rx,
            |_| {},
            Duration::from_secs(1),
            Duration::from_secs(1),
        )
        .await
        .unwrap();
        assert_eq!(out.text, "hi");
        assert!(out.aborted && out.interrupted.is_some());
    }

    #[tokio::test]
    async fn stream_error_is_not_a_completed_summary() {
        let out = stalled("data: {\"choices\":[{\"delta\":{\"content\":\"unfinished\"}}]}\n\ndata: {\"error\":{\"message\":\"broken\"}}\n\n").await.unwrap();
        assert!(out.aborted && out.interrupted.is_some());
    }

    #[tokio::test]
    async fn done_marker_ends_the_stream_even_when_the_connection_stays_open() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::sync::mpsc;
        use std::thread;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0u8; 4096];
            let _ = socket.read(&mut request);
            let body =
                "data: {\"choices\":[{\"delta\":{\"content\":\"Hello\"}}]}\n\ndata: [DONE]\n\n";
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n",
                body.len()
            );
            socket.write_all(head.as_bytes()).unwrap();
            socket.write_all(body.as_bytes()).unwrap();
            socket.write_all(b"\r\n").unwrap();
            socket.flush().unwrap();
            // No terminating zero-length chunk: the connection stays open past [DONE].
            let _ = release_rx.recv_timeout(Duration::from_secs(5));
        });

        let req = GenerationRequest {
            provider: ProviderKind::OpenaiCompatible,
            raw_provider_id: "openai-compatible".to_string(),
            endpoint: format!("http://{addr}/v1"),
            api_key: String::new(),
            model: "test".to_string(),
            temperature: 0.7,
            max_tokens: 32,
            max_context_tokens: 1024,
            messages: vec![PromptMessage {
                role: MessageRole::User,
                content: "hi".to_string(),
                images: Vec::new(),
            }],
            raw_prompt: None,
            sampler: None,
            stop_strings: Vec::new(),
            request_reasoning: false,
            reasoning_effort: String::new(),
        };

        let (_tx, rx) = watch::channel(false);
        let started = Instant::now();
        let mut streamed = String::new();
        let out = stream_completion(&Client::new(), &req, rx, |delta| streamed.push_str(delta))
            .await
            .expect("a [DONE] stream completes");
        assert_eq!(out.text, "Hello");
        assert_eq!(streamed, "Hello");
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "must stop at [DONE] without waiting for the socket to close (took {:?})",
            started.elapsed()
        );
        let _ = release_tx.send(());
        let _ = server.join();
    }

    #[test]
    fn keeps_partial_text_when_the_stream_dies() {
        let mut aggregator = StreamAggregator::default();
        let mut streamed = String::new();
        let mut on_delta = |chunk: &str| streamed.push_str(chunk);

        // A delta split across two TCP reads must not lose the line.
        aggregator.push_bytes(
            b"data: {\"choices\":[{\"delta\":{\"content\":\"Once upon\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"conten",
            ProviderKind::OpenaiCompatible,
            &mut on_delta,
        );
        aggregator.push_bytes(
            b"t\":\" a time\"}}]}\n\n",
            ProviderKind::OpenaiCompatible,
            &mut on_delta,
        );
        assert_eq!(streamed, "Once upon a time");

        let out = finish_on_stream_error(
            aggregator,
            LlmError::ApiStatus {
                status: 0,
                body: "connection reset by peer".to_string(),
            },
        )
        .expect("a stream that already produced text must not fail");

        assert_eq!(out.text, "Once upon a time");
        assert!(
            out.aborted,
            "salvaged replies keep the stopped marker so the UI keeps the partial and warns the user"
        );
        assert_eq!(
            out.interrupted.as_deref(),
            Some("API returned status 0: connection reset by peer")
        );
    }

    #[test]
    fn interrupted_stream_closes_an_open_reasoning_block() {
        let mut aggregator = StreamAggregator::default();
        let mut on_delta = |_chunk: &str| {};
        aggregator.push_bytes(
            b"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"Thinking\"}}]}\n",
            ProviderKind::DeepSeek,
            &mut on_delta,
        );
        let out = finish_on_stream_error(
            aggregator,
            LlmError::ApiStatus {
                status: 0,
                body: "unexpected EOF".to_string(),
            },
        )
        .expect("partial reasoning is still partial text");
        assert_eq!(out.text, "<\u{200b}think>\nThinking\n<\u{200b}/think>\n");
        assert!(out.interrupted.is_some());
    }

    #[test]
    fn stream_error_before_any_text_stays_an_error() {
        let res = finish_on_stream_error(
            StreamAggregator::default(),
            LlmError::ApiStatus {
                status: 0,
                body: "connection reset by peer".to_string(),
            },
        );
        assert!(matches!(res, Err(LlmError::ApiStatus { status: 0, .. })));
    }

    #[test]
    fn cleans_keys_masks_hints_and_builds_models_urls() {
        assert_eq!(clean_api_key("  Bearer \"sk-ds-123456\"\n"), "sk-ds-123456");
        assert_eq!(mask_key_hint("sk-ds-abcd"), "****abcd (len 10)");
        assert_eq!(mask_key_hint(""), "none");
        assert_eq!(
            build_models_url(
                ProviderKind::DeepSeek,
                "https://api.deepseek.com/v1/",
                "sk-1"
            ),
            "https://api.deepseek.com/v1/models"
        );
        assert_eq!(
            build_models_url(ProviderKind::Cohere, "https://api.cohere.ai/v2", "ck-1"),
            "https://api.cohere.ai/v1/models"
        );
        assert_eq!(
            build_models_url(
                ProviderKind::OpenaiCompatible,
                "http://127.0.0.1:11434/v1/chat/completions",
                ""
            ),
            "http://127.0.0.1:11434/v1/models"
        );
    }
}
