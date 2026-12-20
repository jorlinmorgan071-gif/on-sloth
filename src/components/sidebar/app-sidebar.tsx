/**
 * The slim collapsible sidebar: past sessions (resume from checkpoint!),
 * voice profiles, theme toggle, settings and the emergency-stop reference.
 */
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  FileSpreadsheet,
  FileText,
  Ghost,
  MoonStar,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Settings2,
  Sun,
} from "lucide-react";
import * as backend from "../../lib/backend";
import { formatNumber, formatRelativeTime } from "../../lib/format";
import { useSessionStore } from "../../stores/session-store";
import type { SessionSummary } from "../../types";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";

export interface AppSidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  onOpenSettings: () => void;
  /** Fired with a session id when the user resumes a past session. */
  onResumeSession: (sessionId: string) => void;
  dark: boolean;
  onToggleTheme: () => void;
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
  dark,
  onToggleTheme,
}: AppSidebarProps) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const running = useSessionStore((s) => s.running);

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
        <SidebarButton
          collapsed={collapsed}
          icon={
            collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )
          }
          label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={onToggle}
        >
          {!collapsed && (
            <span className="flex-1 text-left text-xs text-muted-foreground">Collapse</span>
          )}
        </SidebarButton>
        <SidebarButton
          collapsed={collapsed}
          icon={dark ? <Sun className="h-4 w-4" /> : <MoonStar className="h-4 w-4" />}
          label="Toggle theme"
          onClick={onToggleTheme}
        >
          {!collapsed && (
            <span className="flex-1 text-left text-xs text-muted-foreground">
              {dark ? "Light" : "Dark"} mode
            </span>
          )}
        </SidebarButton>
        <SidebarButton
          collapsed={collapsed}
          icon={<Settings2 className="h-4 w-4" />}
          label="Open settings"
          onClick={onOpenSettings}
        >
          {!collapsed && (
            <span className="flex-1 text-left text-xs text-muted-foreground">Settings</span>
          )}
        </SidebarButton>
      </div>
    </motion.aside>
  );
}

function SidebarButton({
  collapsed,
  icon,
  label,
  onClick,
  children,
}: {
  collapsed: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  children?: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "w-full justify-center gap-2.5 rounded-xl px-2.5",
        !collapsed && "justify-start",
      )}
    >
      {icon}
      <AnimatePresence>{children}</AnimatePresence>
    </Button>
  );
}
