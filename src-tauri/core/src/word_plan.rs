//! Word-mode planning: document structure and native shortcuts.
//!
//! [`plan_document`] turns text into titled sections the driver can format
//! (headings via native shortcuts, bold key phrases, paragraph spacing).
//! [`ShortcutMap`] holds the per-application keyboard map — Microsoft Word
//! uses ribbon accelerators while LibreOffice Writer (used on Linux and as a
//! fallback when Office is missing) uses its own.

use crate::chunking::{is_heading, split_paragraphs};
use serde::{Deserialize, Serialize};

/// Which word processor we are driving.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WordTarget {
    MicrosoftWord,
    LibreOfficeWriter,
    MicrosoftPowerPoint,
    LibreOfficeImpress,
}

/// A native shortcut the driver can press.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Shortcut {
    Heading1,
    Heading2,
    Heading3,
    BodyText,
    BulletList,
    Bold,
    Italic,
    SelectAll,
    CutSelection,
    Save,
    GoToEnd,
    PageDown,
    PageUp,
    Newline,
}

/// One section of the planned document.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    /// Heading level (1 or 2); `None` is body flow.
    pub heading: Option<String>,
    pub level: u8,
    pub paragraphs: Vec<String>,
}

/// The full document plan.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentPlan {
    pub title: Option<String>,
    pub sections: Vec<Section>,
}

impl DocumentPlan {
    pub fn total_words(&self) -> usize {
        self.sections
            .iter()
            .flat_map(|s| s.paragraphs.iter())
            .map(|p| p.split_whitespace().count())
            .sum()
    }
}

/// Plan the document structure from raw text: headings become sections,
/// blank-line-separated paragraphs stay paragraphs.
pub fn plan_document(text: &str) -> DocumentPlan {
    let mut sections: Vec<Section> = Vec::new();
    let mut title: Option<String> = None;
    let mut pending_heading: Option<(String, u8)> = None;

    for para in split_paragraphs(text) {
        let para = para.trim();
        if para.is_empty() {
            continue;
        }
        if is_heading(para) {
            let heading = crate::chunking::heading_title(para);
            let level = if para.starts_with("###") {
                3
            } else if para.starts_with("##") {
                2
            } else {
                1
            };
            // The very first heading of the document is its title; it does
            // not open a section of its own (the body after it flows as an
            // untitled opening section).
            if title.is_none() && sections.is_empty() && pending_heading.is_none() {
                title = Some(heading);
                continue;
            }
            pending_heading = Some((heading, level));
            continue;
        }
        let (heading, level) = match pending_heading.take() {
            Some((h, l)) => (Some(h), l),
            None => (None, 0),
        };
        match sections.last_mut() {
            // Merge consecutive body flow into the last body section.
            Some(last) if heading.is_none() && last.heading.is_none() => {
                last.paragraphs.push(para.to_string());
            }
            _ => sections.push(Section {
                heading,
                level,
                paragraphs: vec![para.to_string()],
            }),
        }
    }
    // A dangling heading with no body still forms a (small) section.
    if let Some((heading, level)) = pending_heading {
        sections.push(Section {
            heading: Some(heading),
            level,
            paragraphs: Vec::new(),
        });
    }
    DocumentPlan { title, sections }
}

/// The full shortcut map for a target as `(ctrl, alt, shift, key)` tuples.
pub fn shortcut_map(
    target: WordTarget,
) -> std::collections::HashMap<Shortcut, (bool, bool, bool, String)> {
    use Shortcut::*;
    type Map = std::collections::HashMap<Shortcut, (bool, bool, bool, String)>;
    fn ins(map: &mut Map, kind: Shortcut, ctrl: bool, alt: bool, shift: bool, key: &str) {
        map.insert(kind, (ctrl, alt, shift, key.to_string()));
    }
    let mut map = Map::new();
    match target {
        WordTarget::MicrosoftWord => {
            ins(&mut map, Heading1, true, true, false, "1");
            ins(&mut map, Heading2, true, true, false, "2");
            ins(&mut map, Heading3, true, true, false, "3");
            // Ctrl+Shift+L toggles the bullet list, Ctrl+Shift+N returns to
            // Normal style (after a heading, Word would keep heading style).
            ins(&mut map, BulletList, true, false, true, "l");
            ins(&mut map, BodyText, true, false, true, "n");
            ins(&mut map, Bold, true, false, false, "b");
            ins(&mut map, Italic, true, false, false, "i");
        }
        WordTarget::LibreOfficeWriter => {
            ins(&mut map, Heading1, true, false, false, "1");
            ins(&mut map, Heading2, true, false, false, "2");
            ins(&mut map, Heading3, true, false, false, "3");
            // Writer toggles bullets with Shift+F12; Ctrl+0 is body text.
            ins(&mut map, BulletList, false, false, true, "F12");
            ins(&mut map, BodyText, true, false, false, "0");
            ins(&mut map, Bold, true, false, false, "b");
            ins(&mut map, Italic, true, false, false, "i");
        }
        // Presentation apps: headings have no text-box shortcut, so they
        // fall back to plain text; only bold/italic formatting carries over.
        WordTarget::MicrosoftPowerPoint | WordTarget::LibreOfficeImpress => {
            ins(&mut map, Bold, true, false, false, "b");
            ins(&mut map, Italic, true, false, false, "i");
        }
    }
    // Common shortcuts are identical everywhere.
    ins(&mut map, SelectAll, true, false, false, "a");
    ins(&mut map, CutSelection, true, false, false, "x");
    ins(&mut map, Save, true, false, false, "s");
    ins(&mut map, GoToEnd, true, false, false, "End");
    ins(&mut map, PageDown, false, false, false, "PageDown");
    ins(&mut map, PageUp, false, false, false, "PageUp");
    ins(&mut map, Newline, false, false, false, "Return");
    map
}

