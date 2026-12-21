/**
 * The Active-Mode floating glass HUD: a compact always-on-top pill with the
 * live status orb, the active app badge, WPM/word/cell counters, the session
 * timer ring, a live sparkline, pause/resume, speed switching and the bold
 * Stop button. Clicking Expand restores the full chat window.
 */
import { useCallback, useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  FileSpreadsheet,
  FileText,
  Maximize2,
  Pause,
  Play,
  Square,
} from "lucide-react";
import * as backend from "../../lib/backend";
import { formatClock, formatNumber } from "../../lib/format";
import { useSessionStore } from "../../stores/session-store";
import { orbToneForPhase, StatusOrb } from "../kokonut/status-orb";
import { TimerRing } from "./timer-ring";
import { WpmSparkline } from "./wpm-sparkline";
import { Badge } from "../ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { SPEED_GEAR_OPTIONS, type SpeedGear } from "../../types";
import { cn } from "../../lib/utils";

const PHASE_LABELS: Record<string, string> = {
  idle: "Idle",
  analyzing: "Analyzing",
  awaiting_confirmation: "Ready",
  working: "Working",
  thinking: "Thinking",
  paused_by_user: "Paused by you — double-tap stops",
  complete: "Complete",
  stopped: "Stopped",
  failed: "Failed",
};

export interface HudBarProps {
  onExpand: () => void;
}

export function HudBar({ onExpand }: HudBarProps) {
  const phase = useSessionStore((s) => s.phase);
  const progress = useSessionStore((s) => s.progress);
  const wpmHistory = useSessionStore((s) => s.wpmHistory);
  const config = useSessionStore((s) => s.config);
  const setSpeedGear = useSessionStore((s) => s.setSpeedGear);
  const [error, setError] = useState<string | null>(null);
  const reduced = useReducedMotion();

  const paused = phase === "paused_by_user";

  const togglePause = useCallback(async () => {
    try {
      setError(null);
      if (paused) {
        await backend.resumeSessionInput();
      } else {
        await backend.pauseSession();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not toggle the pause.");
    }
  }, [paused]);

  // Keyboard shortcut for the HUD: Space toggles pause/resume.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code === "Space" && (event.target as HTMLElement)?.tagName !== "INPUT") {
        event.preventDefault();
        void togglePause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePause]);

  const stop = async () => {
    try {
      await backend.stopSession();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not stop the session.");
    }
  };

  const changeSpeed = async (gear: SpeedGear) => {
    setSpeedGear(gear);
    setError("Speed applies from the next chunk.");
    setTimeout(() => setError(null), 2200);
  };

  const totalMs = (config.durationSecs ?? 0) * 1000;
  const remainingFraction =
    progress?.remainingMs != null && totalMs > 0
      ? progress.remainingMs / totalMs
      : null;
  const timerLabel =
    progress?.remainingMs != null
      ? formatClock(progress.remainingMs).replace(/^0(\d):/, "$1:")
      : "∞";

  const isExcel = config.targetApp === "excel";
  const AppIcon = isExcel ? FileSpreadsheet : FileText;
  const counter = isExcel
    ? `${formatNumber(progress?.cellsFilled ?? 0)} cells`
    : `${formatNumber(progress?.wordsTyped ?? 0)} words`;

  return (
    <motion.div
      data-tauri-drag-region
      initial={{ opacity: 0, scale: 0.92, y: 18 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, y: 12 }}
      transition={
        reduced
          ? { duration: 0.15, ease: "easeOut" }
          : { type: "spring", stiffness: 320, damping: 26 }
      }
      className="glass-strong glow-primary relative flex h-[76px] w-full cursor-grab items-center gap-3 rounded-[1.7rem] px-4 select-none active:cursor-grabbing"
    >
      {/* Status orb + phase */}
      <div data-tauri-drag-region className="flex min-w-0 items-center gap-2.5">
        <StatusOrb tone={orbToneForPhase(phase)} size={11} />
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold leading-tight">
            {PHASE_LABELS[phase] ?? phase}
          </p>
          <div className="mt-0.5 flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
            <AppIcon className="h-3 w-3" />
            {isExcel ? "Excel" : "Word"}
            {progress && progress.pass > 0 && (
              <Badge variant="secondary" className="ml-1 h-4 px-1.5 text-[9px]">
                pass {progress.pass + 1}
              </Badge>
            )}
          </div>
        </div>
      </div>

      <div className="mx-1 h-8 w-px bg-border" />

      {/* Live counters */}
      <div className="flex flex-col items-center leading-tight">
        <span className="text-[13px] font-semibold tabular-nums">
          {Math.round(progress?.wpm ?? 0)}
          <span className="ml-0.5 text-[9px] font-medium text-muted-foreground">wpm</span>
        </span>
        <span className="text-[10px] text-muted-foreground tabular-nums">{counter}</span>
      </div>

      <WpmSparkline values={wpmHistory} className="hidden sm:block" />

      <div className="mx-1 h-8 w-px bg-border" />

      <TimerRing fraction={remainingFraction} label={timerLabel} size={42} />

      {/* Controls */}
      <div className="ml-auto flex items-center gap-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <motion.button
              whileTap={{ scale: 0.9 }}
              title="Speed gear"
              aria-label="Change speed gear"
              className="grid h-8 w-8 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-glass hover:text-foreground"
            >
              <span className="text-[11px] font-bold">
                {config.speedGear === "cinematic"
                  ? "1×"
                  : config.speedGear === "fast_forward"
                    ? "5×"
                    : "∞"}
              </span>
            </motion.button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Speed gear</DropdownMenuLabel>
            {SPEED_GEAR_OPTIONS.map((option) => (
              <DropdownMenuItem
                key={option.value}
                onClick={() => void changeSpeed(option.value)}
                className={cn(config.speedGear === option.value && "text-primary")}
              >
                {option.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <motion.button
          whileTap={{ scale: 0.9 }}
          onClick={() => void togglePause()}
          title={paused ? "Resume" : "Pause"}
          aria-label={paused ? "Resume" : "Pause"}
          className="grid h-8 w-8 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-glass hover:text-foreground"
        >
          {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
        </motion.button>

        <motion.button
          whileTap={{ scale: 0.9 }}
          onClick={() => void stop()}
          title="Stop session"
          aria-label="Stop session"
          className="grid h-8 w-8 cursor-pointer place-items-center rounded-full bg-destructive/15 text-destructive transition-colors hover:bg-destructive hover:text-white"
        >
          <Square className="h-3.5 w-3.5" />
        </motion.button>

        <motion.button
          whileTap={{ scale: 0.9 }}
          onClick={onExpand}
          title="Expand to the full chat window"
          aria-label="Expand"
          className="grid h-8 w-8 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-glass hover:text-foreground"
        >
          <Maximize2 className="h-4 w-4" />
        </motion.button>
      </div>

      {error && (
        <span className="absolute -top-7 left-1/2 -translate-x-1/2 rounded-full bg-destructive/90 px-2.5 py-1 text-[10px] text-white shadow-lg">
          {error}
        </span>
      )}
    </motion.div>
  );
}
