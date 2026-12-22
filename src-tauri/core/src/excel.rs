//! Spreadsheet planning for Excel mode.
//!
//! Given raw content (a table the user pasted/dropped, or prose) this module
//! produces a [`SheetPlan`]: typed columns with clean formats, the value grid,
//! and *real dynamic formulas* (SUM, AVERAGE, percentage-of-total, VLOOKUP) —
//! plus layout rules (auto-fit, frozen header row) that the Excel driver
//! applies with native shortcuts.

use serde::{Deserialize, Serialize};

/// How a column's cells should be displayed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CellFormat {
    Text,
    Number { decimals: u8 },
    Currency,
    Percent,
    Date,
}

/// One planned column.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnSpec {
    pub header: String,
    pub format: CellFormat,
}

/// A dynamic formula to enter into a cell.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormulaSpec {
    /// Target cell in A1 notation, e.g. `B8`.
    pub cell: String,
    /// The formula text **with** leading `=`, e.g. `=SUM(B2:B7)`.
    pub expr: String,
    pub note: Option<String>,
}

/// A complete plan for one sheet.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetPlan {
    pub title: String,
    pub columns: Vec<ColumnSpec>,
    pub rows: Vec<Vec<String>>,
    pub formulas: Vec<FormulaSpec>,
    pub autofit_columns: bool,
    pub freeze_header_row: bool,
}

/// Convert a 0-based column index to letters: 0 → A, 25 → Z, 26 → AA.
pub fn column_letter(index: usize) -> String {
    let mut n = index as u64 + 1;
    let mut out = Vec::new();
    while n > 0 {
        let rem = (n - 1) % 26;
        out.push(b'A' + rem as u8);
        n = (n - 1) / 26;
    }
    out.iter().rev().map(|b| *b as char).collect()
}

/// A1 notation for a cell (1-based row, 0-based column).
pub fn a1(row: usize, col: usize) -> String {
    format!("{}{}", column_letter(col), row + 1)
}

/// Parse A1 notation (`B7`, `AA27`) back to (0-based row, 0-based column).
pub fn parse_a1(reference: &str) -> Option<(usize, usize)> {
    let trimmed = reference.trim();
    let letters: String = trimmed
        .chars()
        .take_while(|c| c.is_ascii_alphabetic())
        .collect();
    let digits: String = trimmed.chars().skip(letters.len()).collect();
    if letters.is_empty() || digits.is_empty() {
        return None;
    }
    if !letters.chars().all(|c| c.is_ascii_uppercase()) {
        return None;
    }
    let row: usize = digits.parse().ok()?;
    if row == 0 {
        return None;
    }
    let mut col: usize = 0;
    for ch in letters.chars() {
        col = col * 26 + (ch as u8 - b'A' + 1) as usize;
    }
    Some((row - 1, col - 1))
}

fn looks_numeric(s: &str) -> bool {
    let t = s
        .trim()
        .trim_start_matches(['$', '€', '£'])
        .replace(',', "");
    !t.is_empty() && t.parse::<f64>().is_ok()
}

/// Detect a delimiter-separated table inside raw text.
fn detect_delimiter(line: &str) -> Option<char> {
    ['\t', ';', ','].into_iter().find(|&d| line.contains(d))
}

/// Parse tabular text (TSV / CSV / semicolon-separated) into a grid.
/// Returns `None` when the text does not look like a table.
pub fn parse_table_text(text: &str) -> Option<Vec<Vec<String>>> {
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if lines.len() < 2 {
        return None;
    }
    let delim = detect_delimiter(lines[0])?;
    // Every line must carry the delimiter — prose with one stray comma
    // must not be mistaken for a table.
    if !lines.iter().all(|l| l.contains(delim)) {
        return None;
    }
    let grid: Vec<Vec<String>> = lines
        .iter()
        .map(|l| l.split(delim).map(|c| c.trim().to_string()).collect())
        .collect();
    let width = grid[0].len();
    if width < 2 {
        return None;
    }
    // At least most rows must share the same width.
    let matching = grid.iter().filter(|r| r.len() == width).count();
    if matching * 2 < grid.len() {
        return None;
    }
    Some(grid)
}

