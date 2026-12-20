//! The pluggable, BYO-key AI provider hub.
//!
//! Users bring their own key for OpenAI, Anthropic, Google Gemini or
//! OpenRouter, or point at a local endpoint (Ollama, LM Studio, any
//! OpenAI-compatible server). Keys never live in config files — the shell
//! stores them in the OS keychain and passes them to [`client::send`] only for
//! the lifetime of a request.
//!
//! * [`payload`] builds provider-specific HTTP requests (pure, unit-tested).
//! * [`client`] sends them with retry + fallback-model handling.

pub mod client;
pub mod payload;

use serde::{Deserialize, Serialize};

/// The supported providers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ProviderId {
    #[serde(rename = "openai")]
    OpenAI,
    #[serde(rename = "anthropic")]
    Anthropic,
    #[serde(rename = "gemini")]
    Gemini,
    #[serde(rename = "openrouter")]
    OpenRouter,
    #[serde(rename = "ollama")]
    Ollama,
    #[serde(rename = "lmstudio")]
    LmStudio,
    #[serde(rename = "custom")]
    Custom,
}

impl ProviderId {
    pub fn label(self) -> &'static str {
        match self {
            ProviderId::OpenAI => "OpenAI",
            ProviderId::Anthropic => "Anthropic",
            ProviderId::Gemini => "Google Gemini",
            ProviderId::OpenRouter => "OpenRouter",
            ProviderId::Ollama => "Ollama (local)",
            ProviderId::LmStudio => "LM Studio (local)",
            ProviderId::Custom => "Custom endpoint",
        }
    }

    /// The provider id as used on the wire (IPC payloads, keychain entries).
    /// Matches the serde spelling exactly.
    pub fn as_str(self) -> &'static str {
        match self {
            ProviderId::OpenAI => "openai",
            ProviderId::Anthropic => "anthropic",
            ProviderId::Gemini => "gemini",
            ProviderId::OpenRouter => "openrouter",
            ProviderId::Ollama => "ollama",
            ProviderId::LmStudio => "lmstudio",
            ProviderId::Custom => "custom",
        }
    }

    /// Default base URL; `None` for Custom (the user must supply one).
    pub fn default_base_url(self) -> Option<&'static str> {
        match self {
            ProviderId::OpenAI => Some("https://api.openai.com/v1"),
            ProviderId::Anthropic => Some("https://api.anthropic.com"),
            ProviderId::Gemini => Some("https://generativelanguage.googleapis.com"),
            ProviderId::OpenRouter => Some("https://openrouter.ai/api/v1"),
            ProviderId::Ollama => Some("http://localhost:11434/v1"),
            ProviderId::LmStudio => Some("http://localhost:1234/v1"),
            ProviderId::Custom => None,
        }
    }

    /// Does this provider speak the OpenAI chat-completions dialect?
    pub fn is_openai_compatible(self) -> bool {
        matches!(
            self,
            ProviderId::OpenAI
                | ProviderId::OpenRouter
                | ProviderId::Ollama
                | ProviderId::LmStudio
                | ProviderId::Custom
        )
    }
}

/// Which pipeline role a request serves — each can use its own model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    /// Document analysis and rewrite planning.
    Analysis,
    /// Humanizing/rewriting chunks.
    Humanizer,
    /// OCR / vision over images of text.
    Ocr,
    /// Spreadsheet design.
    Spreadsheet,
}

/// Per-role model assignment with an optional fallback.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRoles {
    pub analysis: String,
    pub humanizer: String,
    pub ocr: String,
    pub spreadsheet: String,
    pub fallback: Option<String>,
}

impl Default for ModelRoles {
    fn default() -> Self {
        Self {
            analysis: "gpt-4o-mini".into(),
            humanizer: "gpt-4o-mini".into(),
            ocr: "gpt-4o-mini".into(),
            spreadsheet: "gpt-4o-mini".into(),
            fallback: None,
        }
    }
}

/// Full provider configuration (the non-secret part; keys live in the
/// OS keychain and are fetched by provider id when a request is made).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub id: ProviderId,
    /// Overrides the default base URL (required for Custom, useful for proxies).
    pub base_url: Option<String>,
    pub models: ModelRoles,
    pub temperature: f32,
}

impl Default for ProviderConfig {
    fn default() -> Self {
        Self {
            id: ProviderId::OpenAI,
            base_url: None,
            models: ModelRoles::default(),
            temperature: 0.7,
        }
    }
}

impl ProviderConfig {
    pub fn new(id: ProviderId) -> Self {
        Self {
            id,
            ..Self::default()
        }
    }

    /// Effective base URL (explicit override or the provider default).
    pub fn effective_base_url(&self) -> String {
        self.base_url
            .clone()
            .or_else(|| self.id.default_base_url().map(str::to_string))
            .unwrap_or_default()
    }

    /// The model that handles a role, preferring the specific assignment.
    pub fn model_for(&self, role: Role) -> &str {
        match role {
            Role::Analysis => &self.models.analysis,
            Role::Humanizer => &self.models.humanizer,
            Role::Ocr => &self.models.ocr,
            Role::Spreadsheet => &self.models.spreadsheet,
        }
    }

