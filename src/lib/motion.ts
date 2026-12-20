/**
 * Shared motion language for GhostType Studio.
 *
 * One place defines the spring physics and easing curves so every surface
 * (chat, HUD, drawers, slideshow) moves with the same premium feel:
 *
 * - springs for interactive state changes,
 * - the `EASE_PREMIUM` cubic-bezier for entrances and crossfades,
 * - strictly GPU-composited properties (transform, opacity) for 60fps,
 * - `prefers-reduced-motion` respected via `useReducedMotion()`.
 */
import type { Transition } from "motion/react";

/** The signature ease: swift attack, long soft settle. */
export const EASE_PREMIUM = [0.22, 1, 0.36, 1] as const;

/** Snappy spring for small controls (chips, buttons, toggles). */
export const SPRING_SNAPPY: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 32,
  mass: 0.8,
};

/** Default spring for panels, cards and window morphs. */
export const SPRING_PANEL: Transition = {
  type: "spring",
  stiffness: 300,
  damping: 28,
  mass: 0.9,
};

/** Soft, slow spring for large surfaces (HUD pill, dialogs). */
export const SPRING_SOFT: Transition = {
  type: "spring",
  stiffness: 200,
  damping: 26,
  mass: 1,
};

/** Entrance preset: fade + rise, one premium ease. */
export const FADE_UP = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 },
  transition: { duration: 0.32, ease: EASE_PREMIUM },
} as const;

/** Reduced-motion alternative: a simple gentle fade. */
export const FADE_ONLY = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.2, ease: "easeOut" as const },
} as const;

/** Pick a motion preset respecting the user's reduced-motion setting. */
export function motionPreset(reduced: boolean) {
  return reduced ? FADE_ONLY : FADE_UP;
}
