/**
 * Lenis smooth scrolling, synced to Motion's frame loop.
 *
 * Drives a `Lenis` instance for one scrollable element from Motion's
 * `useAnimationFrame` so scrolling, springs and other motion all share the
 * same rAF clock — one frame loop, no double-rendering, zero jank.
 *
 * `prefers-reduced-motion` (or an environment without matchMedia, like some
 * test runners) skips Lenis entirely and falls back to native scrolling.
 */
import { useCallback, useEffect, useRef, type RefObject } from "react";
import Lenis from "lenis";
import { useAnimationFrame, useReducedMotion } from "motion/react";

export interface SmoothScrollApi {
  /** Smoothly scroll the container to the bottom (used by the chat). */
  scrollToBottom: () => void;
}

export function useSmoothScroll(ref: RefObject<HTMLElement | null>): SmoothScrollApi {
  const reduced = useReducedMotion();
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (reduced || !el || typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const content = el.firstElementChild instanceof HTMLElement ? el.firstElementChild : el;
    const lenis = new Lenis({
      wrapper: el,
      content,
      lerp: 0.12,
      smoothWheel: true,
    });
    lenisRef.current = lenis;
    return () => {
      lenis.destroy();
      lenisRef.current = null;
    };
    // The element identity is stable across renders; the ref current exists
    // on the first effect run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);

  // Motion's frame loop drives Lenis — one shared clock for everything.
  useAnimationFrame((time) => {
    lenisRef.current?.raf(time);
  });

  const scrollToBottom = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(el.scrollHeight, { duration: 0.9 });
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
    }
  }, [ref, reduced]);

  return { scrollToBottom };
}
