//! Prompt construction for the four pipeline roles.
//!
//! Analysis, humanization (with the living style sheet), OCR and spreadsheet
//! design all become [`ChatRequest`]s here, so the exact wording the models
//! see is versioned and unit-tested in one place.

use crate::providers::payload::ChatRequest;
use crate::style::{voice_prompt, StyleSheet};
use crate::types::VoiceStyle;

/// Editorial rules applied to every humanizing/refining pass.
///
/// Adapted from the "humanizer" skill by Siqi Chen
/// (github.com/blader/humanizer, v5.0.2, MIT License): protect the text
/// first, then rewrite the staging patterns that make prose sound
/// machine-generated.
const HUMANIZER_RULES: &str = "\n\nHumanizer rules — protect the text first:\n\
- Copy direct quotations exactly; no style rule applies inside a quotation.\n\
- Keep claims, attributions, citations, names, dates, and numbers exactly.\n\
- Preserve requests, deadlines, exceptions, and anything the reader needs to act.\n\
- Leave the writer's conclusion intact, including its strength.\n\
- Judge every edit by what it does for the reader; leave writing that works alone.\n\
Then rewrite AI-sounding patterns: drop \"not X but Y\" when the negative half \
invents a position nobody took; cut one-line closers and morals; replace \
deep-sounding sayings with what actually happened; cut staged run-ups \
(\"I'm thrilled to announce…\"); drop objections nobody raised; collapse \
stacked qualifiers (\"could potentially\"); replace stock AI words (delve, \
crucial, pivotal, robust, seamless, tapestry, testament, underscore) with \
detail; end on the result instead of inflated significance; drop \", \
underscoring …\" tails; use is/has instead of serves as / boasts / features; \
no bold as decoration, headings in sentence case; remove assistant \
greetings, flattery, offers and sign-offs; never mention that you are an AI \
or that this is a rewrite.";

/// Prompt for the document analysis step. The model is asked to answer with
/// strict JSON matching [`AnalysisReply`](self::AnalysisReply).
pub fn analyze_request(content: &str) -> ChatRequest {
    let system = "You are GhostType's analyst. You read source material and reply \
with STRICT JSON only (no markdown fences, no prose). Schema: \
{\"summary\": string (2 sentences), \"tone\": string (2-4 words), \
\"structure\": string (short), \"topic\": string (2-6 words), \
\"plan_steps\": string[] (4-6 short rewrite-plan steps)}.";
    let user = format!(
        "Analyze this content for a live rewrite session:\n\n---\n{}\n---\n\n\
Reply with the JSON object only.",
        truncate_centered(content, 12_000)
    );
    ChatRequest::text(system, &user)
}

/// Prompt that humanizes one chunk under the given voice and style sheet.
pub fn humanize_request(
    chunk: &str,
    voice: VoiceStyle,
    sheet: &StyleSheet,
    extra_instruction: Option<&str>,
) -> ChatRequest {
    let mut system = format!(
        "You are GhostType's humanizer. Rewrite the user's chunk so it reads like a \
person wrote it naturally, in this voice: {}\nKeep the meaning, the facts and every \
key term exactly. Never mention that you are an AI or that this is a rewrite.",
        voice_prompt(voice, sheet.fingerprint.as_ref())
    );
    if !sheet.key_terms.is_empty() {
        system.push_str(&format!(
            "\n\nTerminology sheet (use these exact terms): {}.",
            sheet.key_terms.join(", ")
        ));
    }
    if !sheet.tone_rules.is_empty() {
        system.push_str(&format!("\nTone rules: {}.", sheet.tone_rules.join("; ")));
    }
    if !sheet.voice_profile.is_empty() {
        system.push_str(&format!("\nVoice profile: {}.", sheet.voice_profile));
    }
    system.push_str(HUMANIZER_RULES);
    let mut user = String::from(
        "Humanize this chunk. Return ONLY the rewritten text, no commentary, \
no markdown fences:\n\n---\n",
    );
    user.push_str(chunk);
    user.push_str("\n---");
    if let Some(extra) = extra_instruction {
        user.push_str(&format!(
            "\n\nAdditional instruction from the user: {extra}"
        ));
    }
    ChatRequest::text(&system, &user)
}

/// Prompt that extracts a refinement of the current draft (Endless Refine).
pub fn refine_request(
    draft: &str,
    voice: VoiceStyle,
    sheet: &StyleSheet,
    pass: usize,
    extra_instruction: Option<&str>,
) -> ChatRequest {
    let mut system = format!(
        "You are GhostType's refiner, polishing pass {} of a live document. Improve \
flow, word choice and rhythm — but keep it recognizable: same meaning, same key \
terms, same approximate length. Voice: {}",
        pass + 1,
        voice_prompt(voice, sheet.fingerprint.as_ref())
    );
    if !sheet.key_terms.is_empty() {
        system.push_str(&format!(
            "\n\nTerminology sheet: {}.",
            sheet.key_terms.join(", ")
        ));
    }
    system.push_str(HUMANIZER_RULES);
    let mut user = String::from("Refine this draft. Return ONLY the refined text:\n\n---\n");
    user.push_str(&truncate_centered(draft, 24_000));
    user.push_str("\n---");
    if let Some(extra) = extra_instruction {
        user.push_str(&format!("\n\nUser instruction: {extra}"));
    }
    ChatRequest::text(&system, &user)
}

