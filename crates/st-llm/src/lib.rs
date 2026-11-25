//! Streaming LLM API connectors for RustyTavern.
//!
//! Supports OpenAI-compatible (`/chat/completions` & local `/completions`),
//! Anthropic Claude (`/v1/messages`), and Google Gemini (`streamGenerateContent?alt=sse`)
//! via `reqwest` SSE streams with local LLM sampler parameters and stop strings.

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
    OpenaiCompatible,
    Openai,
    #[serde(rename = "deepseek")]
    DeepSeek,
    Anthropic,
    Gemini,
}

impl ProviderKind {
    pub fn from_setting(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "openai" => Self::Openai,
            "deepseek" => Self::DeepSeek,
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
    pub raw_prompt: Option<String>,
    pub sampler: Option<SamplerProfile>,
    pub stop_strings: Vec<String>,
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
    let is_text_completion =
        req.provider == ProviderKind::OpenaiCompatible && req.raw_prompt.is_some();

    let response = match req.provider {
        ProviderKind::OpenaiCompatible | ProviderKind::Openai | ProviderKind::DeepSeek => {
            send_openai_request(client, req, is_text_completion).await?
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
    let mut in_thinking = false;

    let mut emit_chunk = |chunk: &str| {
        if !chunk.is_empty() {
            full_text.push_str(chunk);
            on_delta(chunk);
        }
    };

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

                    let delta = parse_sse_delta(req.provider, &line);
                    if let Some(reason) = delta.reasoning
                        && !reason.is_empty()
                    {
                        if !in_thinking {
                            in_thinking = true;
                            emit_chunk("<think>\n");
                        }
                        emit_chunk(&reason);
                    }
                    if let Some(content) = delta.content
                        && !content.is_empty()
                    {
                        if in_thinking {
                            in_thinking = false;
                            emit_chunk("\n</think>\n\n");
                        }
                        emit_chunk(&content);
                    }
                }
            }
        }
    }

    if in_thinking {
        emit_chunk("\n</think>\n");
    }

    Ok(full_text)
}

async fn send_openai_request(
    client: &Client,
    req: &GenerationRequest,
    text_completion: bool,
) -> Result<reqwest::Response, LlmError> {
    let base = req.endpoint.trim_end_matches('/');
    let url = if text_completion {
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

    let is_deepseek_reasoner = req.provider == ProviderKind::DeepSeek
        && req.model.trim().to_ascii_lowercase().contains("reasoner");

    let mut body = Map::new();
    body.insert("model".to_string(), json!(req.model));
    if !is_deepseek_reasoner {
        body.insert("temperature".to_string(), json!(req.temperature));
    }
    body.insert("max_tokens".to_string(), json!(req.max_tokens));
    body.insert("stream".to_string(), json!(true));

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
        body.insert("messages".to_string(), Value::Array(messages));
    }

    if !is_deepseek_reasoner && let Some(sampler) = &req.sampler {
        body.insert("top_p".to_string(), json!(sampler.top_p));
        body.insert("frequency_penalty".to_string(), json!(sampler.freq_pen));
        body.insert("presence_penalty".to_string(), json!(sampler.presence_pen));
        if req.provider == ProviderKind::OpenaiCompatible {
            if sampler.top_k > 0 {
                body.insert("top_k".to_string(), json!(sampler.top_k));
            }
            if sampler.min_p > 0.0 {
                body.insert("min_p".to_string(), json!(sampler.min_p));
            }
            if (sampler.rep_pen - 1.0).abs() > 0.001 {
                body.insert("repetition_penalty".to_string(), json!(sampler.rep_pen));
            }
        }
    }

    if !req.stop_strings.is_empty() {
        body.insert("stop".to_string(), json!(req.stop_strings));
    }

    let mut builder = client.post(url).json(&Value::Object(body));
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

    let mut payload = json!({
        "model": req.model,
        "system": system_parts.join("\n\n"),
        "messages": messages,
        "temperature": req.temperature,
        "max_tokens": req.max_tokens,
        "stream": true,
    });
    if !req.stop_strings.is_empty() {
        payload["stop_sequences"] = json!(req.stop_strings);
    }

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

    let mut payload = json!({
        "contents": contents,
        "generationConfig": gen_cfg,
    });

    if !system_parts.is_empty() {
        payload["systemInstruction"] = json!({
            "parts": [{ "text": system_parts.join("\n\n") }]
        });
    }

    Ok(client.post(url).json(&payload).send().await?)
}

#[derive(Debug, Default, PartialEq, Eq)]
struct SseDelta {
    reasoning: Option<String>,
    content: Option<String>,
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

    match provider {
        ProviderKind::OpenaiCompatible | ProviderKind::Openai | ProviderKind::DeepSeek => {
            let Some(choice) = json.get("choices").and_then(|c| c.get(0)) else {
                return SseDelta::default();
            };
            let delta = choice.get("delta");
            let reasoning = delta
                .and_then(|d| d.get("reasoning_content"))
                .and_then(|r| r.as_str())
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            let content = delta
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
            SseDelta { reasoning, content }
        }
        ProviderKind::Anthropic => {
            let content = if json.get("type").and_then(|t| t.as_str()) == Some("content_block_delta")
            {
                json.get("delta")
                    .and_then(|d| d.get("text"))
                    .and_then(|t| t.as_str())
                    .map(ToOwned::to_owned)
            } else {
                None
            };
            SseDelta {
                reasoning: None,
                content,
            }
        }
        ProviderKind::Gemini => {
            let content = json
                .get("candidates")
                .and_then(|c| c.get(0))
                .and_then(|c| c.get("content"))
                .and_then(|c| c.get("parts"))
                .and_then(|p| p.get(0))
                .and_then(|p| p.get("text"))
                .and_then(|t| t.as_str())
                .map(ToOwned::to_owned);
            SseDelta {
                reasoning: None,
                content,
            }
        }
    }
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
    fn parses_openai_deepseek_anthropic_and_gemini_sse_deltas() {
        let openai_line = r#"data: {"choices":[{"delta":{"content":"Hello"}}]}"#;
        assert_eq!(
            parse_sse_line(ProviderKind::OpenaiCompatible, openai_line).as_deref(),
            Some("Hello")
        );
        let text_comp_line = r#"data: {"choices":[{"text":" raw"}]}"#;
        assert_eq!(
            parse_sse_line(ProviderKind::OpenaiCompatible, text_comp_line).as_deref(),
            Some(" raw")
        );
        assert_eq!(
            parse_sse_line(ProviderKind::Openai, "data: [DONE]"),
            None
        );

        let ds_reason_line = r#"data: {"choices":[{"delta":{"reasoning_content":"Let me think"}}]}"#;
        let ds_delta = parse_sse_delta(ProviderKind::DeepSeek, ds_reason_line);
        assert_eq!(ds_delta.reasoning.as_deref(), Some("Let me think"));
        assert_eq!(ds_delta.content, None);

        let ds_content_line = r#"data: {"choices":[{"delta":{"content":"Final answer"}}]}"#;
        let ds_c_delta = parse_sse_delta(ProviderKind::DeepSeek, ds_content_line);
        assert_eq!(ds_c_delta.content.as_deref(), Some("Final answer"));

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
