/**
 * Kokonut-style status orb: a small glowing sphere whose color and pulse
 * encode the live session state — Working (violet pulse), Thinking (amber),
 * Paused by user (warning, slower), Complete (emerald), Stopped (muted) and
 * Failed (red). Purely presentational; the label is up to the parent.
 */
import * as React from "react";
import type { SessionPhase } from "../../types";
import { cn } from "../../lib/utils";

export type OrbTone =
  | "working"
  | "thinking"
  | "paused"
  | "complete"
  | "stopped"
  | "failed"
  | "idle";

export function orbToneForPhase(phase: SessionPhase): OrbTone {
  switch (phase) {
    case "working":
      return "working";
    case "thinking":
      return "thinking";
    case "paused_by_user":
      return "paused";
    case "complete":
      return "complete";
    case "stopped":
      return "stopped";
    case "failed":
      return "failed";
    default:
      return "idle";
  }
}

const TONES: Record<OrbTone, { core: string; glow: string; pulse: string }> = {
  working: { core: "bg-primary", glow: "shadow-[0_0_16px_2px_var(--orb-glow)]", pulse: "animate-orb-pulse" },
  thinking: { core: "bg-warning", glow: "shadow-[0_0_14px_2px_var(--warning)]", pulse: "animate-orb-pulse" },
  paused: { core: "bg-warning", glow: "shadow-[0_0_10px_1px_var(--warning)]", pulse: "animate-breathe" },
  complete: { core: "bg-success", glow: "shadow-[0_0_14px_2px_var(--success)]", pulse: "animate-breathe" },
  stopped: { core: "bg-muted-foreground", glow: "", pulse: "" },
  failed: { core: "bg-destructive", glow: "shadow-[0_0_14px_2px_var(--destructive)]", pulse: "animate-breathe" },
  idle: { core: "bg-muted-foreground/50", glow: "", pulse: "animate-breathe" },
};

export interface StatusOrbProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone: OrbTone;
  /** Pixel size of the orb (default 10). */
  size?: number;
}

export function StatusOrb({ tone, size = 10, className, ...props }: StatusOrbProps) {
  const config = TONES[tone];
  return (
    <span className={cn("relative inline-flex items-center justify-center", className)} {...props}>
      <span
        className={cn("absolute rounded-full opacity-25", config.core, config.pulse)}
        style={{ width: size * 2.1, height: size * 2.1 }}
        aria-hidden
      />
      <span
        className={cn("relative rounded-full", config.core, config.glow, config.pulse)}
        style={{ width: size, height: size }}
        role="img"
        aria-label={`status: ${tone}`}
      />
    </span>
  );
}