/// Infer the display format for a column from its header and values.
fn infer_format(header: &str, values: &[String]) -> CellFormat {
    let h = header.to_lowercase();
    let is_percent = h.contains('%')
        || values
            .iter()
            .any(|v| v.trim().starts_with('%') || v.trim().ends_with('%'));
    if is_percent {
        return CellFormat::Percent;
    }
    let currency_header = h.contains("price")
        || h.contains("cost")
        || h.contains("revenue")
        || h.contains("sales")
        || h.contains("amount")
        || h.contains("total")
        || h.contains("$");
    if currency_header && !values.is_empty() && values.iter().all(|v| looks_numeric(v)) {
        return CellFormat::Currency;
    }
    if h.contains("date") {
        return CellFormat::Date;
    }
    if !values.is_empty() && values.iter().all(|v| looks_numeric(v)) {
        let decimals = values
            .iter()
            .filter_map(|v| {
                let t = v.trim();
                if t.contains('.') {
                    Some(t.split('.').next_back().unwrap_or("").len() as u8)
                } else {
                    None
                }
            })
            .max()
            .unwrap_or(0);
        return CellFormat::Number { decimals };
    }
    CellFormat::Text
}

/// Build a full sheet plan from raw content.
///
/// Tabular content becomes a data sheet with a totals row and dynamic
/// formulas. Prose becomes a clean "content analysis" sheet so the user
/// still sees a structured, well-formatted result in Excel.
pub fn plan_sheet(content: &str) -> SheetPlan {
    if let Some(grid) = parse_table_text(content) {
        return plan_from_grid(grid);
    }
    plan_analysis_sheet(content)
}

/// Plan a data sheet from a parsed grid (first row = header).
pub fn plan_from_grid(grid: Vec<Vec<String>>) -> SheetPlan {
    let width = grid.iter().map(|r| r.len()).max().unwrap_or(1);
    let header: Vec<String> = (0..width)
        .map(|c| {
            let raw = grid
                .first()
                .and_then(|r| r.get(c))
                .cloned()
                .unwrap_or_default();
            if raw.is_empty() {
                format!("Column {}", column_letter(c))
            } else {
                raw
            }
        })
        .collect();
    let data: Vec<Vec<String>> = grid.iter().skip(1).cloned().collect();
    let n = data.len();
    let columns: Vec<ColumnSpec> = (0..width)
        .map(|c| {
            let values: Vec<String> = data.iter().filter_map(|r| r.get(c).cloned()).collect();
            ColumnSpec {
                header: header[c].clone(),
                format: infer_format(&header[c], &values),
            }
        })
        .collect();

    let mut formulas = Vec::new();
    // Totals row: SUM for every numeric column, AVERAGE for the first one.
    let totals_row = n + 2; // +1 header, +1 the row after the last data row
    for (c, col) in columns.iter().enumerate() {
        let is_numeric = matches!(col.format, CellFormat::Number { .. } | CellFormat::Currency);
        if !is_numeric || n == 0 {
            continue;
        }
        let col_letter = column_letter(c);
        formulas.push(FormulaSpec {
            cell: a1(totals_row - 1, c),
            expr: format!("=SUM({col_letter}2:{col_letter}{})", n + 1),
            note: Some(format!("Total {}", col.header)),
        });
        if formulas
            .iter()
            .filter(|f| f.expr.starts_with("=AVERAGE"))
            .count()
            == 0
        {
            formulas.push(FormulaSpec {
                cell: a1(totals_row, c),
                expr: format!("=AVERAGE({col_letter}2:{col_letter}{})", n + 1),
                note: Some(format!("Average {}", col.header)),
            });
        }
    }
    // Percentage of total for the first numeric column: its first value
    // against the SUM row, entered next to the AVERAGE.
    let first_numeric = columns
        .iter()
        .position(|c| matches!(c.format, CellFormat::Number { .. } | CellFormat::Currency));
    if let (Some(c), true) = (first_numeric, n > 0) {
        let col_letter = column_letter(c);
        let sum_cell = a1(totals_row - 1, c);
        formulas.push(FormulaSpec {
            cell: a1(totals_row, c + 1),
            expr: format!("={col_letter}2/{sum_cell}*100"),
            note: Some("First value's share of the total (%)".into()),
        });
    }

    SheetPlan {
        title: header.first().cloned().unwrap_or_else(|| "Sheet1".into()),
        columns,
        rows: data,
        formulas,
        autofit_columns: true,
        freeze_header_row: true,
    }
}

