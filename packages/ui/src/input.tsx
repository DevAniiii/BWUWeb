import { forwardRef, type InputHTMLAttributes } from "react";

import { cn } from "./lib/cn.js";

/**
 * Text input.
 *
 * 13px text and a 32px control height match the density of the tables the values
 * usually come from. The focus indicator is the global `:focus-visible` outline
 * rather than a per-component ring, so every focusable thing in the product looks
 * the same when approached from the keyboard.
 */
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, type = "text", ...props }, ref) {
    return (
      <input
        ref={ref}
        type={type}
        className={cn(
          "h-8 w-full rounded-sm border border-border-strong bg-surface px-2.5 text-sm text-foreground",
          "placeholder:text-muted-foreground",
          "transition-colors duration-[120ms] ease-out motion-reduce:transition-none",
          "disabled:cursor-not-allowed disabled:bg-foreground/[0.03] disabled:opacity-70",
          "aria-invalid:border-status-short",
          className,
        )}
        {...props}
      />
    );
  },
);
