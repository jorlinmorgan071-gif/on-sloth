/**
 * Glass toast notifications, stacked bottom-right, spring-animated, with
 * full reduced-motion support.
 */
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useToastStore, type ToastTone } from "../../stores/toast-store";
import { cn } from "../../lib/utils";

const TONE_STYLES: Record<ToastTone, { icon: typeof Info; classes: string }> = {
  info: { icon: Info, classes: "border-border text-foreground" },
  success: { icon: CheckCircle2, classes: "border-success/40 text-success" },
  error: { icon: AlertTriangle, classes: "border-destructive/40 text-destructive" },
};

export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  const reduced = useReducedMotion();

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(92vw,320px)] flex-col gap-2"
    >
      <AnimatePresence>
        {toasts.map((toast) => {
          const tone = TONE_STYLES[toast.tone];
          const Icon = tone.icon;
          return (
            <motion.div
              key={toast.id}
              layout={!reduced}
              initial={{ opacity: 0, y: reduced ? 0 : 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: reduced ? 0 : 6 }}
              transition={{ type: "spring", stiffness: 380, damping: 30 }}
              className={cn(
                "card-glass pointer-events-auto flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed",
                tone.classes,
              )}
            >
              <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1">{toast.message}</span>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismiss(toast.id)}
                className="cursor-pointer rounded-full p-0.5 text-muted-foreground/60 transition-colors hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