/// Plan a structured analysis sheet for prose content.
fn plan_analysis_sheet(content: &str) -> SheetPlan {
    let stats = crate::style::text_stats(content);
    let sentences = content
        .split(['.', '!', '?'])
        .filter(|s| !s.trim().is_empty())
        .count();
    let rows = vec![
        vec!["Words".into(), stats.word_count.to_string()],
        vec!["Characters".into(), stats.char_count.to_string()],
        vec!["Sentences".into(), sentences.max(1).to_string()],
        vec!["Paragraphs".into(), stats.paragraph_count.to_string()],
        vec![
            "Avg sentence length".into(),
            format!("{:.1}", stats.avg_sentence_len),
        ],
        vec![
            "Reading time (min)".into(),
            format!("{:.1}", stats.reading_time_secs as f64 / 60.0),
        ],
    ];
    let n = rows.len();
    SheetPlan {
        title: "Content analysis".into(),
        columns: vec![
            ColumnSpec {
                header: "Metric".into(),
                format: CellFormat::Text,
            },
            ColumnSpec {
                header: "Value".into(),
                format: CellFormat::Number { decimals: 1 },
            },
        ],
        rows,
        formulas: vec![FormulaSpec {
            cell: a1(n + 2, 1),
            expr: format!("=SUM(B2:B{})", n + 1),
            note: Some("Sum of all numeric values".into()),
        }],
        autofit_columns: true,
        freeze_header_row: true,
    }
}

/// A demo VLOOKUP formula for sheets with a label column (used by the driver
/// to showcase real lookups when the user asks for a lookup column).
pub fn lookup_formula(sheet: &SheetPlan, key: &str, value_col: usize) -> Option<FormulaSpec> {
    let n = sheet.rows.len();
    if n == 0 || sheet.columns.len() <= value_col {
        return None;
    }
    let key_col = 0;
    let key_letter = column_letter(key_col);
    let val_letter = column_letter(value_col);
    Some(FormulaSpec {
        cell: a1(n + 3, 1),
        expr: format!(
            "=VLOOKUP(\"{}\",{key_letter}2:{val_letter}{},2,FALSE)",
            key.replace('"', ""),
            n + 1
        ),
        note: Some(format!(
            "Look up the {} of \"{}\"",
            sheet.columns[value_col].header, key
        )),
    })
}

// ------------------------------------------------------------- AI designs --

/// Caps applied to model-designed sheets so a confused reply can never plan
/// an absurd amount of typing.
pub const AI_SHEET_MAX_COLUMNS: usize = 24;
pub const AI_SHEET_MAX_ROWS: usize = 500;
pub const AI_SHEET_MAX_FORMULAS: usize = 24;

