import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils/cn";

/** Quiet chrome: panel surface, hairline rail, ink — hover lifts to rail-lit. */
const quietSurface =
  "border border-border bg-card text-foreground hover:border-[hsl(var(--rail-lit))]";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: quietSurface,
        outline: quietSurface,
        secondary:
          "border border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost:
          "border border-transparent hover:bg-accent hover:text-accent-foreground",
        link: "border border-transparent text-primary underline-offset-4 hover:underline",
        primary:
          "border border-transparent bg-primary text-primary-foreground hover:bg-primary/90",
        destructive:
          "border border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90",
        current:
          "border border-[hsl(var(--current)/0.4)] bg-primary/20 [color:hsl(var(--current))] hover:border-[hsl(var(--current)/0.6)] hover:bg-primary/25",
        warn: "border border-transparent bg-warning text-warning-foreground hover:bg-warning/90",
      },
      // `touch:` lifts every control to a ~44px tap target on touch pointers
      // and at mobile-shell widths; the instrument stays dense on a mouse.
      size: {
        default: "h-9 px-4 py-2 touch:h-11",
        sm: "h-8 rounded-md px-3 text-xs touch:h-11",
        lg: "h-10 rounded-md px-6 touch:h-11",
        icon: "h-9 w-9 touch:size-11",
        "icon-sm": "h-7 w-7 touch:size-11",
      },
      interactive: {
        true: "",
        false: "cursor-default transition-none",
      },
    },
    compoundVariants: [
      {
        interactive: false,
        variant: "ghost",
        class: "hover:bg-transparent hover:text-foreground",
      },
      {
        interactive: false,
        variant: "outline",
        class: "hover:border-border hover:bg-card hover:text-foreground",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
      interactive: true,
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, interactive, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, interactive, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { buttonVariants };