/// Prompt for OCR over an image of text.
pub fn ocr_request() -> ChatRequest {
    let system = "You are GhostType's OCR engine. Extract every piece of text from \
the image, preserving reading order, line breaks and numbers. Reply with the \
text only — no commentary.";
    ChatRequest::text(system, "Extract all text from this image.")
}

/// Prompt that designs a spreadsheet from content.
pub fn spreadsheet_request(content: &str) -> ChatRequest {
    let system = "You are GhostType's spreadsheet designer. You receive raw content \
and design a clean, modern sheet around it: consistent header row, sensible \
column formats, dynamic formulas (SUM, AVERAGE, percentages, lookups) where \
they add value. Reply with STRICT JSON only, schema: \
{\"title\": string, \"columns\": [{\"header\": string, \"format\": \
\"text\"|\"number\"|\"currency\"|\"percent\"|\"date\"}], \
\"rows\": string[][], \"formulas\": [{\"cell\": string, \"expr\": string}], \
\"autofitColumns\": boolean, \"freezeHeaderRow\": boolean}. \
Cells in `rows` are plain values; formulas go only in `formulas` with a \
leading '='.";
    let user = format!(
        "Design a spreadsheet for this content:\n\n---\n{}\n---",
        truncate_centered(content, 12_000)
    );
    ChatRequest::text(system, &user)
}

/// The strict-JSON reply expected from [`analyze_request`]. Keys match the
/// schema in the prompt verbatim (snake_case).
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AnalysisReply {
    pub summary: String,
    pub tone: String,
    pub structure: String,
    pub topic: String,
    pub plan_steps: Vec<String>,
}

/// Leniently parse an [`AnalysisReply`] out of a model reply that may be
/// wrapped in markdown fences or trailing prose.
pub fn parse_analysis_reply(reply: &str) -> Option<AnalysisReply> {
    let json_candidate = extract_json_object(reply)?;
    let parsed: AnalysisReply = serde_json::from_str(&json_candidate).ok()?;
    if parsed.plan_steps.is_empty() || parsed.summary.is_empty() {
        return None;
    }
    Some(parsed)
}

/// The strict-JSON reply expected from [`spreadsheet_request`]. Keys match the
/// schema in the prompt verbatim (camelCase), formats are plain strings.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpreadsheetReply {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub columns: Vec<ReplyColumn>,
    #[serde(default)]
    pub rows: Vec<Vec<String>>,
    #[serde(default)]
    pub formulas: Vec<ReplyFormula>,
    #[serde(default)]
    pub autofit_columns: bool,
    #[serde(default)]
    pub freeze_header_row: bool,
}

/// One column spec from the model reply.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplyColumn {
    #[serde(default)]
    pub header: String,
    #[serde(default = "default_text_format")]
    pub format: String,
}

/// One formula from the model reply.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplyFormula {
    #[serde(default)]
    pub cell: String,
    #[serde(default)]
    pub expr: String,
    #[serde(default)]
    pub note: Option<String>,
}

fn default_text_format() -> String {
    "text".into()
}

/// Leniently parse a [`SpreadsheetReply`] out of a model reply.
pub fn parse_spreadsheet_reply(reply: &str) -> Option<SpreadsheetReply> {
    let json_candidate = extract_json_object(reply)?;
    let parsed: SpreadsheetReply = serde_json::from_str(&json_candidate).ok()?;
    if parsed.columns.is_empty() || parsed.rows.is_empty() {
        return None;
    }
    // Every column needs a header; rows must carry at least one value.
    if parsed.columns.iter().any(|c| c.header.trim().is_empty())
        || parsed
            .rows
            .iter()
            .all(|r| r.iter().all(|c| c.trim().is_empty()))
    {
        return None;
    }
    Some(parsed)
}

/// Extract the first balanced `{...}` JSON object from a string.
fn extract_json_object(text: &str) -> Option<String> {
    let start = text.find('{')?;
    let mut depth = 0i32;
    let mut in_string = false;
    let mut escaped = false;
    for (i, ch) in text[start..].char_indices() {
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        match ch {
            '"' => in_string = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(text[start..start + i + ch.len_utf8()].to_string());
                }
            }
            _ => {}
        }
    }
    None
}