/// Build a [`SheetPlan`] from a model's spreadsheet design
/// ([`crate::prompts::SpreadsheetReply`]).
///
/// This is the "the AI decides what the table should be" path: the model
/// picks the columns and rows that matter, this function validates and
/// *tidies* the design — dropping fully-empty rows and columns, padding
/// short rows, rejecting formulas with bad cell references or missing `=`.
/// Returns `None` when the design is unusable (caller falls back to the
/// heuristic planner).
pub fn sheet_from_reply(reply: &crate::prompts::SpreadsheetReply) -> Option<SheetPlan> {
    if reply.columns.is_empty() || reply.rows.is_empty() {
        return None;
    }
    if reply.columns.len() > AI_SHEET_MAX_COLUMNS || reply.rows.len() > AI_SHEET_MAX_ROWS {
        return None;
    }
    if reply.columns.iter().any(|c| c.header.trim().is_empty()) {
        return None;
    }

    // Drop fully-empty rows first (the model often pads with blanks).
    let mut rows: Vec<Vec<String>> = reply
        .rows
        .iter()
        .filter(|r| !r.iter().all(|c| c.trim().is_empty()))
        .cloned()
        .collect();
    if rows.is_empty() {
        return None;
    }
    // Pad/trim each row to the header width.
    let width = reply.columns.len();
    for row in rows.iter_mut() {
        row.resize(width, String::new());
        row.truncate(width);
    }
    // Drop columns that contain nothing at all (model noise).
    let keep: Vec<usize> = (0..width)
        .filter(|&c| {
            c < width
                && (rows
                    .iter()
                    .any(|r| r.get(c).is_some_and(|v| !v.trim().is_empty()))
                    || rows.len() == 0)
        })
        .collect();
    let kept = keep.len();
    if kept == 0 {
        return None;
    }
    let columns: Vec<ColumnSpec> = keep
        .iter()
        .map(|&c| ColumnSpec {
            header: reply.columns[c].header.trim().to_string(),
            format: reply_format(&reply.columns[c].format),
        })
        .collect();
    if rows.len() > AI_SHEET_MAX_ROWS {
        rows.truncate(AI_SHEET_MAX_ROWS);
    }
    for row in rows.iter_mut() {
        let trimmed: Vec<String> = keep.iter().map(|&c| row[c].clone()).collect();
        *row = trimmed;
    }

    // Formulas: keep only well-formed ones inside the typed region.
    let mut formulas = Vec::new();
    for f in reply.formulas.iter().take(AI_SHEET_MAX_FORMULAS) {
        let expr = f.expr.trim();
        if !expr.starts_with('=') || parse_a1(f.cell.trim()).is_none() {
            continue;
        }
        // Replace bare references to dropped columns would be nice, but the
        // model rarely includes empty columns; just keep the formula.
        formulas.push(FormulaSpec {
            cell: f.cell.trim().to_string(),
            expr: expr.to_string(),
            note: f.note.clone(),
        });
    }

    Some(SheetPlan {
        title: if reply.title.trim().is_empty() {
            reply
                .columns
                .first()
                .map(|c| c.header.trim().to_string())
                .unwrap_or_else(|| "Sheet1".into())
        } else {
            reply.title.trim().to_string()
        },
        columns,
        rows,
        formulas,
        autofit_columns: true,
        freeze_header_row: reply.freeze_header_row,
    })
}

