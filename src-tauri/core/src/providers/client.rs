//! The HTTP client that talks to providers.
//!
//! One place owns all network I/O: 60-second blocking calls (the session
//! worker is a plain thread, not an async runtime), polite retries on
//! rate limits, and a single fallback-model attempt when the primary model
//! fails so a session survives a provider hiccup.

use super::payload::{build_request, ChatRequest, RequestSpec};
use super::{ProviderConfig, Role};
use serde::{Deserialize, Serialize};
use std::time::Duration;

/// How an HTTP status should be treated.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusClass {
    Ok,
    AuthError,
    RateLimited,
    ServerError,
    ClientError,
}

/// Map an HTTP status to a retry decision.
pub fn classify_status(status: u16) -> StatusClass {
    match status {
        200..=299 => StatusClass::Ok,
        401 | 403 => StatusClass::AuthError,
        429 => StatusClass::RateLimited,
        500..=599 => StatusClass::ServerError,
        _ => StatusClass::ClientError,
    }
}

/// Everything that can go wrong on a provider call.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "kind")]
pub enum ProviderError {
    /// No provider configured / no API key stored.
    NotConfigured { message: String },
    /// The key was rejected (401/403).
    AuthFailed { provider: String },
    /// Rate limited even after retries.
    RateLimited { provider: String },
    /// Server or client error with the body excerpt.
    ApiError {
        provider: String,
        status: u16,
        message: String,
    },
    /// The reply could not be parsed.
    ParseFailed { message: String },
    /// Transport-level failure (DNS, offline, timeout…).
    Network { message: String },
}

impl std::fmt::Display for ProviderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ProviderError::NotConfigured { message } => write!(f, "{message}"),
            ProviderError::AuthFailed { provider } => {
                write!(f, "{provider} rejected the API key (check it in Settings)")
            }
            ProviderError::RateLimited { provider } => {
                write!(
                    f,
                    "{provider} is rate-limiting requests; try again in a moment"
                )
            }
            ProviderError::ApiError {
                provider,
                status,
                message,
            } => {
                write!(f, "{provider} error {status}: {message}")
            }
            ProviderError::ParseFailed { message } => write!(f, "unparseable reply: {message}"),
            ProviderError::Network { message } => write!(f, "network error: {message}"),
        }
    }
}

impl ProviderError {
    /// A short machine-readable tag for the UI.
    pub fn tag(&self) -> &'static str {
        match self {
            ProviderError::NotConfigured { .. } => "not_configured",
            ProviderError::AuthFailed { .. } => "auth_failed",
            ProviderError::RateLimited { .. } => "rate_limited",
            ProviderError::ApiError { .. } => "api_error",
            ProviderError::ParseFailed { .. } => "parse_failed",
            ProviderError::Network { .. } => "network",
        }
    }
}

/// The shared blocking HTTP client.
pub struct Client {
    http: reqwest::blocking::Client,
    /// How many times to retry a rate-limited request.
    rate_limit_retries: u32,
}

impl Default for Client {
    fn default() -> Self {
        Self::new()
    }
}

