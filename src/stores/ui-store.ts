/**
 * Runtime UI state (never persisted): whether the shell shows the full
 * window or the floating HUD, plus the shared session launcher used by
 * both the chat flow and the Studio's "type it live" buttons.
 */
import { create } from "zustand";
import type { StartContentPayload, TargetApp } from "../types";
import * as backend from "../lib/backend";
import { playSound } from "../lib/sounds";
import { remainingWordsToday } from "../lib/usage";
import { useChatStore } from "./chat-store";
import { useSessionStore } from "./session-store";
import { useSettingsStore } from "./settings-store";

export type WindowMode = "window" | "hud";

interface UiState {
  windowMode: WindowMode;
  setWindowMode: (mode: WindowMode) => void;
}

export const useUiStore = create<UiState>((set) => ({
  windowMode: "window",
  setWindowMode: (windowMode) => set({ windowMode }),
}));

export async function enterHud(): Promise<void> {
  useUiStore.getState().setWindowMode("hud");
  await backend.enterHudMode().catch(() => {
    /* window morphing is cosmetic; the session continues regardless */
  });
}

export async function expandWindow(): Promise<void> {
  useUiStore.getState().setWindowMode("window");
  await backend.exitHudMode().catch(() => {
    /* ignore */
  });
}

/**
 * Launch a live typing session for already-prepared content (used by the
 * Studio's "type it live" buttons). Enforces the daily word budget with a
 * clear chat error instead of silently starting.
 */
export async function launchSession(
  content: StartContentPayload,
  targetApp: TargetApp,
): Promise<boolean> {
  const session = useSessionStore.getState();
  const chat = useChatStore.getState();

  const contentWords = content.sourceText.trim().split(/\s+/).filter(Boolean).length;
  if (remainingWordsToday() < contentWords) {
    chat.addError(
      `Daily word budget reached (${remainingWordsToday()} left, this session needs ${contentWords}). Raise it in Settings → Workspace.`,
    );
    return false;
  }

  const { typingSlips } = useSettingsStore.getState().settings;
  const config = {
    ...session.config,
    targetApp,
    // A typed document is one clean pass; refinement loops belong to the
    // full chat flow.
    loopMode: "stop_when_complete" as const,
    // Settings own the "human slip-ups" preference (off by default).
    humanSlips: typingSlips ?? false,
  };

  try {
    const sessionId = await backend.startSession(config, content);
    session.setActiveSession(sessionId);
    session.setContent(content);
    chat.addLog(
      "info",
      `Session started (${targetApp === "word" ? "Word" : targetApp === "excel" ? "Excel" : "PowerPoint"} mode) — I'm heading over to the document now.`,
    );
    playSound("session-start");
    await enterHud();
    return true;
  } catch (error) {
    chat.addError(
      error instanceof Error ? error.message : "The session could not start.",
    );
    return false;
  }
}
