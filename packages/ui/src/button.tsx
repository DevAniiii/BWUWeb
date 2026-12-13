import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

import { cn } from "./lib/cn.js";

const buttonVariants = cva(
  [
    "relative inline-flex shrink-0 items-center justify-center gap-1.5",
    "rounded-sm border text-sm font-medium whitespace-nowrap select-none",
    "transition-colors duration-[120ms] ease-out motion-reduce:transition-none",
    "disabled:pointer-events-none disabled:opacity-55",
  ],
  {
    variants: {
      variant: {
        primary: "border-transparent bg-accent text-accent-foreground hover:bg-accent/90",
        secondary:
          "border-border-strong bg-surface text-foreground hover:bg-foreground/[0.04] active:bg-foreground/[0.07]",
        ghost:
          "border-transparent bg-transparent text-foreground hover:bg-foreground/[0.05] active:bg-foreground/[0.08]",
        danger:
          "border-transparent bg-status-short text-danger-foreground hover:bg-status-short/90",
      },
      size: {
        md: "h-8 px-3",
        sm: "h-7 gap-1 px-2 text-xs",
        icon: "size-8 p-0",
        "icon-sm": "size-7 p-0",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  readonly loading?: boolean;
  readonly loadingLabel?: string;
  readonly leadingIcon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    className,
    variant,
    size,
    loading = false,
    loadingLabel = "Working",
    leadingIcon,
    children,
    disabled,
    type = "button",
    ...props
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled === true || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      <span className={cn("inline-flex items-center gap-1.5", loading && "invisible")}>
        {leadingIcon}
        {children}
      </span>
      {loading ? (
        <span className="absolute inset-0 grid place-items-center">
          <LoaderCircle
            className="size-3.5 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span className="sr-only">{loadingLabel}</span>
        </span>
      ) : null}
    </button>
  );
});

export { buttonVariants };