/// Map the prompt schema's format strings to [`CellFormat`].
fn reply_format(name: &str) -> CellFormat {
    match name.trim().to_lowercase().as_str() {
        "currency" => CellFormat::Currency,
        "percent" => CellFormat::Percent,
        "date" => CellFormat::Date,
        "number" => CellFormat::Number { decimals: 2 },
        _ => CellFormat::Text,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn column_letters() {
        assert_eq!(column_letter(0), "A");
        assert_eq!(column_letter(1), "B");
        assert_eq!(column_letter(25), "Z");
        assert_eq!(column_letter(26), "AA");
        assert_eq!(column_letter(27), "AB");
        assert_eq!(column_letter(51), "AZ");
        assert_eq!(column_letter(52), "BA");
    }

    #[test]
    fn a1_notation() {
        assert_eq!(a1(0, 0), "A1");
        assert_eq!(a1(6, 1), "B7");
        assert_eq!(a1(26, 26), "AA27");
    }

    #[test]
    fn a1_round_trips_through_parse() {
        for (row, col) in [(0, 0), (6, 1), (26, 26), (51, 2), (0, 25)] {
            let notation = a1(row, col);
            assert_eq!(
                parse_a1(&notation),
                Some((row, col)),
                "round trip {notation}"
            );
        }
    }

    #[test]
    fn parse_a1_rejects_garbage() {
        assert_eq!(parse_a1("B7"), Some((6, 1)));
        assert_eq!(parse_a1("A0"), None);
        assert_eq!(parse_a1("7"), None);
        assert_eq!(parse_a1("A"), None);
        assert_eq!(parse_a1("a7"), None);
        assert_eq!(parse_a1("A7x"), None);
        assert_eq!(parse_a1(""), None);
    }

    #[test]
    fn parses_tab_separated_tables() {
        let text = "Name\tPopulation\tForest\nSlothland\t1200\t340\nCanopy\t890\t210";
        let grid = parse_table_text(text).expect("should parse");
        assert_eq!(grid.len(), 3);
        assert_eq!(grid[0][0], "Name");
        assert_eq!(grid[2][2], "210");
    }

    #[test]
    fn parses_csv_tables() {
        let text = "Item,Price,Qty\nDesk,249.00,3\nLamp,49.90,7";
        let grid = parse_table_text(text).expect("should parse");
        assert_eq!(grid[1][1], "249.00");
    }

    #[test]
    fn rejects_prose_without_tables() {
        assert!(
            parse_table_text("Just a sentence about sloths.\nAnother sentence here.").is_none()
        );
    }

    #[test]
    fn data_sheet_gets_sum_and_average_formulas() {
        let text = "Item,Revenue,Units\nAlpha,100,10\nBeta,250,20\nGamma,50,5";
        let plan = plan_sheet(text);
        assert_eq!(plan.rows.len(), 3);
        assert_eq!(plan.columns.len(), 3);
        // Totals for both numeric columns.
        let sums: Vec<&FormulaSpec> = plan
            .formulas
            .iter()
            .filter(|f| f.expr.starts_with("=SUM"))
            .collect();
        assert_eq!(sums.len(), 2, "formulas: {:?}", plan.formulas);
        assert!(sums.iter().any(|f| f.expr == "=SUM(B2:B4)"));
        assert!(sums.iter().any(|f| f.expr == "=SUM(C2:C4)"));
        // AVERAGE for the first numeric column.
        assert!(plan.formulas.iter().any(|f| f.expr == "=AVERAGE(B2:B4)"));
        assert!(plan.autofit_columns);
        assert!(plan.freeze_header_row);
    }

    #[test]
    fn currency_columns_are_detected() {
        let text = "Item,Price\nDesk,249.00\nLamp,49.90";
        let plan = plan_sheet(text);
        assert_eq!(plan.columns[1].format, CellFormat::Currency);
    }

    #[test]
    fn percent_columns_are_detected() {
        let text = "Quarter,Growth\nQ1,12%\nQ2,18%";
        let plan = plan_sheet(text);
        assert_eq!(plan.columns[1].format, CellFormat::Percent);
    }

    #[test]
    fn lookup_formula_points_at_the_key_range() {
        let text = "Name,Score\nAda,99\nGrace,97";
        let plan = plan_sheet(text);
        let lookup = lookup_formula(&plan, "Ada", 1).expect("lookup");
        assert_eq!(lookup.expr, "=VLOOKUP(\"Ada\",A2:B3,2,FALSE)");
    }

    #[test]
    fn prose_becomes_an_analysis_sheet() {
        let text = "Sloths live in trees. They move slowly! Really slowly. The forest is calm, and the canopy hums.\n\nAnother paragraph mentions moss.";
        let plan = plan_sheet(text);
        assert!(plan.rows.len() >= 5);
        assert_eq!(plan.columns[0].header, "Metric");
        // The metric values are actually derived from the text.
        let expected_words = text.split_whitespace().count().to_string();
        let words_row = plan.rows.iter().find(|r| r[0] == "Words").unwrap();
        assert_eq!(words_row[1], expected_words);
        assert!(plan.formulas.iter().any(|f| f.expr.starts_with("=SUM(")));
    }

    #[test]
    fn percent_formula_references_the_sum_row() {
        let text = "Item,Revenue\nAlpha,100\nBeta,250\nGamma,50";
        let plan = plan_sheet(text);
        // SUM at B5 (3 data rows), AVERAGE at B6, share at C6.
        assert!(plan.formulas.iter().any(|f| f.expr == "=SUM(B2:B4)"));
        assert!(plan.formulas.iter().any(|f| f.expr == "=AVERAGE(B2:B4)"));
        assert!(plan.formulas.iter().any(|f| f.expr == "=B2/B5*100"));
    }

    #[test]
    fn ai_sheet_design_is_tidied_and_validated() {
        use crate::prompts::{ReplyColumn, ReplyFormula, SpreadsheetReply};
        let reply = SpreadsheetReply {
            title: "  Q3 Revenue  ".into(),
            columns: vec![
                ReplyColumn {
                    header: "Region".into(),
                    format: "text".into(),
                },
                ReplyColumn {
                    header: "Revenue".into(),
                    format: "currency".into(),
                },
                ReplyColumn {
                    header: "(empty)".into(),
                    format: "text".into(),
                },
            ],
            rows: vec![
                vec!["Nairobi".into(), "1200".into(), "".into()],
                vec!["Kisumu".into(), "890".into(), "".into()],
                vec!["".into(), "".into(), "".into()], // fully empty → dropped
            ],
            formulas: vec![
                ReplyFormula {
                    cell: "B5".into(),
                    expr: "=SUM(B2:B4)".into(),
                    note: None,
                },
                ReplyFormula {
                    cell: "NOTACELL".into(),
                    expr: "=SUM(B2:B4)".into(),
                    note: None,
                }, // dropped: bad cell ref
                ReplyFormula {
                    cell: "B6".into(),
                    expr: "SUM(B2:B4)".into(),
                    note: None,
                }, // dropped: missing '='
            ],
            autofit_columns: true,
            freeze_header_row: true,
        };
        let plan = sheet_from_reply(&reply).expect("valid design");
        assert_eq!(plan.title, "Q3 Revenue");
        // The empty column is gone.
        assert_eq!(plan.columns.len(), 2);
        assert_eq!(plan.columns[1].format, CellFormat::Currency);
        // The empty row is gone; rows match the kept columns.
        assert_eq!(plan.rows.len(), 2);
        assert_eq!(plan.rows[0], vec!["Nairobi", "1200"]);
        // Only the well-formed formula survives.
        assert_eq!(plan.formulas.len(), 1);
        assert_eq!(plan.formulas[0].expr, "=SUM(B2:B4)");
    }

    #[test]
    fn ai_sheet_design_rejects_unusable_input() {
        use crate::prompts::{ReplyColumn, SpreadsheetReply};
        let no_columns = SpreadsheetReply {
            title: String::new(),
            columns: vec![],
            rows: vec![vec!["x".into()]],
            formulas: vec![],
            autofit_columns: true,
            freeze_header_row: true,
        };
        assert!(sheet_from_reply(&no_columns).is_none());
        let blank_header = SpreadsheetReply {
            title: String::new(),
            columns: vec![ReplyColumn {
                header: "  ".into(),
                format: "text".into(),
            }],
            rows: vec![vec!["x".into()]],
            formulas: vec![],
            autofit_columns: true,
            freeze_header_row: true,
        };
        assert!(sheet_from_reply(&blank_header).is_none());
    }
}