#[cfg(test)]
mod tests {
    #[test]
    fn presentation_targets_skip_heading_shortcuts() {
        use super::*;
        for target in [
            WordTarget::MicrosoftPowerPoint,
            WordTarget::LibreOfficeImpress,
        ] {
            let map = shortcut_map(target);
            assert!(map.contains_key(&Shortcut::Bold));
            assert!(map.contains_key(&Shortcut::Italic));
            assert!(!map.contains_key(&Shortcut::Heading1));
            assert!(!map.contains_key(&Shortcut::Heading2));
        }
    }

    use super::*;

    const SAMPLE: &str = "# Sloths of the Canopy\n\nSloths are quiet engineers of the forest.\n\nThey move slowly through the branches.\n\n## Diet\n\nLeaves, mostly leaves.\n\n## Sleep\n\nUp to twenty hours a day.";

    #[test]
    fn plan_detects_title_and_sections() {
        let plan = plan_document(SAMPLE);
        assert_eq!(plan.title.as_deref(), Some("Sloths of the Canopy"));
        // Body section (merged 2 paragraphs) + Diet + Sleep.
        assert_eq!(plan.sections.len(), 3, "sections: {:#?}", plan.sections);
        assert!(plan.sections[0].heading.is_none());
        assert_eq!(plan.sections[1].heading.as_deref(), Some("Diet"));
        assert_eq!(plan.sections[1].level, 2);
        assert_eq!(plan.sections[1].paragraphs, vec!["Leaves, mostly leaves."]);
        assert_eq!(plan.sections[2].heading.as_deref(), Some("Sleep"));
        assert_eq!(plan.total_words(), 7 + 6 + 3 + 6);
    }

    #[test]
    fn consecutive_body_paragraphs_merge() {
        let plan = plan_document(SAMPLE);
        // The title consumed the first heading, so the two body paragraphs
        // before "## Diet" merge into one untitled opening section.
        let body = plan
            .sections
            .iter()
            .find(|s| s.heading.is_none())
            .expect("body section exists");
        assert_eq!(body.paragraphs.len(), 2);
        assert_eq!(
            body.paragraphs[0],
            "Sloths are quiet engineers of the forest."
        );
    }

    #[test]
    fn plain_text_without_headings() {
        let plan = plan_document("Just a paragraph.\n\nAnother paragraph.");
        assert!(plan.title.is_none());
        assert_eq!(plan.sections.len(), 1);
        assert!(plan.sections[0].heading.is_none());
        assert_eq!(plan.sections[0].paragraphs.len(), 2);
        assert_eq!(plan.total_words(), 5);
    }

    #[test]
    fn microsoft_word_heading_uses_ctrl_alt_number() {
        let map = shortcut_map(WordTarget::MicrosoftWord);
        assert_eq!(
            map.get(&Shortcut::Heading1),
            Some(&(true, true, false, "1".to_string()))
        );
        assert_eq!(
            map.get(&Shortcut::Heading3),
            Some(&(true, true, false, "3".to_string()))
        );
        // Bullets: Ctrl+Shift+L. Back to body: Ctrl+Shift+N.
        assert_eq!(
            map.get(&Shortcut::BulletList),
            Some(&(true, false, true, "l".to_string()))
        );
        assert_eq!(
            map.get(&Shortcut::BodyText),
            Some(&(true, false, true, "n".to_string()))
        );
        assert_eq!(
            map.get(&Shortcut::Save),
            Some(&(true, false, false, "s".to_string()))
        );
        assert_eq!(
            map.get(&Shortcut::GoToEnd),
            Some(&(true, false, false, "End".to_string()))
        );
    }

    #[test]
    fn libreoffice_heading_uses_ctrl_number() {
        let map = shortcut_map(WordTarget::LibreOfficeWriter);
        assert_eq!(
            map.get(&Shortcut::Heading1),
            Some(&(true, false, false, "1".to_string()))
        );
        assert_eq!(
            map.get(&Shortcut::BulletList),
            Some(&(false, false, true, "F12".to_string()))
        );
    }

    #[test]
    fn common_shortcuts_present_for_both_targets() {
        for target in [WordTarget::MicrosoftWord, WordTarget::LibreOfficeWriter] {
            let map = shortcut_map(target);
            for kind in [
                Shortcut::SelectAll,
                Shortcut::CutSelection,
                Shortcut::Save,
                Shortcut::GoToEnd,
                Shortcut::PageDown,
                Shortcut::Newline,
                Shortcut::Bold,
                Shortcut::Italic,
                Shortcut::BodyText,
                Shortcut::BulletList,
            ] {
                assert!(map.contains_key(&kind), "{kind:?} missing for {target:?}");
            }
        }
    }
}
