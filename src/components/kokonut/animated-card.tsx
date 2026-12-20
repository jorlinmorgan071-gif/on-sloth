/**
 * Kokonut-style animated card: a glass panel that lifts gently on hover,
 * with an optional border beam that runs while `processing` is true.
 */
import type { HTMLMotionProps } from "framer-motion";
import { motion } from "framer-motion";
import { BorderBeam } from "../magic/border-beam";
import { cn } from "../../lib/utils";

export interface AnimatedCardProps
  extends Omit<HTMLMotionProps<"div">, "children"> {
  children?: React.ReactNode;
  /** Show the traveling border beam (active AI processing). */
  processing?: boolean;
  /** Subtle hover lift (default true). */
  liftOnHover?: boolean;
}

export function AnimatedCard({
  className,
  children,
  processing = false,
  liftOnHover = true,
  ...props
}: AnimatedCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.28, ease: "easeOut" }}
      whileHover={liftOnHover ? { y: -2 } : undefined}
      className={cn(
        "glass relative overflow-hidden rounded-2xl",
        liftOnHover && "transition-shadow hover:shadow-lg hover:shadow-black/5",
        className,
      )}
      {...props}
    >
      {children}
      <BorderBeam active={processing} duration={5} />
    </motion.div>
  );
}
