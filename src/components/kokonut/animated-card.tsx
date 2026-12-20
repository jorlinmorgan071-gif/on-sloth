/**
 * Kokonut-style animated card: a layered smoked-glass panel (`card-glass`)
 * with ambient depth, inner edge highlight, a spring hover lift, and an
 * optional border beam that runs while AI processing is active.
 * `prefers-reduced-motion` switches to a gentle fade with no lift.
 */
import { useMemo } from "react";
import type { HTMLMotionProps } from "motion/react";
import { motion, useReducedMotion } from "motion/react";
import { BorderBeam } from "../magic/border-beam";
import { cn } from "../../lib/utils";
import { FADE_ONLY, SPRING_SNAPPY } from "../../lib/motion";

export interface AnimatedCardProps
  extends Omit<HTMLMotionProps<"div">, "children"> {
  children?: React.ReactNode;
  /** Show the traveling border beam (active AI processing). */
  processing?: boolean;
  /** Subtle hover lift (default true, disabled under reduced motion). */
  liftOnHover?: boolean;
}

export function AnimatedCard({
  className,
  children,
  processing = false,
  liftOnHover = true,
  ...props
}: AnimatedCardProps) {
  const reduced = useReducedMotion();
  const entrance = useMemo(
    () =>
      reduced
        ? FADE_ONLY
        : {
            initial: { opacity: 0, y: 10 },
            animate: { opacity: 1, y: 0 },
            exit: { opacity: 0, y: -6 },
          },
    [reduced],
  );

  return (
    <motion.div
      {...entrance}
      transition={reduced ? FADE_ONLY.transition : SPRING_SNAPPY}
      whileHover={
        liftOnHover && !reduced ? { y: -3, transition: SPRING_SNAPPY } : undefined
      }
      className={cn(
        "card-glass relative overflow-hidden rounded-2xl",
        className,
      )}
      {...props}
    >
      {children}
      <BorderBeam active={processing} duration={5} />
    </motion.div>
  );
}