    /// The fallback model, if one is configured.
    pub fn fallback_model(&self) -> Option<&str> {
        self.models.fallback.as_deref().filter(|m| !m.is_empty())
    }
}

/// Static presets for the settings drawer UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderPreset {
    pub id: ProviderId,
    pub label: String,
    pub default_base_url: Option<String>,
    pub requires_key: bool,
    pub suggested_models: Vec<String>,
}

/// The catalog the frontend renders in the provider picker.
pub fn presets() -> Vec<ProviderPreset> {
    vec![
        ProviderPreset {
            id: ProviderId::OpenAI,
            label: "OpenAI".into(),
            default_base_url: ProviderId::OpenAI.default_base_url().map(str::to_string),
            requires_key: true,
            suggested_models: vec!["gpt-4o-mini".into(), "gpt-4o".into(), "gpt-4.1-mini".into()],
        },
        ProviderPreset {
            id: ProviderId::Anthropic,
            label: "Anthropic".into(),
            default_base_url: ProviderId::Anthropic.default_base_url().map(str::to_string),
            requires_key: true,
            suggested_models: vec![
                "claude-3-5-haiku-latest".into(),
                "claude-3-5-sonnet-latest".into(),
            ],
        },
        ProviderPreset {
            id: ProviderId::Gemini,
            label: "Google Gemini".into(),
            default_base_url: ProviderId::Gemini.default_base_url().map(str::to_string),
            requires_key: true,
            suggested_models: vec!["gemini-2.0-flash".into(), "gemini-1.5-flash".into()],
        },
        ProviderPreset {
            id: ProviderId::OpenRouter,
            label: "OpenRouter".into(),
            default_base_url: ProviderId::OpenRouter
                .default_base_url()
                .map(str::to_string),
            requires_key: true,
            suggested_models: vec![
                "openai/gpt-4o-mini".into(),
                "anthropic/claude-3.5-haiku".into(),
            ],
        },
        ProviderPreset {
            id: ProviderId::Ollama,
            label: "Ollama (local)".into(),
            default_base_url: ProviderId::Ollama.default_base_url().map(str::to_string),
            requires_key: false,
            suggested_models: vec!["llama3.1".into(), "qwen2.5".into()],
        },
        ProviderPreset {
            id: ProviderId::LmStudio,
            label: "LM Studio (local)".into(),
            default_base_url: ProviderId::LmStudio.default_base_url().map(str::to_string),
            requires_key: false,
            suggested_models: vec!["local-model".into()],
        },
        ProviderPreset {
            id: ProviderId::Custom,
            label: "Custom endpoint".into(),
            default_base_url: None,
            requires_key: false,
            suggested_models: vec![],
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_resolve_correctly() {
        let cfg = ProviderConfig::new(ProviderId::Ollama);
        assert_eq!(cfg.effective_base_url(), "http://localhost:11434/v1");
        assert!(cfg.id.is_openai_compatible());
        assert_eq!(cfg.model_for(Role::Analysis), "gpt-4o-mini");
    }

    #[test]
    fn custom_base_url_overrides_default() {
        let mut cfg = ProviderConfig::new(ProviderId::OpenAI);
        cfg.base_url = Some("http://localhost:4891/v1".into());
        assert_eq!(cfg.effective_base_url(), "http://localhost:4891/v1");
    }

    #[test]
    fn anthropic_is_not_openai_compatible() {
        assert!(!ProviderConfig::new(ProviderId::Anthropic)
            .id
            .is_openai_compatible());
        assert!(ProviderConfig::new(ProviderId::OpenRouter)
            .id
            .is_openai_compatible());
    }

    #[test]
    fn fallback_model_ignores_empty_string() {
        let mut cfg = ProviderConfig::new(ProviderId::OpenAI);
        assert!(cfg.fallback_model().is_none());
        cfg.models.fallback = Some(String::new());
        assert!(cfg.fallback_model().is_none());
        cfg.models.fallback = Some("gpt-4o".into());
        assert_eq!(cfg.fallback_model(), Some("gpt-4o"));
    }

    #[test]
    fn presets_cover_every_provider() {
        let presets = presets();
        assert_eq!(presets.len(), 7);
        assert!(presets.iter().any(|p| p.id == ProviderId::Gemini));
        let custom = presets.iter().find(|p| p.id == ProviderId::Custom).unwrap();
        assert!(!custom.requires_key);
        assert!(custom.default_base_url.is_none());
    }

    #[test]
    fn provider_ids_round_trip_and_match_as_str() {
        for id in [
            ProviderId::OpenAI,
            ProviderId::Anthropic,
            ProviderId::Gemini,
            ProviderId::OpenRouter,
            ProviderId::Ollama,
            ProviderId::LmStudio,
            ProviderId::Custom,
        ] {
            let json = serde_json::to_string(&id).unwrap();
            let name = json.trim_matches('"');
            // The IPC name and as_str() must be identical everywhere.
            assert_eq!(name, id.as_str(), "serde/as_str mismatch for {name}");
            let back: ProviderId = serde_json::from_str(&json).unwrap();
            assert_eq!(back, id);
        }
    }
}
