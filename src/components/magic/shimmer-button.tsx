/**
 * Magic UI-style shimmer button: a gradient surface with a soft light band
 * sweeping across it on an infinite loop. Used for the primary "Start
 * Session" action.
 */
import * as React from "react";
import { cn } from "../../lib/utils";

export interface ShimmerButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Shimmer speed in seconds (default 2.4). */
  shimmerDuration?: number;
}

export const ShimmerButton = React.forwardRef<
  HTMLButtonElement,
  ShimmerButtonProps
>(
  (
    { className, children, shimmerDuration = 2.4, disabled, ...props },
    ref,
  ) => (
    <button
      ref={ref}
      disabled={disabled}
      className={cn(
        "group relative inline-flex h-11 items-center justify-center gap-2 overflow-hidden rounded-full bg-gradient-to-r from-primary via-primary to-accent px-7 text-sm font-semibold text-primary-foreground shadow-[0_8px_36px_-10px_var(--orb-glow)] transition-all duration-300",
        "hover:shadow-[0_10px_44px_-8px_var(--orb-glow)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none",
        className,
      )}
      style={{
        ["--shimmer-duration" as string]: `${shimmerDuration}s`,
      }}
      {...props}
    >
      {/* The traveling light band. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <span
          className="h-full w-1/3 animate-shimmer-slide rounded-full bg-gradient-to-r from-transparent via-white/30 to-transparent opacity-70 blur-[6px]"
          style={{ animationDuration: `${shimmerDuration}s` }}
        />
      </span>
      <span className="relative z-10 inline-flex items-center gap-2">{children}</span>
    </button>
  ),
);
ShimmerButton.displayName = "ShimmerButton";
