/**
 * A crisp progress ring for the session timer (or any 0..1 fraction).
 */
import { ringGeometry } from "../../lib/sparkline";
import { cn } from "../../lib/utils";

export interface TimerRingProps {
  /** Fraction remaining, 0..1. */
  fraction: number | null;
  /** Label rendered in the ring center. */
  label: string;
  className?: string;
  size?: number;
}

export function TimerRing({ fraction, label, className, size = 44 }: TimerRingProps) {
  const radius = size / 2 - 4;
  const { circumference, dashOffset } = ringGeometry(fraction ?? 1, radius);
  const done = fraction != null && fraction <= 0.02;

  return (
    <div
      className={cn("relative grid place-items-center", className)}
      style={{ width: size, height: size }}
      role="timer"
      aria-label={label}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--muted)"
          strokeWidth={3}
          opacity={0.5}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={done ? "var(--success)" : "url(#timer-gradient)"}
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{ transition: "stroke-dashoffset 0.6s ease" }}
        />
        <defs>
          <linearGradient id="timer-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--primary)" />
            <stop offset="100%" stopColor="var(--accent)" />
          </linearGradient>
        </defs>
      </svg>
      <span className="absolute text-[9px] font-semibold tabular-nums tracking-tight">
        {label}
      </span>
    </div>
  );
}
