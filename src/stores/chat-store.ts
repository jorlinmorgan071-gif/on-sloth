import { create } from "zustand";
import type { AnalysisOutcome, IngestedKind, LogLevel } from "../types";

export type ChatRole = "user" | "assistant";

export type ChatMessageKind =
  | "text"
  | "analysis"
  | "setup"
  | "file"
  | "log"
  | "error";

export interface ChatMessage {
  id: string;
  role: ChatRole;
  kind: ChatMessageKind;
  tsMs: number;
  /** Plain text content (text/log/error kinds). */
  text?: string;
  /** Severity for log messages. */
  level?: LogLevel;
  /** Attached analysis (analysis kind). */
  analysis?: AnalysisOutcome;
  /** Dropped-file metadata (file kind). */
  file?: { name: string; kind: IngestedKind; sizeBytes: number };
}

export interface ChatState {
  messages: ChatMessage[];
  /** True while the analysis spinner runs. */
  analyzing: boolean;
  /** The composer draft — kept in the store so switching views keeps it. */
  draft: string;
  setDraft: (text: string) => void;

  push: (message: Omit<ChatMessage, "id" | "tsMs">) => string;
  addUserText: (text: string) => string;
  addAnalysis: (analysis: AnalysisOutcome) => string;
  addSetup: () => string;
  addFile: (file: { name: string; kind: IngestedKind; sizeBytes: number }) => string;
  addLog: (level: LogLevel, message: string) => string;
  addError: (message: string) => string;
  setAnalyzing: (analyzing: boolean) => void;
  clear: () => void;
}

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const useChatStore = create<ChatState>()((set, get) => ({
  messages: [],
  analyzing: false,
  draft: "",

  push: (message) => {
    const id = makeId();
    set((state) => ({
      messages: [...state.messages, { ...message, id, tsMs: Date.now() }],
    }));
    return id;
  },

  addUserText: (text) => {
    const trimmed = text.trim();
    if (!trimmed) return "";
    return get().push({ role: "user", kind: "text", text: trimmed });
  },

  addAnalysis: (analysis) =>
    get().push({ role: "assistant", kind: "analysis", analysis }),

  addSetup: () => get().push({ role: "assistant", kind: "setup" }),

  addFile: (file) => get().push({ role: "user", kind: "file", file }),

  addLog: (level, message) =>
    get().push({ role: "assistant", kind: "log", text: message, level }),

  addError: (message) =>
    get().push({ role: "assistant", kind: "error", text: message }),

  setAnalyzing: (analyzing) => set({ analyzing }),
  setDraft: (text) => set({ draft: text }),

  clear: () => set({ messages: [], analyzing: false }),
}));
