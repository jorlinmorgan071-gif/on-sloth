/**
 * GhostType Studio — application shell.
 *
 * Two seamless states:
 *  • Setup Mode (full window): sidebar + the chat-first workspace or the
 *    Document Studio, with the Actions drawer and Settings one click away.
 *  • Active Mode (floating HUD): the window morphs into a compact
 *    always-on-top pill the moment a live session begins.
 *
 * The settings drawer and the actions drawer are code-split (React.lazy)
 * so their modals stay out of the first paint; view transitions use
 * AnimatePresence with spring physics and honor prefers-reduced-motion.
 */
import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { MessageCircle, Zap, FileText } from "lucide-react";
import { TooltipProvider } from "@radix-ui/react-tooltip";
import * as backend from "./lib/backend";
import { EASE_PREMIUM, SPRING_PANEL } from "./lib/motion";
import { useSessionEvents } from "./hooks/use-session-events";
import { useChatStore } from "./stores/chat-store";
import { useSessionStore } from "./stores/session-store";
import { useSettingsStore } from "./stores/settings-store";
import { useTasksStore } from "./stores/tasks-store";
import { useWorkspaceStore, type WorkspaceView } from "./stores/workspace-store";
import { AppSidebar } from "./components/sidebar/app-sidebar";
import { ChatPanel } from "./components/chat/chat-panel";
import { StudioPanel } from "./components/studio/StudioPanel";
import { HudBar } from "./components/hud/hud-bar";
import { Toaster } from "./components/ui/toaster";
import { Badge } from "./components/ui/badge";
import { cn } from "./lib/utils";

const SettingsDrawer = lazy(() =>
  import("./components/settings/settings-drawer").then((m) => ({
    default: m.SettingsDrawer,
  })),
);

const ActionsDrawer = lazy(() =>
  import("./components/actions/ActionsDrawer").then((m) => ({
    default: m.ActionsDrawer,
  })),
);

type WindowMode = "window" | "hud";

const VIEWS: Array<{ id: WorkspaceView; label: string; icon: typeof Zap }> = [
  { id: "chat", label: "Chat", icon: MessageCircle },
  { id: "studio", label: "Studio", icon: FileText },
];

export default function App() {
  const [mode, setMode] = useState<WindowMode>("window");
  const [collapsed, setCollapsed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const reduced = useReducedMotion();

  const running = useSessionStore((s) => s.running);
  const phase = useSessionStore((s) => s.phase);
  const view = useWorkspaceStore((s) => s.view);
  const setView = useWorkspaceStore((s) => s.setView);
  const actionsOpen = useWorkspaceStore((s) => s.actionsOpen);
  const setActionsOpen = useWorkspaceStore((s) => s.setActionsOpen);
  const liveTaskCount = useTasksStore(
    (s) =>
      s.tasks.filter((t) => t.status === "running" || t.status === "queued").length,
  );

  useSessionEvents();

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

  const morph = reduced
    ? { duration: 0.15, ease: "easeOut" as const }
    : SPRING_PANEL;
  const fade = reduced ? { duration: 0.15 } : { duration: 0.3, ease: EASE_PREMIUM };

  return (
    <TooltipProvider delayDuration={280}>
      <AnimatePresence mode="wait">
        {mode === "window" ? (
          <motion.div
            key="window"
            initial={{ opacity: 0.6, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={morph}
            className="flex h-screen w-screen overflow-hidden"
          >
            <AppSidebar
              collapsed={collapsed}
              onToggle={() => setCollapsed((value) => !value)}
              onOpenSettings={() => setSettingsOpen(true)}
              onResumeSession={(id) => void resumePastSession(id)}
            />
            <main className="relative flex h-full min-w-0 flex-1 flex-col">
              {/* Workspace header: view switcher + actions */}
              <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-6">
                <div
                  role="tablist"
                  aria-label="Workspace"
                  className="glass flex items-center gap-0.5 rounded-full p-1"
                >
                  {VIEWS.map(({ id, label, icon: Icon }) => {
                    const active = view === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setView(id)}
                        className={cn(
                          "relative cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                          active
                            ? "text-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="workspace-view-pill"
                            transition={{ type: "spring", stiffness: 380, damping: 30 }}
                            className="absolute inset-0 rounded-full bg-glass-strong shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                          />
                        )}
                        <span className="relative flex items-center gap-1.5">
                          <Icon className="h-3.5 w-3.5" />
                          {label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  aria-label="Open actions and activity"
                  onClick={() => setActionsOpen(true)}
                  className="btn-glass flex cursor-pointer items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium text-foreground transition-transform active:scale-[0.98]"
                >
                  <Zap className="h-3.5 w-3.5 text-primary" />
                  Actions
                  {liveTaskCount > 0 && (
                    <Badge variant="default" className="animate-orb-pulse">
                      {liveTaskCount}
                    </Badge>
                  )}
                </button>
              </div>

              {/* Views */}
              <div className="relative min-h-0 flex-1">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={view}
                    initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
                    transition={fade}
                    className="absolute inset-0"
                  >
                    {view === "chat" ? (
                      <ChatPanel onStartSession={() => void startSession()} />
                    ) : (
                      <StudioPanel />
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            </main>
          </motion.div>
        ) : (
          <motion.div
            key="hud"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
            className="h-screen w-screen p-2"
          >
            <HudBar onExpand={() => void expandWindow()} />
          </motion.div>
        )}
      </AnimatePresence>

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDrawer open={settingsOpen} onOpenChange={setSettingsOpen} />
        </Suspense>
      )}
      {actionsOpen && (
        <Suspense fallback={null}>
          <ActionsDrawer open={actionsOpen} onOpenChange={setActionsOpen} />
        </Suspense>
      )}

      <Toaster />
    </TooltipProvider>
  );
}
