/**
 * GhostType Studio — application shell.
 *
 * Two seamless states:
 *  • Setup Mode (full window): sidebar + chat-first workspace + settings.
 *  • Active Mode (floating HUD): the window morphs into a compact
 *    always-on-top pill the moment a live session begins.
 */
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { TooltipProvider } from "@radix-ui/react-tooltip";
import * as backend from "./lib/backend";
import { useSessionEvents } from "./hooks/use-session-events";
import { useChatStore } from "./stores/chat-store";
import { useSessionStore } from "./stores/session-store";
import { useSettingsStore } from "./stores/settings-store";
import { AppSidebar } from "./components/sidebar/app-sidebar";
import { ChatPanel } from "./components/chat/chat-panel";
import { SettingsDrawer } from "./components/settings/settings-drawer";
import { HudBar } from "./components/hud/hud-bar";

type WindowMode = "window" | "hud";

export default function App() {
  const [mode, setMode] = useState<WindowMode>("window");
  const [collapsed, setCollapsed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const running = useSessionStore((s) => s.running);
  const phase = useSessionStore((s) => s.phase);
  const theme = useSettingsStore((s) => s.settings.theme);

  useSessionEvents();

  // The resolved theme for the toggle icon (system counts as dark-by-default
  // until the OS preference is applied by the settings loader).
  const dark = theme !== "light";

  // Morph the full window into the floating pill and back.
  const enterHud = useCallback(async () => {
    setMode("hud");
    await backend.enterHudMode().catch(() => {
      /* window morphing is cosmetic; the session continues regardless */
    });
  }, []);

  const expandWindow = useCallback(async () => {
    setMode("window");
    await backend.exitHudMode().catch(() => {
      /* ignore */
    });
  }, []);

  // Initial load: settings (theme, provider), voice profiles.
  useEffect(() => {
    void useSettingsStore.getState().load();
  }, []);

  // When the session ends while in HUD mode, gently restore the full window.
  useEffect(() => {
    if (mode === "hud" && !running) {
      const finished =
        phase === "complete" || phase === "stopped" || phase === "failed";
      if (!finished) return;
      const timer = window.setTimeout(() => {
        void expandWindow();
      }, 2600);
      return () => window.clearTimeout(timer);
    }
  }, [mode, running, phase, expandWindow]);

  const startSession = useCallback(async () => {
    const session = useSessionStore.getState();
    const chat = useChatStore.getState();
    if (!session.content) return;
    try {
      const sessionId = await backend.startSession(session.config, session.content);
      session.setActiveSession(sessionId);
      chat.addLog(
        "info",
        `Session started (${
          session.config.targetApp === "word" ? "Word" : "Excel"
        } mode) — I'm heading over to the document now.`,
      );
      await enterHud();
    } catch (error) {
      chat.addError(
        error instanceof Error ? error.message : "The session could not start.",
      );
    }
  }, [enterHud]);

  const resumePastSession = useCallback(
    async (sessionId: string) => {
      const chat = useChatStore.getState();
      try {
        const id = await backend.resumeSession(sessionId);
        useSessionStore.getState().setActiveSession(id);
        chat.addLog("info", "Resumed from the saved checkpoint — continuing where we froze.");
        await enterHud();
      } catch (error) {
        chat.addError(
          error instanceof Error ? error.message : "Could not resume that session.",
        );
      }
    },
    [enterHud],
  );

  const toggleTheme = useCallback(() => {
    void useSettingsStore.getState().setTheme(dark ? "light" : "dark");
  }, [dark]);

  return (
    <TooltipProvider delayDuration={280}>
      <AnimatePresence mode="wait">
        {mode === "window" ? (
          <motion.div
            key="window"
            initial={{ opacity: 0.6, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.3, ease: "easeInOut" }}
            className="flex h-screen w-screen overflow-hidden"
          >
            <AppSidebar
              collapsed={collapsed}
              onToggle={() => setCollapsed((value) => !value)}
              onOpenSettings={() => setSettingsOpen(true)}
              onResumeSession={(id) => void resumePastSession(id)}
              dark={dark}
              onToggleTheme={toggleTheme}
            />
            <main className="relative h-full flex-1">
              <ChatPanel onStartSession={() => void startSession()} />
            </main>
          </motion.div>
        ) : (
          <motion.div
            key="hud"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            className="h-screen w-screen p-2"
          >
            <HudBar onExpand={() => void expandWindow()} />
          </motion.div>
        )}
      </AnimatePresence>

      <SettingsDrawer open={settingsOpen} onOpenChange={setSettingsOpen} />
    </TooltipProvider>
  );
}
