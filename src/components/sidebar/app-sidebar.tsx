/**
 * The slim collapsible sidebar: past sessions (resume from checkpoint!),
 * the theme switch (Kokonut SwitchButton with reveal), settings (Kokonut
 * MagnetButton with its iron-filing field) and the collapse control.
 */
import { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  FileSpreadsheet,
  FileText,
  Ghost,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Settings2,
} from "lucide-react";
import * as backend from "../../lib/backend";
import { formatNumber, formatRelativeTime } from "../../lib/format";
import { useSessionStore } from "../../stores/session-store";
import { useSettingsStore } from "../../stores/settings-store";
import type { SessionSummary } from "../../types";
import AttractButton from "../kokonutui/attract-button";
import SwitchButton from "../kokonutui/switch-button";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";

export interface AppSidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  onOpenSettings: () => void;
  /** Fired with a session id when the user resumes a past session. */
  onResumeSession: (sessionId: string) => void;
}

const STATUS_DOTS: Record<string, string> = {
  complete: "bg-success",
  working: "bg-primary",
  stopped: "bg-muted-foreground",
  failed: "bg-destructive",
};

export function AppSidebar({
  collapsed,
  onToggle,
  onOpenSettings,
  onResumeSession,
}: AppSidebarProps) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const running = useSessionStore((s) => s.running);
  const theme = useSettingsStore((s) => s.settings.theme);
  const resolvedTheme = theme === "light" ? "light" : "dark";

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const history = await backend.getSessionHistory();
        if (!cancelled) setSessions(history);
      } catch {
        /* history is a nicety — ignore failures */
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [running]);

  return (
    <motion.aside
      animate={{ width: collapsed ? 60 : 236 }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
      className="glass relative z-10 m-2.5 mr-0 flex h-[calc(100%-1.25rem)] flex-col overflow-hidden rounded-2xl"
    >
      {/* Brand */}
      <div className={cn("flex items-center gap-2.5 px-3.5 pt-4 pb-3", collapsed && "justify-center px-0")}>
        <div className="glass glow-primary grid h-8 w-8 shrink-0 place-items-center rounded-xl">
          <Ghost className="h-4 w-4 text-primary" />
        </div>
        {!collapsed && (
          <div className="min-w-0">
            <p className="text-[13px] font-semibold leading-tight tracking-tight">GhostType</p>
            <p className="text-[10px] text-muted-foreground">Studio</p>
          </div>
        )}
      </div>

      {/* Past sessions */}
      <div className="flex-1 overflow-y-auto px-2.5">
        {!collapsed && sessions.length > 0 && (
          <p className="px-1 pt-1 pb-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Past sessions
          </p>
        )}
        <div className="space-y-1">
          {sessions.slice(0, 12).map((session) => (
            <button
              key={session.id}
              type="button"
              title={collapsed ? session.title : "Resume this session from its checkpoint"}
              onClick={() => onResumeSession(session.id)}
              className={cn(
                "group flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-glass",
                collapsed && "justify-center px-0",
              )}
            >
              {session.targetApp === "excel" ? (
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-accent" />
              ) : (
                <FileText className="h-4 w-4 shrink-0 text-primary" />
              )}
              {!collapsed && (
                <>
                  <span
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full",
                      STATUS_DOTS[session.status] ?? "bg-muted-foreground/50",
                    )}
                    title={session.status}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium">
                      {session.title || "Untitled"}
                    </span>
                    <span className="block text-[10px] text-muted-foreground">
                      {formatNumber(session.wordsTyped || session.cellsFilled)}{" "}
                      {session.wordsTyped ? "words" : "cells"} ·{" "}
                      {formatRelativeTime(session.createdAtMs)}
                    </span>
                  </span>
                  <Play className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </>
              )}
            </button>
          ))}
          {!collapsed && sessions.length === 0 && (
            <p className="px-1.5 py-2 text-[11px] leading-relaxed text-muted-foreground/70">
              No sessions yet — your history and checkpoints will appear here.
            </p>
          )}
        </div>
      </div>

      {/* Footer controls */}
      <div className="space-y-1 border-t border-border p-2.5">
        <Button
          variant="ghost"
          size="sm"
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={onToggle}
          className={cn(
            "w-full justify-center gap-2.5 rounded-xl px-2.5",
            !collapsed && "justify-start",
          )}
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
          {!collapsed && (
            <span className="flex-1 text-left text-xs text-muted-foreground">Collapse</span>
          )}
        </Button>

        {/* Kokonut SwitchButton: theme with the circular reveal. */}
        <div className={cn("flex items-center", collapsed ? "justify-center" : "px-1.5")}>
          <SwitchButton
            theme={resolvedTheme as "light" | "dark"}
            onThemeChange={(next) => void useSettingsStore.getState().setTheme(next)}
            reveal
            showLabel={!collapsed}
            size={collapsed ? "sm" : "default"}
          />
        </div>

        {/* Kokonut MagnetButton: settings with the iron-filing field. */}
        <AttractButton
          onClick={onOpenSettings}
          title="Open settings"
          aria-label="Open settings"
          density={1}
          radius={collapsed ? 18 : 26}
          containerClassName={cn("flex w-full", collapsed ? "justify-center" : "justify-start")}
          className={cn(
            "relative inline-flex h-8 min-w-0 w-full cursor-pointer select-none items-center gap-2.5 rounded-xl px-2.5 text-xs font-medium",
            "bg-transparent text-muted-foreground hover:bg-glass hover:text-foreground active:scale-[0.98]",
            collapsed && "w-8 justify-center px-0",
          )}
        >
          <Settings2 className="h-4 w-4 shrink-0" />
          {!collapsed && <span className="flex-1 text-left">Settings</span>}
        </AttractButton>
      </div>
    </motion.aside>
  );
}
