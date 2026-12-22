//! GhostType Core — the pure-logic engine behind GhostType Studio.
//!
//! This crate contains everything that can be reasoned about and unit-tested
//! without a GUI or a display server:
//!
//! * [`types`] — shared session/configuration types,
//! * [`rng`] — a small deterministic PRNG (no external deps, seedable tests),
//! * [`chunking`] — the large-document engine: overlapping semantic chunks,
//! * [`cadence`] — human typing cadence planning (bursts, pauses, self-corrections),
//! * [`format`] — markdown → native formatting plans (headings, bullets, slides),
//! * [`mousepath`] — natural mouse motion planning (bezier arcs + easing),
//! * [`style`] — voice styles, style fingerprints and the local humanizer fallback,
//! * [`session`] — loop-mode/timer decision logic for session choreography,
//! * [`checkpoints`] — interrupt-safe checkpoint snapshots,
//! * [`store`] — local SQLite persistence (sessions, checkpoints, settings),
//! * [`excel`] — spreadsheet planning: values, formulas, clean layout,
//! * [`word_plan`] — document plans and per-target keyboard shortcut maps,
//! * [`providers`] — the pluggable BYO-key AI provider adapter layer.
//!
//! The Tauri shell (`ghosttype-studio`) wires these modules to real OS input.

pub mod cadence;
pub mod checkpoints;
pub mod chunking;
pub mod excel;
pub mod format;
pub mod mousepath;
pub mod prompts;
pub mod providers;
pub mod rng;
pub mod session;
pub mod store;
pub mod style;
pub mod types;
pub mod word_plan;
