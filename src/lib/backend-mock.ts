/**
 * The browser-preview backend: a complete in-browser mirror of the Tauri
 * IPC surface, used when the production web build runs outside the
 * desktop shell (public demos, quick previews, and E2E automation).
 *
 * Settings, voice profiles and session history persist to localStorage.
 * Provider completions intentionally reject so callers fall back to their
 * local pipelines — the whole product stays explorable without a desktop
 * install or an API key, and no key material ever lives in the browser.
 */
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
  SessionConfig,
  ResumePreview,
  SessionSummary,
  StartContentPayload,
  StatusEvent,
  VoiceProfile,
} from "../types";

// ------------------------------------------------------------- Utilities --

const KEY_SETTINGS = "gt.mock.settings";
const KEY_VOICES = "gt.mock.voiceProfiles";
const KEY_KEYS = "gt.mock.keys";
const KEY_HISTORY = "gt.mock.history";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be unavailable — previews degrade to in-memory only */
  }
}

const now = () => Date.now();
const uid = (prefix: string) =>
  `${prefix}-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const STOPWORDS = new Set([
  "about", "above", "after", "again", "their", "there", "these", "those",
  "through", "under", "until", "where", "which", "while", "would", "could",
  "should", "your", "yours", "every", "other", "because", "before", "between",
]);

// -------------------------------------------------------------- Event bus --

type SessionChannels = {
  status: StatusEvent;
  progress: ProgressReport;
  log: LogEvent;
  interrupted: InterruptedEvent;
  error: ErrorEvent;
};

/** One bus listener; the payload is narrowed at the call sites. */
type AnyHandler = (payload: never) => void;

const listeners: Record<keyof SessionChannels, AnyHandler[]> = {
  status: [],
  progress: [],
  log: [],
  interrupted: [],
  error: [],
};

function emit<K extends keyof SessionChannels>(
  channel: K,
  payload: SessionChannels[K],
) {
  for (const handler of [...listeners[channel]]) handler(payload as never);
}

function subscribe<K extends keyof SessionChannels>(
  channel: K,
  handler: (payload: SessionChannels[K]) => void,
): () => void {
  const cast = handler as unknown as AnyHandler;
  listeners[channel].push(cast);
  return () => {
    listeners[channel] = listeners[channel].filter((h) => h !== cast);
  };
}

// ------------------------------------------------------------- Providers --

const PRESETS: ProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    defaultBaseUrl: null,
    requiresKey: true,
    suggestedModels: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    defaultBaseUrl: null,
    requiresKey: true,
    suggestedModels: ["claude-3-5-haiku-latest", "claude-3-5-sonnet-latest"],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    defaultBaseUrl: null,
    requiresKey: true,
    suggestedModels: ["gemini-2.0-flash", "gemini-1.5-flash"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    requiresKey: true,
    suggestedModels: ["openai/gpt-4o-mini", "anthropic/claude-3.5-haiku"],
  },
  {
    id: "ollama",
    label: "Ollama (local)",
    defaultBaseUrl: "http://localhost:11434/v1",
    requiresKey: false,
    suggestedModels: ["llama3.1", "qwen2.5"],
  },
  {
    id: "lmstudio",
    label: "LM Studio (local)",
    defaultBaseUrl: "http://localhost:1234/v1",
    requiresKey: false,
    suggestedModels: ["local-model"],
  },
];

const DEFAULT_SETTINGS: AppSettings = {
  provider: null,
  theme: "dark",
  lastVoiceProfile: null,
};

// ------------------------------------------------------- Session simulator --

interface SimSession {
  id: string;
  title: string;
  config: SessionConfig;
  totalWords: number;
  wordsTyped: number;
  startedAt: number;
  /** Wall-clock when the user paused; undefined while working. */
  pausedSince?: number;
  timer: number;
  phase: "working" | "paused_by_user";
}

let sim: SimSession | null = null;

const BROWSER_NOTE =
  "Browser preview — AI provider calls run inside the desktop app.";

function wordsOf(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Active (unpaused) time so far, in ms. */
function activeMs(): number {
  if (!sim) return 0;
  const end = sim.phase === "paused_by_user" ? (sim.pausedSince ?? now()) : now();
  return Math.max(0, end - sim.startedAt);
}

function report(): ProgressReport {
  if (!sim) throw new Error("No simulated session is running.");
  const elapsed = activeMs();
  const minutes = elapsed / 60_000;
  return {
    phase: sim.phase,
    wpm: minutes > 0.02 ? Math.round(sim.wordsTyped / minutes) : 0,
    wordsTyped: sim.wordsTyped,
    totalWords: sim.totalWords,
    cellsFilled: sim.config.targetApp === "excel" ? sim.wordsTyped : 0,
    elapsedMs: elapsed,
    remainingMs: null,
    chunkIndex: sim.wordsTyped > sim.totalWords / 2 ? 1 : 0,
    totalChunks: 2,
    pass: 0,
  };
}

function log(level: LogEvent["level"], message: string) {
  emit("log", { level, message, tsMs: now() });
}

function saveHistory(status: SessionSummary["status"]) {
  if (!sim) return;
  const summary: SessionSummary = {
    id: sim.id,
    createdAtMs: now(),
    targetApp: sim.config.targetApp,
    status,
    wordsTyped: sim.wordsTyped,
    cellsFilled: sim.config.targetApp === "excel" ? sim.wordsTyped : 0,
    title: sim.title,
  };
  const history = readJson<SessionSummary[]>(KEY_HISTORY, []);
  history.unshift(summary);
  writeJson(KEY_HISTORY, history.slice(0, 24));
}

function tick() {
  if (!sim) return;
  const step =
    sim.config.speedGear === "instant_finish"
      ? sim.totalWords
      : sim.config.speedGear === "fast_forward"
        ? Math.max(6, Math.round(sim.totalWords / 40))
        : Math.max(3, Math.round(sim.totalWords / 240));
  sim.wordsTyped = Math.min(sim.totalWords, sim.wordsTyped + step);
  emit("progress", report());
  if (sim.wordsTyped >= sim.totalWords) {
    window.clearInterval(sim.timer);
    emit("status", { phase: "complete", detail: null });
    log("info", "Browser-preview session finished.");
    saveHistory("complete");
    sim = null;
  }
}

function startSim(config: SessionConfig, content: StartContentPayload): string {
  if (sim) window.clearInterval(sim.timer);
  const intervalMs = config.speedGear === "instant_finish" ? 300 : 400;
  sim = {
    id: uid("sim"),
    title: content.title || "Browser preview session",
    config,
    totalWords: Math.max(24, wordsOf(content.sourceText)),
    wordsTyped: 0,
    startedAt: now(),
    timer: 0,
    phase: "working",
  };
  emit("status", { phase: "working", detail: null });
  log("info", `Simulated session started (${config.targetApp} mode).`);
  sim.timer = window.setInterval(tick, intervalMs);
  return sim.id;
}

// ---------------------------------------------------------------- Mock API --

export const mockBackend = {
  // Settings
  getAppSettings: (): Promise<AppSettings> =>
    Promise.resolve(readJson(KEY_SETTINGS, DEFAULT_SETTINGS)),

  saveAppSettings: (settings: AppSettings): Promise<void> => {
    writeJson(KEY_SETTINGS, settings);
    return Promise.resolve();
  },

  getProviderPresets: (): Promise<ProviderPreset[]> =>
    Promise.resolve(PRESETS),

  // API keys — the preview keeps presence flags only, never real secrets.
  setApiKey: (provider: string, _key: string): Promise<void> => {
    const keys = readJson<Record<string, string>>(KEY_KEYS, {});
    keys[provider] = "preview-only";
    writeJson(KEY_KEYS, keys);
    return Promise.resolve();
  },

  hasApiKey: (provider: string): Promise<boolean> =>
    Promise.resolve(readJson<Record<string, string>>(KEY_KEYS, {})[provider] != null),

  clearApiKey: (provider: string): Promise<void> => {
    const keys = readJson<Record<string, string>>(KEY_KEYS, {});
    delete keys[provider];
    writeJson(KEY_KEYS, keys);
    return Promise.resolve();
  },

  testProviderConnection: (
    _provider: ProviderConfig,
  ): Promise<ConnectionTestResult> =>
    Promise.resolve({
      ok: false,
      latencyMs: 0,
      modelUsed: "",
      replyExcerpt: "",
      message: BROWSER_NOTE,
    }),

  // Ingestion
  readFile: (_path: string): Promise<IngestedFile> =>
    Promise.reject(
      new Error(
        "Browser preview can't read files from disk — paste or drop the text instead.",
      ),
    ),

  ingestBytes: (name: string, base64: string): Promise<IngestedFile> => {
    // Browser preview: decode whatever the dropzone read into memory.
    const bytes = (() => {
      try {
        const bin = atob(base64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
        return arr;
      } catch {
        return new Uint8Array();
      }
    })();
    const ext = name.toLowerCase().split(".").pop() ?? "";
    const isImage = ["png", "jpg", "jpeg", "webp", "gif", "bmp"].includes(ext);
    return Promise.resolve({
      name,
      kind: isImage ? "image" : ext === "pdf" ? "pdf" : "text",
      sizeBytes: bytes.length,
      text: isImage ? null : new TextDecoder().decode(bytes),
      imageBase64: isImage ? base64 : null,
      mime: isImage ? "image/png" : "text/plain",
    });
  },

  ocrImage: (_base64: string, _mime: string): Promise<string> =>
    Promise.resolve(
      "[Browser preview: the desktop app reads image text with Windows OCR " +
        "or your connected vision provider. This simulated note stands in " +
        "for the extracted text.]",
    ),

  analyzeContent: (text: string): Promise<AnalysisOutcome> => {
    const words = wordsOf(text);
    const firstSentence = text.trim().split(/(?<=[.!?])\s/)[0] ?? "";
    const counts: Record<string, number> = {};
    for (const word of text.toLowerCase().split(/[^a-z]+/)) {
      if (word.length > 4 && !STOPWORDS.has(word)) {
        counts[word] = (counts[word] ?? 0) + 1;
      }
    }
    const topTopic =
      Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "the draft";
    return Promise.resolve({
      summary: firstSentence.slice(0, 180),
      tone: words > 250 ? "measured" : "conversational",
      structure: /[#\-*]/.test(text) ? "list-like" : "flowing paragraphs",
      topic: topTopic,
      wordCount: words,
      readingTimeSecs: Math.round((words / 200) * 60),
      proposedChunks: Math.max(1, Math.ceil(words / 120)),
      planSteps: [
        "Read the whole piece and keep the key facts",
        "Tighten the opening so it starts with the point",
        "Clean the prose with the humanizer rules",
        "Structure headings, lists and takeaways",
        "Final read-aloud pass for rhythm",
      ],
      usedLocalAnalyzer: true,
    });
  },

  // Sessions (simulated)
  startSession: (config: SessionConfig, content: StartContentPayload) =>
    Promise.resolve(startSim(config, content)),

  getResumePreview: (sessionId: string): Promise<ResumePreview> =>
    Promise.resolve({
      exists: false,
      sessionId,
      title: "",
      targetApp: "word",
      wordsTyped: 0,
      cellsFilled: 0,
      chunkIndex: 0,
      totalChunks: 0,
      offsetInChunk: 0,
      pass: 0,
      updatedAtMs: 0,
    }),

  resumeSession: (sessionId: string, _mode?: "continue" | "fresh"): Promise<string> => {
    const past = readJson<SessionSummary[]>(KEY_HISTORY, []).find(
      (h) => h.id === sessionId,
    );
    return Promise.resolve(
      startSim(
        {
          targetApp: past?.targetApp ?? "word",
          humanSlips: false,
          loopMode: "stop_when_complete",
          speedGear: "fast_forward",
          voiceStyle: "casual",
          durationSecs: null,
          styleSample: null,
        },
        {
          title: past?.title ?? "Resumed draft",
          sourceText:
            "Resumed from the saved checkpoint — continuing the browser-preview " +
            "simulation with fresh words so the HUD has something to count while " +
            "you watch the progress ring fill.",
        },
      ),
    );
  },

  pauseSession: (): Promise<void> => {
    if (sim && sim.phase === "working") {
      window.clearInterval(sim.timer);
      sim.phase = "paused_by_user";
      sim.pausedSince = now();
      emit("status", { phase: "paused_by_user", detail: null });
      emit("interrupted", {
        reason: "user_pause",
        cursor: null,
        chunkIndex: 0,
        cell: null,
        remainingMs: null,
      });
    }
    return Promise.resolve();
  },

  resumeSessionInput: (): Promise<void> => {
    if (sim && sim.phase === "paused_by_user") {
      // Fold the paused time into the start so WPM stays honest.
      sim.startedAt += now() - (sim.pausedSince ?? now());
      sim.pausedSince = undefined;
      sim.phase = "working";
      sim.timer = window.setInterval(tick, 400);
      emit("status", { phase: "working", detail: null });
      log("info", "Continuing where we froze.");
    }
    return Promise.resolve();
  },

  stopSession: (): Promise<void> => {
    if (sim) {
      window.clearInterval(sim.timer);
      emit("status", { phase: "stopped", detail: null });
      saveHistory("stopped");
      sim = null;
    }
    return Promise.resolve();
  },

  updateSessionInstruction: (instruction: string): Promise<void> => {
    log("info", `Instruction queued: “${instruction}”`);
    return Promise.resolve();
  },

  getSessionHistory: (): Promise<SessionSummary[]> =>
    Promise.resolve(readJson<SessionSummary[]>(KEY_HISTORY, [])),

  // Voice profiles
  saveVoiceProfile: (name: string, sample: string): Promise<void> => {
    const profiles = readJson<VoiceProfile[]>(KEY_VOICES, []).filter(
      (p) => p.name !== name,
    );
    profiles.unshift({ name, sample });
    writeJson(KEY_VOICES, profiles.slice(0, 24));
    return Promise.resolve();
  },

  listVoiceProfiles: (): Promise<VoiceProfile[]> =>
    Promise.resolve(readJson<VoiceProfile[]>(KEY_VOICES, [])),

  deleteVoiceProfile: (name: string): Promise<void> => {
    writeJson(
      KEY_VOICES,
      readJson<VoiceProfile[]>(KEY_VOICES, []).filter((p) => p.name !== name),
    );
    return Promise.resolve();
  },

  // Windowing — the React shell still morphs between window and HUD.
  enterHudMode: (): Promise<void> => Promise.resolve(),
  exitHudMode: (): Promise<void> => Promise.resolve(),

  // Generic completion: reject so callers use their local pipelines.
  completeText: (
    _provider: ProviderConfig,
    _systemPrompt: string,
    _userPrompt: string,
    _role: ProviderRole,
    _maxTokens?: number,
  ): Promise<string> => Promise.reject(new Error(BROWSER_NOTE)),

  // Events
  listenToSessionEvents: (handlers: {
    onStatus?: (event: StatusEvent) => void;
    onProgress?: (report: ProgressReport) => void;
    onLog?: (event: LogEvent) => void;
    onInterrupted?: (event: InterruptedEvent) => void;
    onError?: (event: ErrorEvent) => void;
  }): Promise<() => void> => {
    const unsubs: Array<() => void> = [];
    if (handlers.onStatus) unsubs.push(subscribe("status", handlers.onStatus));
    if (handlers.onProgress)
      unsubs.push(subscribe("progress", handlers.onProgress));
    if (handlers.onLog) unsubs.push(subscribe("log", handlers.onLog));
    if (handlers.onInterrupted)
      unsubs.push(subscribe("interrupted", handlers.onInterrupted));
    if (handlers.onError) unsubs.push(subscribe("error", handlers.onError));
    return Promise.resolve(() => unsubs.forEach((u) => u()));
  },
};
