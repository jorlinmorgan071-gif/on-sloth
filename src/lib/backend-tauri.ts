/**
 * The typed Tauri bridge: one wrapper per IPC command plus the live session
 * event subscriptions. Every backend call funnels through here so the rest of
 * the app stays free of `invoke` strings.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AnalysisOutcome,
  AppSettings,
  ConnectionTestResult,
  ErrorEvent,
  IngestedFile,
  InterruptedEvent,
  LogEvent,
  ProgressReport,
  ProviderConfig,
  ProviderPreset,
  ProviderRole,
  ResumePreview,
  SessionConfig,
  SessionSummary,
  StartContentPayload,
  StatusEvent,
  VoiceProfile,
} from "../types";

// ---------------------------------------------------------------- Settings --

export const getAppSettings = (): Promise<AppSettings> =>
  invoke("get_app_settings");

export const saveAppSettings = (settings: AppSettings): Promise<void> =>
  invoke("save_app_settings", { settings });

export const getProviderPresets = (): Promise<ProviderPreset[]> =>
  invoke("get_provider_presets");

// -------------------------------------------------------------- API keys ---

export const setApiKey = (provider: string, key: string): Promise<void> =>
  invoke("set_api_key", { provider, key });

export const hasApiKey = (provider: string): Promise<boolean> =>
  invoke("has_api_key", { provider });

export const clearApiKey = (provider: string): Promise<void> =>
  invoke("clear_api_key", { provider });

export const testProviderConnection = (
  provider: ProviderConfig,
): Promise<ConnectionTestResult> =>
  invoke("test_provider_connection", { provider });

// ------------------------------------------------------------- Ingestion ---

export const readFile = (path: string): Promise<IngestedFile> =>
  invoke("read_file", { path });

export const ingestBytes = (name: string, base64: string): Promise<IngestedFile> =>
  invoke("ingest_bytes", { name, base64Data: base64 });

export const ocrImage = (base64: string, mime: string): Promise<string> =>
  invoke("ocr_image", { base64, mime });

export const analyzeContent = (text: string): Promise<AnalysisOutcome> =>
  invoke("analyze_content", { text });

// ------------------------------------------------------------ Completions ---

/**
 * Generic provider completion for the Document Studio and custom user
 * actions: the frontend owns the prompt, the backend owns the key and the
 * HTTP call.
 */
export const completeText = (
  provider: ProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  role: ProviderRole,
  maxTokens?: number,
): Promise<string> =>
  invoke("complete_text", {
    provider,
    systemPrompt,
    userPrompt,
    role,
    maxTokens: maxTokens ?? 4096,
  });

// -------------------------------------------------------------- Sessions ---

export const startSession = (
  config: SessionConfig,
  content: StartContentPayload,
): Promise<string> => invoke("start_session", { config, content });

export const resumeSession = (
  sessionId: string,
  mode?: "continue" | "fresh",
): Promise<string> => invoke("resume_session", { sessionId, mode });

export const getResumePreview = (sessionId: string): Promise<ResumePreview> =>
  invoke("get_resume_preview", { sessionId });

export const pauseSession = (): Promise<void> => invoke("pause_session");

export const resumeSessionInput = (): Promise<void> =>
  invoke("resume_session_input");

export const stopSession = (): Promise<void> => invoke("stop_session");

export const updateSessionInstruction = (instruction: string): Promise<void> =>
  invoke("update_session_instruction", { instruction });

export const getSessionHistory = (): Promise<SessionSummary[]> =>
  invoke("get_session_history");

// --------------------------------------------------------- Voice profiles ---

export const saveVoiceProfile = (name: string, sample: string): Promise<void> =>
  invoke("save_voice_profile", { name, sample });

export const listVoiceProfiles = (): Promise<VoiceProfile[]> =>
  invoke("list_voice_profiles");

export const deleteVoiceProfile = (name: string): Promise<void> =>
  invoke("delete_voice_profile", { name });

// -------------------------------------------------------------- Windowing ---

export const enterHudMode = (): Promise<void> => invoke("enter_hud_mode");

export const exitHudMode = (): Promise<void> => invoke("exit_hud_mode");

// ----------------------------------------------------------------- Events ---

export interface SessionEventListeners {
  unlisten: Array<() => void>;
}

/** Subscribe to all `session://*` channels. Returns an unlisten-all function. */
export async function listenToSessionEvents(handlers: {
  onStatus?: (event: StatusEvent) => void;
  onProgress?: (report: ProgressReport) => void;
  onLog?: (event: LogEvent) => void;
  onInterrupted?: (event: InterruptedEvent) => void;
  onError?: (event: ErrorEvent) => void;
}): Promise<() => void> {
  const unlisteners: UnlistenFn[] = [];
  if (handlers.onStatus) {
    unlisteners.push(await listen<StatusEvent>("session://status", (e) => handlers.onStatus!(e.payload)));
  }
  if (handlers.onProgress) {
    unlisteners.push(
      await listen<ProgressReport>("session://progress", (e) => handlers.onProgress!(e.payload)),
    );
  }
  if (handlers.onLog) {
    unlisteners.push(await listen<LogEvent>("session://log", (e) => handlers.onLog!(e.payload)));
  }
  if (handlers.onInterrupted) {
    unlisteners.push(
      await listen<InterruptedEvent>("session://interrupted", (e) => handlers.onInterrupted!(e.payload)),
    );
  }
  if (handlers.onError) {
    unlisteners.push(await listen<ErrorEvent>("session://error", (e) => handlers.onError!(e.payload)));
  }
  return () => unlisteners.forEach((u) => u());
}