impl Client {
    pub fn new() -> Self {
        let http = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(90))
            .build()
            .unwrap_or_default();
        Self {
            http,
            rate_limit_retries: 2,
        }
    }

    /// Send one chat request using the model for `role`.
    ///
    /// Retries rate limits with backoff, then falls back to the configured
    /// fallback model once if the primary attempt hard-fails.
    pub fn send(
        &self,
        cfg: &ProviderConfig,
        api_key: &str,
        role: Role,
        chat: &ChatRequest,
    ) -> Result<String, ProviderError> {
        let model = cfg.model_for(role);
        match self.send_with_model(cfg, api_key, model, chat) {
            Ok(reply) => Ok(reply),
            Err(err) => {
                if let Some(fallback) = cfg.fallback_model() {
                    if fallback != model && !matches!(err, ProviderError::AuthFailed { .. }) {
                        return self.send_with_model(cfg, api_key, fallback, chat);
                    }
                }
                Err(err)
            }
        }
    }

    /// Send with one explicit model, retrying rate limits.
    pub fn send_with_model(
        &self,
        cfg: &ProviderConfig,
        api_key: &str,
        model: &str,
        chat: &ChatRequest,
    ) -> Result<String, ProviderError> {
        let spec = build_request(cfg, model, api_key, chat);
        let mut attempt = 0;
        loop {
            let result = self.send_once(cfg, &spec);
            match result {
                Err(ProviderError::RateLimited { .. }) if attempt < self.rate_limit_retries => {
                    attempt += 1;
                    std::thread::sleep(Duration::from_millis(1500 * attempt as u64));
                }
                other => return other,
            }
        }
    }

    fn send_once(&self, cfg: &ProviderConfig, spec: &RequestSpec) -> Result<String, ProviderError> {
        let mut request = self.http.post(&spec.url);
        for (name, value) in &spec.headers {
            request = request.header(name.as_str(), value.as_str());
        }
        let response = request
            .json(&spec.body)
            .send()
            .map_err(|e| ProviderError::Network {
                message: e.to_string(),
            })?;
        let status = response.status().as_u16();
        let body_text = response.text().map_err(|e| ProviderError::Network {
            message: e.to_string(),
        })?;
        match classify_status(status) {
            StatusClass::Ok => {
                let json: serde_json::Value =
                    serde_json::from_str(&body_text).map_err(|e| ProviderError::ParseFailed {
                        message: format!("non-JSON reply: {e}"),
                    })?;
                super::payload::extract_reply(cfg.id, &json).ok_or_else(|| {
                    ProviderError::ParseFailed {
                        message: "reply contained no assistant text".into(),
                    }
                })
            }
            StatusClass::AuthError => Err(ProviderError::AuthFailed {
                provider: cfg.id.label().into(),
            }),
            StatusClass::RateLimited => Err(ProviderError::RateLimited {
                provider: cfg.id.label().into(),
            }),
            _ => {
                let message = excerpt(&body_text, 300);
                Err(ProviderError::ApiError {
                    provider: cfg.id.label().into(),
                    status,
                    message,
                })
            }
        }
    }
}

/// Truncate a body excerpt for error messages (single line).
fn excerpt(text: &str, max: usize) -> String {
    let single = text.replace('\n', " ");
    if single.chars().count() <= max {
        single
    } else {
        let cut: String = single.chars().take(max).collect();
        format!("{cut}…")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_classification() {
        assert_eq!(classify_status(200), StatusClass::Ok);
        assert_eq!(classify_status(201), StatusClass::Ok);
        assert_eq!(classify_status(400), StatusClass::ClientError);
        assert_eq!(classify_status(401), StatusClass::AuthError);
        assert_eq!(classify_status(403), StatusClass::AuthError);
        assert_eq!(classify_status(404), StatusClass::ClientError);
        assert_eq!(classify_status(429), StatusClass::RateLimited);
        assert_eq!(classify_status(500), StatusClass::ServerError);
        assert_eq!(classify_status(503), StatusClass::ServerError);
    }

    #[test]
    fn excerpt_truncates() {
        let long = "x".repeat(1000);
        let e = excerpt(&long, 300);
        assert!(e.chars().count() <= 301);
        assert!(e.ends_with('…'));
        let short = excerpt("tiny", 300);
        assert_eq!(short, "tiny");
    }

    #[test]
    fn errors_display_helpfully() {
        let e = ProviderError::AuthFailed {
            provider: "OpenAI".into(),
        };
        assert!(e.to_string().contains("rejected the API key"));
        assert_eq!(e.tag(), "auth_failed");
        let e = ProviderError::NotConfigured {
            message: "Add a provider".into(),
        };
        assert_eq!(e.to_string(), "Add a provider");
    }

    #[test]
    fn errors_serialize_for_the_frontend() {
        let e = ProviderError::ApiError {
            provider: "Gemini".into(),
            status: 500,
            message: "boom".into(),
        };
        let json = serde_json::to_string(&e).unwrap();
        assert!(json.contains("\"api_error\""));
        let back: ProviderError = serde_json::from_str(&json).unwrap();
        assert_eq!(back.tag(), "api_error");
    }
}
