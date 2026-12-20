/**
 * Magic UI-style border beam: a small glowing dot traveling around the
 * element's border — a calm "AI is working on this" accent.
 */
import * as React from "react";
import { cn } from "../../lib/utils";

export interface BorderBeamProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Beam color; defaults to the primary accent. */
  color?: string;
  /** Beam size in px. */
  size?: number;
  /** Duration of one full trip in seconds. */
  duration?: number;
  /** Reverse direction. */
  reverse?: boolean;
  /** Render only while this is true (default always). */
  active?: boolean;
}

/**
 * A positioned glow overlay that traces the border using `offset-path`.
 * The parent must be `relative overflow-hidden rounded-*` for the effect.
 */
export function BorderBeam({
  className,
  color = "var(--primary)",
  size = 2.5,
  duration = 6,
  reverse = false,
  active = true,
  ...props
}: BorderBeamProps) {
  if (!active) return null;
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 rounded-[inherit] border-[1.5px] border-transparent",
        className,
      )}
      style={{
        // The mask keeps only the border ring visible; the dot rides it.
        maskImage:
          "linear-gradient(#fff 0 0) content-box exclude, linear-gradient(#fff 0 0)",
        WebkitMaskImage:
          "linear-gradient(#fff 0 0) content-box exclude, linear-gradient(#fff 0 0)",
        ...props.style,
      }}
      {...props}
    >
      <span
        className="absolute"
        style={{
          width: `calc(${size}px * 3)`,
          height: `calc(${size}px * 3)`,
          background: color,
          borderRadius: "999px",
          filter: `blur(${size}px)`,
          boxShadow: `0 0 12px 2px ${color}`,
          // Trace the rounded-rect border path.
          offsetPath:
            "rect(auto auto auto auto round var(--beam-radius, 999px))",
          offsetRotate: "0deg",
          animation: `beam-follow ${duration}s linear infinite ${reverse ? "reverse" : ""}`,
          opacity: 0.9,
        }}
      />
      <style>{`
        @keyframes beam-follow {
          0% { offset-distance: 0%; }
          100% { offset-distance: 100%; }
        }
      `}</style>
    </div>
  );
}
