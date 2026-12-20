import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * Premium tactile button. Surfaces are layered dark-glass (`btn-glass`):
 * inner specular highlight, hairline border, backdrop blur and a hover
 * sheen sweep. State changes animate transform/opacity only (GPU) with the
 * signature premium ease, and `prefers-reduced-motion` is honored globally
 * in CSS.
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 active:scale-[0.98] [transition-property:transform,background-color,border-color,box-shadow,color] [transition-timing-function:cubic-bezier(0.22,1,0.36,1)] [transition-duration:220ms]",
  {
    variants: {
      variant: {
        default:
          "btn-glass bg-gradient-to-r from-primary to-accent text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_28px_-8px_var(--orb-glow)] hover:brightness-110",
        secondary:
          "btn-glass text-foreground hover:brightness-110",
        ghost:
          "text-muted-foreground hover:text-foreground hover:bg-glass active:scale-[0.97]",
        destructive:
          "btn-glass bg-destructive text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_8px_28px_-10px_var(--destructive)] hover:brightness-110",
        outline:
          "btn-glass bg-transparent text-foreground hover:bg-glass",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 px-3 text-xs",
        lg: "h-11 px-6 text-base",
        icon: "h-9 w-9",
        "icon-sm": "h-7 w-7",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
