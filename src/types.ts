/**
 * TypeScript mirrors of the Rust IPC types (serde camelCase on the wire).
 * Keep the union members in sync with `ghosttype-core` / the Tauri commands.
 */

export type TargetApp = "word" | "excel" | "powerpoint";
export type LoopMode =
  | "stop_when_complete"
  | "repeat_until_timer"
  | "endless_refine";
export type SpeedGear = "cinematic" | "fast_forward" | "instant_finish";
export type VoiceStyle =
  | "casual"
  | "academic"
  | "punchy"
  | "storyteller"
  | "style_clone";

export type SessionPhase =
  | "idle"
  | "analyzing"
  | "awaiting_confirmation"
  | "working"
  | "thinking"
  | "paused_by_user"
  | "complete"
  | "stopped"
  | "failed";

export type InterruptReason =
  | "mouse_moved"
  | "mouse_clicked"
  | "key_pressed"
  | "scrolled"
  | "emergency_hotkey"
  | "double_tap"
  | "user_pause";

export interface SessionConfig {
  targetApp: TargetApp;
  loopMode: LoopMode;
  speedGear: SpeedGear;
  voiceStyle: VoiceStyle;
  durationSecs: number | null;
  styleSample: string | null;
  /**
   * Occasional human slip-ups (typed wrong, corrected live with backspaces).
   * Off by default — flawless typing unless deliberately switched on.
   */
  humanSlips: boolean;
}

export interface AnalysisOutcome {
  summary: string;
  tone: string;
  structure: string;
  topic: string;
  wordCount: number;
  readingTimeSecs: number;
  proposedChunks: number;
  planSteps: string[];
  usedLocalAnalyzer: boolean;
}

export interface ProgressReport {
  phase: SessionPhase;
  wpm: number;
  wordsTyped: number;
  totalWords: number;
  cellsFilled: number;
  elapsedMs: number;
  remainingMs: number | null;
  chunkIndex: number;
  totalChunks: number;
  pass: number;
}

export interface StatusEvent {
  phase: SessionPhase;
  detail: string | null;
}

export type LogLevel = "info" | "warn" | "error";

export interface LogEvent {
  level: LogLevel;
  message: string;
  tsMs: number;
}

export interface InterruptedEvent {
  reason: InterruptReason;
  cursor: [number, number] | null;
  chunkIndex: number;
  cell: string | null;
  remainingMs: number | null;
}

export interface ErrorEvent {
  message: string;
  recoverable: boolean;
  tag: string | null;
}

export interface SessionSummary {
  id: string;
  createdAtMs: number;
  targetApp: TargetApp;
  status: SessionPhase;
  wordsTyped: number;
  cellsFilled: number;
  title: string;
}

export type ProviderId =
  | "openai"
  | "anthropic"
  | "gemini"
  | "openrouter"
  | "ollama"
  | "lmstudio"
  | "custom";

export type ProviderRole = "analysis" | "humanizer" | "ocr" | "spreadsheet";

export interface ModelRoles {
  analysis: string;
  humanizer: string;
  ocr: string;
  spreadsheet: string;
  fallback: string | null;
}

export interface ProviderConfig {
  id: ProviderId;
  baseUrl: string | null;
  models: ModelRoles;
  temperature: number;
}

export interface AppSettings {
  provider: ProviderConfig | null;
  theme: string;
  lastVoiceProfile: string | null;
  /** Occasional human slip-ups during live typing (null = default false). */
  typingSlips?: boolean | null;
  /** Window behavior when a session ends: "hud" | "window". */
  afterSessionEnd?: string | null;
}

/** What a stopped session would continue with (shown before resuming). */
export interface ResumePreview {
  exists: boolean;
  sessionId: string;
  title: string;
  targetApp: TargetApp;
  wordsTyped: number;
  cellsFilled: number;
  chunkIndex: number;
  totalChunks: number;
  offsetInChunk: number;
  pass: number;
  updatedAtMs: number;
}

export interface ProviderPreset {
  id: ProviderId;
  label: string;
  defaultBaseUrl: string | null;
  requiresKey: boolean;
  suggestedModels: string[];
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  modelUsed: string;
  replyExcerpt: string;
  message: string;
}

export type IngestedKind = "text" | "pdf" | "image";

export interface IngestedFile {
  name: string;
  kind: IngestedKind;
  sizeBytes: number;
  text: string | null;
  imageBase64: string | null;
  mime: string | null;
}

export interface VoiceProfile {
  name: string;
  sample: string;
}

export interface StartContentPayload {
  title: string;
  sourceText: string;
}

/** Human-readable labels for the setup chips. */
export const TARGET_APP_OPTIONS: Array<{
  value: TargetApp;
  label: string;
}> = [
  { value: "word", label: "Microsoft Word" },
  { value: "excel", label: "Microsoft Excel" },
  { value: "powerpoint", label: "Microsoft PowerPoint" },
];

export const DURATION_OPTIONS: Array<{
  value: number | null;
  label: string;
}> = [
  { value: 15 * 60, label: "15 minutes" },
  { value: 60 * 60, label: "1 hour" },
  { value: 3 * 60 * 60, label: "3 hours" },
  { value: null, label: "Until finished" },
];

export const LOOP_MODE_OPTIONS: Array<{ value: LoopMode; label: string; hint: string }> = [
  {
    value: "stop_when_complete",
    label: "Stop when complete",
    hint: "Finish the draft/cells once, then stop.",
  },
  {
    value: "repeat_until_timer",
    label: "Repeat until timer",
    hint: "Delete the work and repeat it from the start until time runs out.",
  },
  {
    value: "endless_refine",
    label: "Endless refine",
    hint: "Keep rewriting, deleting and improving the draft until time runs out.",
  },
];

export const SPEED_GEAR_OPTIONS: Array<{ value: SpeedGear; label: string; hint: string }> = [
  { value: "cinematic", label: "Cinematic", hint: "Real-time human pace, 50–80 WPM." },
  { value: "fast_forward", label: "Fast-forward", hint: "Accelerated live streaming, ~5×." },
  { value: "instant_finish", label: "Instant finish", hint: "Write the remaining text directly." },
];

export const VOICE_STYLE_OPTIONS: Array<{ value: VoiceStyle; label: string }> = [
  { value: "casual", label: "Casual" },
  { value: "academic", label: "Academic" },
  { value: "punchy", label: "Punchy" },
  { value: "storyteller", label: "Storyteller" },
  { value: "style_clone", label: "Style clone" },
];