/// Keep the start and end of very long inputs; drop the middle with a marker.
fn truncate_centered(text: &str, max_chars: usize) -> String {
    let len = text.chars().count();
    if len <= max_chars {
        return text.to_string();
    }
    let head = max_chars * 45 / 100;
    let tail = max_chars * 45 / 100;
    let head_s: String = text.chars().take(head).collect();
    let tail_s: String = text.chars().skip(len - tail).collect();
    format!("{head_s}\n[…{len} chars total, middle truncated…]\n{tail_s}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style::fingerprint;

    fn sheet() -> StyleSheet {
        let mut sheet = StyleSheet::new(VoiceStyle::Casual, None);
        sheet.key_terms = vec!["mycelium".into(), "canopy".into()];
        sheet.tone_rules = vec!["keep sentences shorter and punchier".into()];
        sheet.voice_profile = "casual".into();
        sheet
    }

    #[test]
    fn humanize_and_refine_prompts_carry_the_humanizer_rules() {
        let sheet = sheet();
        let humanize = humanize_request("Some chunk.", VoiceStyle::Casual, &sheet, None);
        assert!(humanize.system.contains("Humanizer rules"));
        assert!(humanize.system.contains("protect the text first"));
        assert!(humanize.system.contains("not X but Y"));
        let refine = refine_request("A draft.", VoiceStyle::Academic, &sheet, 2, None);
        assert!(refine.system.contains("Humanizer rules"));
    }

    #[test]
    fn humanize_prompt_still_carries_voice_and_terms() {
        let sheet = sheet();
        let req = humanize_request("Chunk text.", VoiceStyle::Casual, &sheet, None);
        assert!(req.system.contains("Terminology sheet"));
        assert!(req.system.contains("mycelium"));
        assert!(req.system.contains("Tone rules"));
        assert!(req.user.contains("Chunk text."));
    }

    #[test]
    fn analysis_prompt_asks_for_json() {
        let req = analyze_request("Some sloth essay text.");
        assert!(req.system.contains("STRICT JSON"));
        assert!(req.user.contains("Some sloth essay text."));
        assert!(req.image_base64.is_none());
    }

    #[test]
    fn humanize_prompt_carries_style_sheet() {
        let req = humanize_request("chunk text", VoiceStyle::Casual, &sheet(), None);
        assert!(req.system.contains("mycelium"));
        assert!(req.system.contains("canopy"));
        assert!(req.system.contains("keep sentences shorter and punchier"));
        assert!(req.system.contains("casual"));
        assert!(req.user.contains("chunk text"));
    }

    #[test]
    fn humanize_prompt_carries_extra_instruction() {
        let req = humanize_request("c", VoiceStyle::Punchy, &sheet(), Some("make it funnier"));
        assert!(req.user.contains("make it funnier"));
    }

    #[test]
    fn style_clone_prompt_includes_fingerprint() {
        let mut sheet = sheet();
        sheet.fingerprint = Some(fingerprint("Don't stop. Keep going? Yes!"));
        let req = humanize_request("c", VoiceStyle::StyleClone, &sheet, None);
        assert!(req.system.contains("average sentence length"));
    }

    #[test]
    fn refine_prompt_mentions_pass() {
        let req = refine_request("draft", VoiceStyle::Academic, &sheet(), 3, None);
        assert!(req.system.contains("pass 4"));
    }

    #[test]
    fn spreadsheet_prompt_defines_schema() {
        let req = spreadsheet_request("Q1,100\nQ2,200");
        assert!(req.system.contains("SUM"));
        assert!(req.system.contains("freezeHeaderRow"));
        assert!(req.user.contains("Q1,100"));
    }

    #[test]
    fn parses_clean_json_reply() {
        let reply = r#"{"summary":"A sloth essay.","tone":"calm, warm","structure":"five paragraphs","topic":"sloths","plan_steps":["step one","step two","step three","step four"]}"#;
        let parsed = parse_analysis_reply(reply).expect("parses");
        assert_eq!(parsed.topic, "sloths");
        assert_eq!(parsed.plan_steps.len(), 4);
    }

    #[test]
    fn parses_fenced_json_reply() {
        let reply = "Sure! Here is the analysis:\n```json\n{\"summary\":\"s\",\"tone\":\"t\",\"structure\":\"st\",\"topic\":\"to\",\"plan_steps\":[\"a\",\"b\"]}\n```\nHope that helps!";
        let parsed = parse_analysis_reply(reply).expect("parses");
        assert_eq!(parsed.summary, "s");
    }

    #[test]
    fn rejects_non_json_reply() {
        assert!(parse_analysis_reply("I could not analyze that.").is_none());
    }

    #[test]
    fn rejects_json_with_empty_plan() {
        let reply = r#"{"summary":"s","tone":"t","structure":"st","topic":"to","plan_steps":[]}"#;
        assert!(parse_analysis_reply(reply).is_none());
    }

    #[test]
    fn truncation_keeps_head_and_tail() {
        let text = "A".repeat(20_000);
        let out = truncate_centered(&text, 1000);
        assert!(out.chars().count() < 1400);
        assert!(out.starts_with('A'));
        assert!(out.ends_with('A'));
        assert!(out.contains("truncated"));
        // Short text passes through untouched.
        assert_eq!(truncate_centered("short", 1000), "short");
    }

    #[test]
    fn nested_braces_in_strings_do_not_break_extraction() {
        let reply = r#"{"summary":"has {braces} inside","tone":"t","structure":"s","topic":"top","plan_steps":["x"]}"#;
        let parsed = parse_analysis_reply(reply).expect("parses");
        assert_eq!(parsed.summary, "has {braces} inside");
    }
}
