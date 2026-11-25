//! Streaming LLM API connectors for RustyTavern.
//!
//! Supports OpenAI-compatible (`/chat/completions`), Anthropic Claude (`/v1/messages`),
//! and Google Gemini (`streamGenerateContent?alt=sse`) via `reqwest` SSE streams.

use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use st_domain::{MessageRole, PromptMessage};
use thiserror::Error;
use tokio::sync::watch;

/// Supported LLM API dialects.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProviderKind {
    OpenaiCompatible,
    Openai,
    Anthropic,
    Gemini,
}

impl ProviderKind {
    pub fn from_setting(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "openai" => Self::Openai,
            "anthropic" | "claude" => Self::Anthropic,
            "gemini" | "google" => Self::Gemini,
            _ => Self::OpenaiCompatible,
        }
    }
}

/// Request configuration for generating an assistant completion.
#[derive(Debug, Clone)]
pub struct GenerationRequest {
    pub provider: ProviderKind,
    pub endpoint: String,
    pub api_key: String,
    pub model: String,
    pub temperature: f32,
    pub max_tokens: u32,
    pub messages: Vec<PromptMessage>,
}

/// Errors returned by LLM connectors.
#[derive(Debug, Error)]
pub enum LlmError {
    #[error("HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),

    #[error("API returned status {status}: {body}")]
    ApiStatus { status: u16, body: String },

    #[error("generation aborted by user")]
    Aborted,
}

/// Streams tokens for `req`, invoking `on_delta` for each incremental text chunk,
/// and returns the complete assembled assistant response.
pub async fn stream_completion<F>(
    client: &Client,
    req: &GenerationRequest,
    mut abort_rx: watch::Receiver<bool>,
    mut on_delta: F,
) -> Result<String, LlmError>
where
    F: FnMut(&str) + Send,
{
    let response = match req.provider {
        ProviderKind::OpenaiCompatible | ProviderKind::Openai => {
            send_openai_request(client, req).await?
        }
        ProviderKind::Anthropic => send_anthropic_request(client, req).await?,
        ProviderKind::Gemini => send_gemini_request(client, req).await?,
    };

    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(LlmError::ApiStatus {
            status: status.as_u16(),
            body,
        });
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    let mut full_text = String::new();

    loop {
        tokio::select! {
            changed = abort_rx.changed() => {
                if changed.is_ok() && *abort_rx.borrow() {
                    return Err(LlmError::Aborted);
                }
            }
            next_chunk = stream.next() => {
                let Some(chunk_res) = next_chunk else {
                    break;
                };
                let bytes = chunk_res?;
                buffer.push_str(&String::from_utf8_lossy(&bytes));

                while let Some(newline_pos) = buffer.find('\n') {
                    let line = buffer[..newline_pos].trim_end_matches('\r').to_string();
                    buffer.drain(..=newline_pos);

                    if let Some(delta) = parse_sse_line(req.provider, &line) {
                        if !delta.is_empty() {
                            full_text.push_str(&delta);
                            on_delta(&delta);
                        }
                    }
                }
            }
        }
    }

    Ok(full_text)
}

async fn send_openai_request(
    client: &Client,
    req: &GenerationRequest,
) -> Result<reqwest::Response, LlmError> {
    let base = req.endpoint.trim_end_matches('/');
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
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

    let payload = json!({
        "model": req.model,
        "messages": messages,
        "temperature": req.temperature,
        "max_tokens": req.max_tokens,
        "stream": true,
    });

    let mut builder = client.post(url).json(&payload);
    if !req.api_key.trim().is_empty() {
        builder = builder.bearer_auth(req.api_key.trim());
    }
    Ok(builder.send().await?)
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
            MessageRole::User => messages.push(json!({ "role": "user", "content": m.content })),
            MessageRole::Assistant => {
                messages.push(json!({ "role": "assistant", "content": m.content }))
            }
        }
    }

    let payload = json!({
        "model": req.model,
        "system": system_parts.join("\n\n"),
        "messages": messages,
        "temperature": req.temperature,
        "max_tokens": req.max_tokens,
        "stream": true,
    });

    Ok(client
        .post(url)
        .header("x-api-key", req.api_key.trim())
        .header("anthropic-version", "2023-06-01")
        .json(&payload)
        .send()
        .await?)
}

async fn send_gemini_request(
    client: &Client,
    req: &GenerationRequest,
) -> Result<reqwest::Response, LlmError> {
    let base = req.endpoint.trim_end_matches('/');
    let url = format!(
        "{base}/models/{}:streamGenerateContent?alt=sse&key={}",
        req.model,
        req.api_key.trim()
    );

    let mut system_parts = Vec::new();
    let mut contents = Vec::new();
    for m in &req.messages {
        match m.role {
            MessageRole::System => system_parts.push(m.content.clone()),
            MessageRole::User => contents.push(json!({
                "role": "user",
                "parts": [{ "text": m.content }]
            })),
            MessageRole::Assistant => contents.push(json!({
                "role": "model",
                "parts": [{ "text": m.content }]
            })),
        }
    }

    let mut payload = json!({
        "contents": contents,
        "generationConfig": {
            "temperature": req.temperature,
            "maxOutputTokens": req.max_tokens,
        }
    });

    if !system_parts.is_empty() {
        payload["systemInstruction"] = json!({
            "parts": [{ "text": system_parts.join("\n\n") }]
        });
    }

    Ok(client.post(url).json(&payload).send().await?)
}

/// Parses a single `data: ...` SSE line into an incremental text delta.
pub fn parse_sse_line(provider: ProviderKind, line: &str) -> Option<String> {
    let data = line.strip_prefix("data:")?.trim();
    if data.is_empty() || data == "[DONE]" {
        return None;
    }

    let json: Value = serde_json::from_str(data).ok()?;
    match provider {
        ProviderKind::OpenaiCompatible | ProviderKind::Openai => json
            .get("choices")?
            .get(0)?
            .get("delta")?
            .get("content")?
            .as_str()
            .map(ToOwned::to_owned),
        ProviderKind::Anthropic => {
            if json.get("type")?.as_str()? == "content_block_delta" {
                json.get("delta")?
                    .get("text")?
                    .as_str()
                    .map(ToOwned::to_owned)
            } else {
                None
            }
        }
        ProviderKind::Gemini => json
            .get("candidates")?
            .get(0)?
            .get("content")?
            .get("parts")?
            .get(0)?
            .get("text")?
            .as_str()
            .map(ToOwned::to_owned),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_openai_anthropic_and_gemini_sse_deltas() {
        let openai_line = r#"data: {"choices":[{"delta":{"content":"Hello"}}]}"#;
        assert_eq!(
            parse_sse_line(ProviderKind::OpenaiCompatible, openai_line).as_deref(),
            Some("Hello")
        );
        assert_eq!(
            parse_sse_line(ProviderKind::Openai, "data: [DONE]"),
            None
        );

        let claude_line = r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":" world"}}"#;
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
}
