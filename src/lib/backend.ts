/**
 * The backend facade — one typed surface for the whole app.
 *
 * Inside the Tauri desktop shell every call goes through the real IPC
 * bridge (`backend-tauri`); in a plain browser the same calls resolve
 * against the in-browser preview (`backend-mock`) so the production web
 * build — demos and E2E automation included — stays fully operable.
 *
 * Consumers import from here only; the router picks the implementation
 * once at module load.
 */
import * as tauri from "./backend-tauri";
import { mockBackend } from "./backend-mock";
import { bumpAiCall } from "./usage";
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

/** True when the app runs outside the Tauri desktop shell. */
export const IS_BROWSER_PREVIEW =
  typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window);

const impl = IS_BROWSER_PREVIEW ? mockBackend : tauri;

// ---------------------------------------------------------------- Settings --

export const getAppSettings = (): Promise<AppSettings> =>
  impl.getAppSettings();

export const saveAppSettings = (settings: AppSettings): Promise<void> =>
  impl.saveAppSettings(settings);

export const getProviderPresets = (): Promise<ProviderPreset[]> =>
  impl.getProviderPresets();

// -------------------------------------------------------------- API keys ---

export const setApiKey = (provider: string, key: string): Promise<void> =>
  impl.setApiKey(provider, key);

export const hasApiKey = (provider: string): Promise<boolean> =>
  impl.hasApiKey(provider);

export const clearApiKey = (provider: string): Promise<void> =>
  impl.clearApiKey(provider);

export const testProviderConnection = (
  provider: ProviderConfig,
): Promise<ConnectionTestResult> => impl.testProviderConnection(provider);

// ------------------------------------------------------------- Ingestion ---

export const readFile = (path: string): Promise<IngestedFile> =>
  impl.readFile(path);

export const ingestBytes = (name: string, base64: string): Promise<IngestedFile> =>
  impl.ingestBytes(name, base64);

export const ocrImage = (base64: string, mime: string): Promise<string> =>
  impl.ocrImage(base64, mime);

export const analyzeContent = (text: string): Promise<AnalysisOutcome> =>
  impl.analyzeContent(text);

// ------------------------------------------------------------ Completions ---

export const completeText = (
  provider: ProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  role: ProviderRole,
  maxTokens?: number,
): Promise<string> => {
  // Guardrail: one daily counter for every AI provider request; callers
  // fall back to their local pipelines when the budget is spent.
  if (impl === tauri && !bumpAiCall()) {
    return Promise.reject(
      new Error(
        "Daily AI budget reached — local rules still work. Raise the budget in Settings → Workspace.",
      ),
    );
  }
  return impl.completeText(provider, systemPrompt, userPrompt, role, maxTokens);
};

// -------------------------------------------------------------- Sessions ---

export const startSession = (
  config: SessionConfig,
  content: StartContentPayload,
): Promise<string> => impl.startSession(config, content);

export const resumeSession = (
  sessionId: string,
  mode?: "continue" | "fresh",
): Promise<string> => impl.resumeSession(sessionId, mode);

export const getResumePreview = (sessionId: string): Promise<ResumePreview> =>
  impl.getResumePreview(sessionId);

export const pauseSession = (): Promise<void> => impl.pauseSession();

export const resumeSessionInput = (): Promise<void> =>
  impl.resumeSessionInput();

export const stopSession = (): Promise<void> => impl.stopSession();

export const updateSessionInstruction = (instruction: string): Promise<void> =>
  impl.updateSessionInstruction(instruction);

export const getSessionHistory = (): Promise<SessionSummary[]> =>
  impl.getSessionHistory();

// --------------------------------------------------------- Voice profiles ---

export const saveVoiceProfile = (name: string, sample: string): Promise<void> =>
  impl.saveVoiceProfile(name, sample);

export const listVoiceProfiles = (): Promise<VoiceProfile[]> =>
  impl.listVoiceProfiles();

export const deleteVoiceProfile = (name: string): Promise<void> =>
  impl.deleteVoiceProfile(name);

// -------------------------------------------------------------- Windowing ---

export const enterHudMode = (): Promise<void> => impl.enterHudMode();

export const exitHudMode = (): Promise<void> => impl.exitHudMode();

// ----------------------------------------------------------------- Events ---

/** Subscribe to all `session://*` channels. Returns an unlisten-all function. */
export function listenToSessionEvents(handlers: {
  onStatus?: (event: StatusEvent) => void;
  onProgress?: (report: ProgressReport) => void;
  onLog?: (event: LogEvent) => void;
  onInterrupted?: (event: InterruptedEvent) => void;
  onError?: (event: ErrorEvent) => void;
}): Promise<() => void> {
  return impl.listenToSessionEvents(handlers);
}
