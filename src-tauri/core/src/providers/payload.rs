//! Provider-specific request building and reply parsing.
//!
//! Pure functions, fully unit-tested — every supported wire format lives
//! here: OpenAI-compatible chat completions, Anthropic Messages, and
//! Gemini generateContent, each with text and image (vision) variants.

use super::{ProviderConfig, ProviderId};

/// One chat turn to send to a model.
#[derive(Debug, Clone)]
pub struct ChatRequest {
    pub system: String,
    pub user: String,
    /// Optional attached image (base64, no data-URL prefix) for vision/OCR.
    pub image_base64: Option<String>,
    pub image_mime: Option<String>,
    pub max_tokens: u32,
}

impl ChatRequest {
    pub fn text(system: &str, user: &str) -> Self {
        Self {
            system: system.into(),
            user: user.into(),
            image_base64: None,
            image_mime: None,
            max_tokens: 4096,
        }
    }
}

/// A fully built HTTP request (url, headers, JSON body).
#[derive(Debug, Clone, PartialEq)]
pub struct RequestSpec {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: serde_json::Value,
}

/// Build the request for a provider + model + chat turn.
pub fn build_request(
    cfg: &ProviderConfig,
    model: &str,
    api_key: &str,
    req: &ChatRequest,
) -> RequestSpec {
    let base = cfg.effective_base_url();
    match cfg.id {
        id if id.is_openai_compatible() => build_openai_compatible(&base, model, api_key, req, cfg),
        ProviderId::Anthropic => build_anthropic(&base, model, api_key, req, cfg),
        ProviderId::Gemini => build_gemini(&base, model, api_key, req, cfg),
        _ => build_openai_compatible(&base, model, api_key, req, cfg),
    }
}

fn build_openai_compatible(
    base: &str,
    model: &str,
    api_key: &str,
    req: &ChatRequest,
    cfg: &ProviderConfig,
) -> RequestSpec {
    let user_content: serde_json::Value = match &req.image_base64 {
        None => serde_json::Value::String(req.user.clone()),
        Some(b64) => {
            let mime = req.image_mime.clone().unwrap_or_else(|| "image/png".into());
            serde_json::json!([
                { "type": "text", "text": req.user },
                { "type": "image_url", "image_url": { "url": format!("data:{mime};base64,{b64}") } }
            ])
        }
    };
    let body = serde_json::json!({
        "model": model,
        "temperature": cfg.temperature,
        "max_tokens": req.max_tokens,
        "messages": [
            { "role": "system", "content": req.system },
            { "role": "user", "content": user_content }
        ]
    });
    let mut headers = vec![
        ("Authorization".into(), format!("Bearer {api_key}")),
        ("Content-Type".into(), "application/json".into()),
    ];
    if cfg.id == ProviderId::OpenRouter {
        // Politeness headers OpenRouter surfaces on its dashboard.
        headers.push((
            "HTTP-Referer".into(),
            "https://github.com/jorlinmorgan071-gif/on-sloth".into(),
        ));
        headers.push(("X-Title".into(), "GhostType Studio".into()));
    }
    RequestSpec {
        url: format!("{}/chat/completions", base.trim_end_matches('/')),
        headers,
        body,
    }
}

fn build_anthropic(
    base: &str,
    model: &str,
    api_key: &str,
    req: &ChatRequest,
    cfg: &ProviderConfig,
) -> RequestSpec {
    let mut user_content = vec![serde_json::json!({ "type": "text", "text": req.user })];
    if let Some(b64) = &req.image_base64 {
        let mime = req.image_mime.clone().unwrap_or_else(|| "image/png".into());
        user_content.push(serde_json::json!({
            "type": "image",
            "source": { "type": "base64", "media_type": mime, "data": b64 }
        }));
    }
    let body = serde_json::json!({
        "model": model,
        "max_tokens": req.max_tokens,
        "temperature": cfg.temperature,
        "system": req.system,
        "messages": [ { "role": "user", "content": user_content } ]
    });
    RequestSpec {
        url: format!("{}/v1/messages", base.trim_end_matches('/')),
        headers: vec![
            ("x-api-key".into(), api_key.into()),
            ("anthropic-version".into(), "2023-06-01".into()),
            ("Content-Type".into(), "application/json".into()),
        ],
        body,
    }
}

