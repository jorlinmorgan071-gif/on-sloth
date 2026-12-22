import { create } from "zustand";
import type {
  AnalysisOutcome,
  InterruptedEvent,
  LogEvent,
  ProgressReport,
  SessionConfig,
  SessionPhase,
  StartContentPayload,
  TargetApp,
} from "../types";

/** Live typing telemetry kept for the HUD sparkline. */
const WPM_HISTORY_CAP = 80;
const LOG_CAP = 60;

export interface SessionState {
  /** The user-confirmed setup (bound to the setup chips in chat). */
  config: SessionConfig;
  /** The current source content waiting to be typed. */
  content: StartContentPayload | null;
  analysis: AnalysisOutcome | null;
  phase: SessionPhase;
  progress: ProgressReport | null;
  lastInterrupted: InterruptedEvent | null;
  logs: LogEvent[];
  wpmHistory: number[];
  activeSessionId: string | null;
  /** True while a session is running (working / thinking / paused). */
  running: boolean;

  // Setup-chip setters
  setTarget: (app: TargetApp) => void;
  setDuration: (seconds: number | null) => void;
  setLoopMode: (mode: SessionConfig["loopMode"]) => void;
  setSpeedGear: (gear: SessionConfig["speedGear"]) => void;
  setVoiceStyle: (style: SessionConfig["voiceStyle"]) => void;
  setStyleSample: (sample: string | null) => void;

  setContent: (content: StartContentPayload | null) => void;
  setAnalysis: (analysis: AnalysisOutcome | null) => void;
  setActiveSession: (id: string | null) => void;

  // Live event ingestion
  applyStatus: (phase: SessionPhase, detail: string | null) => void;
  applyProgress: (report: ProgressReport) => void;
  applyLog: (event: LogEvent) => void;
  applyInterrupted: (event: InterruptedEvent) => void;

  /** Back to a clean slate (new session). */
  resetSession: () => void;
}

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  targetApp: "word",
  loopMode: "stop_when_complete",
  speedGear: "cinematic",
  voiceStyle: "casual",
  durationSecs: 3600,
  styleSample: null,
  humanSlips: false,
};

/** Phases in which the automation owns the input stream. */
export function isLivePhase(phase: SessionPhase): boolean {
  return phase === "working" || phase === "thinking" || phase === "paused_by_user";
}

/** The setup is complete when a voice-specific sample exists when needed. */
export function isSetupComplete(
  config: SessionConfig,
  content: StartContentPayload | null,
): boolean {
  if (!content || content.sourceText.trim().length === 0) return false;
  if (config.voiceStyle === "style_clone") {
    return (config.styleSample ?? "").trim().length >= 40;
  }
  return true;
}

export const useSessionStore = create<SessionState>((set) => ({
  config: DEFAULT_SESSION_CONFIG,
  content: null,
  analysis: null,
  phase: "idle",
  progress: null,
  lastInterrupted: null,
  logs: [],
  wpmHistory: [],
  activeSessionId: null,
  running: false,

  setTarget: (targetApp) =>
    set((state) => ({ config: { ...state.config, targetApp } })),
  setDuration: (durationSecs) =>
    set((state) => ({ config: { ...state.config, durationSecs } })),
  setLoopMode: (loopMode) =>
    set((state) => ({ config: { ...state.config, loopMode } })),
  setSpeedGear: (speedGear) =>
    set((state) => ({ config: { ...state.config, speedGear } })),
  setVoiceStyle: (voiceStyle) =>
    set((state) => ({ config: { ...state.config, voiceStyle } })),
  setStyleSample: (styleSample) =>
    set((state) => ({ config: { ...state.config, styleSample } })),

  setContent: (content) => set({ content }),
  setAnalysis: (analysis) => set({ analysis }),
  setActiveSession: (activeSessionId) => set({ activeSessionId }),

  applyStatus: (phase, detail) =>
    set((state) => ({
      phase,
      running: isLivePhase(phase),
      logs:
        detail && phase === "paused_by_user"
          ? [...state.logs, {
              level: "warn" as const,
              message: detail,
              tsMs: Date.now(),
            }]
          : state.logs,
    })),

  applyProgress: (report) =>
    set((state) => {
      const history = [...state.wpmHistory, report.wpm].slice(-WPM_HISTORY_CAP);
      return {
        progress: report,
        phase: report.phase,
        running: isLivePhase(report.phase),
        wpmHistory: history,
      };
    }),

  applyLog: (event) =>
    set((state) => ({ logs: [...state.logs, event].slice(-LOG_CAP) })),

  applyInterrupted: (event) => set({ lastInterrupted: event }),

  resetSession: () =>
    set({
      config: DEFAULT_SESSION_CONFIG,
      content: null,
      analysis: null,
      phase: "idle",
      progress: null,
      lastInterrupted: null,
      wpmHistory: [],
      activeSessionId: null,
      running: false,
    }),
}));
