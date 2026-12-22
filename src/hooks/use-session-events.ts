/**
 * Wires the backend's live `session://*` events into the stores, and routes
 * interrupts/logs into the chat transcript so the conversation reflects
 * what happened on the desktop.
 */
import { useEffect } from "react";
import * as backend from "../lib/backend";
import { playSound } from "../lib/sounds";
import { bumpWords } from "../lib/usage";
import { useChatStore } from "../stores/chat-store";
import { useSettingsStore } from "../stores/settings-store";
import { useSessionStore } from "../stores/session-store";
import { useToastStore } from "../stores/toast-store";
import { expandWindow, useUiStore } from "../stores/ui-store";
import type { InterruptReason } from "../types";

const INTERRUPT_LABELS: Record<InterruptReason, string> = {
  mouse_moved: "you moved the mouse",
  mouse_clicked: "you clicked",
  key_pressed: "you pressed a key",
  scrolled: "you scrolled",
  emergency_hotkey: "the emergency hotkey fired",
  double_tap: "you double-tapped to stop",
  user_pause: "you pressed pause",
};

function describeInterrupt(reason: InterruptReason): string {
  return INTERRUPT_LABELS[reason] ?? "you took control";
}

export function useSessionEvents() {
  useEffect(() => {
    let interruptedAnnounced = false;

    const unlisten = backend.listenToSessionEvents({
      onStatus: (event) => {
        useSessionStore.getState().applyStatus(event.phase, event.detail);
        if (event.phase === "complete") {
          // Guardrail: count what the typer actually wrote today.
          const typed = useSessionStore.getState().progress?.wordsTyped ?? 0;
          const allowed = bumpWords(typed);
          if (allowed < typed) {
            useChatStore.getState().addLog(
              "warn",
              `Daily word budget reached — ${typed - allowed} words were not written. Raise it in Settings → Workspace.`,
            );
          }
          useChatStore
            .getState()
            .addLog("info", "Session complete — the draft is in your document.");
          playSound("session-complete");
          // Respect the user's window preference: by default the app STAYS
          // as the floating pill so the finished document stays visible —
          // it no longer pops over the work.
          const wantsWindow =
            useSettingsStore.getState().settings.afterSessionEnd === "window";
          if (wantsWindow && useUiStore.getState().windowMode === "hud") {
            void expandWindow();
          }
        }
        if (event.phase === "paused_by_user") {
          playSound("session-paused");
        }
        if (event.phase === "stopped") {
          // A stopped session surfaces with sound + toast, but the window
          // NEVER pops back over the document — the whole point of stopping
          // is to see the work. Resume from the pill; expand explicitly.
          playSound("session-paused");
          const detail = event.detail ?? "Progress is checkpointed.";
          useToastStore
            .getState()
            .push(`Session stopped — ${detail}`, "info", "toast-info");
          useChatStore.getState().addLog("info", `Session stopped. ${detail}`);
        }
        if (event.phase === "failed" && event.detail) {
          useChatStore.getState().addError(event.detail);
        }
      },
      onProgress: (report) => {
        useSessionStore.getState().applyProgress(report);
      },
      onLog: (event) => {
        useSessionStore.getState().applyLog(event);
        if (event.level === "error" || event.level === "warn") {
          useChatStore.getState().addLog(event.level, event.message);
        }
      },
      onInterrupted: (event) => {
        useSessionStore.getState().applyInterrupted(event);
        if (!interruptedAnnounced) {
          interruptedAnnounced = true;
          useChatStore.getState().addLog(
            "warn",
            `Froze instantly — ${describeInterrupt(event.reason)}. Everything is checkpointed; resume when you're ready.`,
          );
        }
      },
      onError: (event) => {
        useChatStore.getState().addError(event.message);
      },
    });

    // Reset the one-shot interrupt notice whenever the session resumes.
    const unsubscribe = useSessionStore.subscribe((state, prev) => {
      if (prev.phase === "paused_by_user" && state.phase !== "paused_by_user") {
        interruptedAnnounced = false;
      }
    });

    return () => {
      void unlisten.then((fn) => fn());
      unsubscribe();
    };
  }, []);
}