fn build_gemini(
    base: &str,
    model: &str,
    api_key: &str,
    req: &ChatRequest,
    cfg: &ProviderConfig,
) -> RequestSpec {
    let mut parts = vec![serde_json::json!({ "text": req.user })];
    if let Some(b64) = &req.image_base64 {
        let mime = req.image_mime.clone().unwrap_or_else(|| "image/png".into());
        parts.push(serde_json::json!({ "inline_data": { "mime_type": mime, "data": b64 } }));
    }
    let body = serde_json::json!({
        "systemInstruction": { "parts": [ { "text": req.system } ] },
        "contents": [ { "role": "user", "parts": parts } ],
        "generationConfig": {
            "temperature": cfg.temperature,
            "maxOutputTokens": req.max_tokens
        }
    });
    RequestSpec {
        url: format!(
            "{}/v1beta/models/{model}:generateContent",
            base.trim_end_matches('/')
        ),
        headers: vec![
            ("x-goog-api-key".into(), api_key.into()),
            ("Content-Type".into(), "application/json".into()),
        ],
        body,
    }
}

/// Extract the assistant's text from a provider reply body.
pub fn extract_reply(provider: ProviderId, body: &serde_json::Value) -> Option<String> {
    if provider.is_openai_compatible() {
        extract_openai(body)
    } else if provider == ProviderId::Anthropic {
        extract_anthropic(body)
    } else {
        extract_gemini(body)
    }
}

fn extract_openai(body: &serde_json::Value) -> Option<String> {
    let content = body
        .get("choices")?
        .get(0)?
        .get("message")?
        .get("content")?;
    match content {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Array(parts) => {
            let texts: Vec<String> = parts
                .iter()
                .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
                .map(str::to_string)
                .collect();
            if texts.is_empty() {
                None
            } else {
                Some(texts.join(""))
            }
        }
        _ => None,
    }
}

fn extract_anthropic(body: &serde_json::Value) -> Option<String> {
    let texts: Vec<String> = body
        .get("content")?
        .as_array()?
        .iter()
        .filter(|p| p.get("type").and_then(|t| t.as_str()) == Some("text"))
        .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
        .map(str::to_string)
        .collect();
    if texts.is_empty() {
        None
    } else {
        Some(texts.join(""))
    }
}

