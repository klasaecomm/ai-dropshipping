import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/*
 * Przyciski według wizualizacji: główna akcja to wypełniony fiolet 48 px
 * z tekstem 16 px, drugorzędna to jasny fiolet (`soft`) albo ramka (`outline`).
 * Domyślny rozmiar 44 px; `lg` 48 px na nagłówki ekranów i kreatory.
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-[15px] font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:size-[18px] [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline:
          "border border-border bg-card text-foreground hover:bg-muted/50",
        secondary: "bg-primary/10 text-primary hover:bg-primary/15",
        soft: "bg-primary/10 text-primary hover:bg-primary/15",
        ghost: "hover:bg-muted/60 hover:text-foreground",
        link: "h-auto px-0 text-primary underline-offset-4 hover:underline",
        "outline-primary":
          "border border-primary/60 bg-card text-primary hover:bg-primary/5",
        "outline-destructive":
          "border border-destructive/60 bg-card text-destructive hover:bg-destructive/5",
      },
      size: {
        default: "h-11 px-5",
        sm: "h-9 rounded-md px-3.5 text-sm [&_svg]:size-4",
        lg: "h-12 px-6 text-base",
        xl: "h-14 px-7 text-base",
        icon: "h-11 w-11",
        "icon-sm": "h-9 w-9 rounded-md [&_svg]:size-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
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