fn extract_gemini(body: &serde_json::Value) -> Option<String> {
    let parts = body
        .get("candidates")?
        .get(0)?
        .get("content")?
        .get("parts")?
        .as_array()?;
    let texts: Vec<String> = parts
        .iter()
        .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
        .map(str::to_string)
        .collect();
    if texts.is_empty() {
        None
    } else {
        Some(texts.join(""))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::{ModelRoles, ProviderConfig};

    fn cfg(id: ProviderId) -> ProviderConfig {
        ProviderConfig {
            id,
            base_url: None,
            models: ModelRoles {
                analysis: "test-model".into(),
                humanizer: "test-model".into(),
                ocr: "vision-model".into(),
                spreadsheet: "test-model".into(),
                fallback: None,
            },
            temperature: 0.5,
        }
    }

    #[test]
    fn openai_request_shape() {
        let spec = build_request(
            &cfg(ProviderId::OpenAI),
            "gpt-4o-mini",
            "sk-test",
            &ChatRequest::text("be nice", "say hi"),
        );
        assert_eq!(spec.url, "https://api.openai.com/v1/chat/completions");
        assert!(spec
            .headers
            .contains(&("Authorization".to_string(), "Bearer sk-test".to_string())));
        assert_eq!(spec.body["model"], "gpt-4o-mini");
        assert_eq!(spec.body["messages"][0]["role"], "system");
        assert_eq!(spec.body["messages"][0]["content"], "be nice");
        assert_eq!(spec.body["messages"][1]["content"], "say hi");
        assert_eq!(spec.body["temperature"], 0.5);
    }

    #[test]
    fn openai_vision_request_shape() {
        let mut req = ChatRequest::text("extract", "read this");
        req.image_base64 = Some("QUJD".into());
        req.image_mime = Some("image/png".into());
        let spec = build_request(&cfg(ProviderId::OpenAI), "gpt-4o-mini", "sk-test", &req);
        let content = &spec.body["messages"][1]["content"];
        assert!(content.is_array());
        assert_eq!(content[0]["type"], "text");
        assert_eq!(content[1]["image_url"]["url"], "data:image/png;base64,QUJD");
    }

    #[test]
    fn openrouter_gets_politeness_headers() {
        let spec = build_request(
            &cfg(ProviderId::OpenRouter),
            "m",
            "k",
            &ChatRequest::text("s", "u"),
        );
        assert_eq!(spec.url, "https://openrouter.ai/api/v1/chat/completions");
        assert!(spec.headers.iter().any(|(k, _)| k == "HTTP-Referer"));
    }

    #[test]
    fn ollama_points_at_local_server() {
        let spec = build_request(
            &cfg(ProviderId::Ollama),
            "llama3.1",
            "",
            &ChatRequest::text("s", "u"),
        );
        assert_eq!(spec.url, "http://localhost:11434/v1/chat/completions");
    }

    #[test]
    fn anthropic_request_shape() {
        let spec = build_request(
            &cfg(ProviderId::Anthropic),
            "claude-3-5-haiku-latest",
            "ak-test",
            &ChatRequest::text("sys", "hi"),
        );
        assert_eq!(spec.url, "https://api.anthropic.com/v1/messages");
        assert!(spec
            .headers
            .contains(&("x-api-key".to_string(), "ak-test".to_string())));
        assert!(spec
            .headers
            .contains(&("anthropic-version".to_string(), "2023-06-01".to_string())));
        assert_eq!(spec.body["system"], "sys");
        assert_eq!(spec.body["messages"][0]["content"][0]["type"], "text");
        assert_eq!(spec.body["max_tokens"], 4096);
    }

    #[test]
    fn anthropic_image_shape() {
        let mut req = ChatRequest::text("s", "u");
        req.image_base64 = Some("QUJD".into());
        req.image_mime = Some("image/jpeg".into());
        let spec = build_request(&cfg(ProviderId::Anthropic), "m", "k", &req);
        let image = &spec.body["messages"][0]["content"][1];
        assert_eq!(image["type"], "image");
        assert_eq!(image["source"]["media_type"], "image/jpeg");
        assert_eq!(image["source"]["data"], "QUJD");
    }

    #[test]
    fn gemini_request_shape() {
        let spec = build_request(
            &cfg(ProviderId::Gemini),
            "gemini-2.0-flash",
            "gk-test",
            &ChatRequest::text("sys", "hi"),
        );
        assert_eq!(
            spec.url,
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent"
        );
        assert!(spec
            .headers
            .contains(&("x-goog-api-key".to_string(), "gk-test".to_string())));
        assert_eq!(spec.body["systemInstruction"]["parts"][0]["text"], "sys");
        assert_eq!(spec.body["contents"][0]["parts"][0]["text"], "hi");
        assert_eq!(spec.body["generationConfig"]["maxOutputTokens"], 4096);
    }

    #[test]
    fn gemini_image_shape() {
        let mut req = ChatRequest::text("s", "u");
        req.image_base64 = Some("QUJD".into());
        req.image_mime = Some("image/webp".into());
        let spec = build_request(&cfg(ProviderId::Gemini), "m", "k", &req);
        assert_eq!(
            spec.body["contents"][0]["parts"][1]["inline_data"]["data"],
            "QUJD"
        );
    }

    #[test]
    fn parses_openai_reply() {
        let body: serde_json::Value = serde_json::from_str(
            r#"{"choices":[{"message":{"role":"assistant","content":"Hello there"}}]}"#,
        )
        .unwrap();
        assert_eq!(
            extract_reply(ProviderId::OpenAI, &body).as_deref(),
            Some("Hello there")
        );
        // Multimodal-style array content also works.
        let body: serde_json::Value = serde_json::from_str(
            r#"{"choices":[{"message":{"content":[{"type":"text","text":"A"},{"type":"text","text":"B"}]}}]}"#,
        )
        .unwrap();
        assert_eq!(
            extract_reply(ProviderId::OpenAI, &body).as_deref(),
            Some("AB")
        );
    }

    #[test]
    fn parses_anthropic_reply() {
        let body: serde_json::Value =
            serde_json::from_str(r#"{"content":[{"type":"text","text":"Hi from Claude"}]}"#)
                .unwrap();
        assert_eq!(
            extract_reply(ProviderId::Anthropic, &body).as_deref(),
            Some("Hi from Claude")
        );
    }

    #[test]
    fn parses_gemini_reply() {
        let body: serde_json::Value = serde_json::from_str(
            r#"{"candidates":[{"content":{"parts":[{"text":"Hola "},{"text":"Gemini"}]}}]}"#,
        )
        .unwrap();
        assert_eq!(
            extract_reply(ProviderId::Gemini, &body).as_deref(),
            Some("Hola Gemini")
        );
    }

    #[test]
    fn malformed_replies_yield_none() {
        let empty = serde_json::json!({});
        assert!(extract_reply(ProviderId::OpenAI, &empty).is_none());
        assert!(extract_reply(ProviderId::Anthropic, &empty).is_none());
        assert!(extract_reply(ProviderId::Gemini, &empty).is_none());
    }
}
