import { forwardRef, type TextareaHTMLAttributes } from "react";

import { cn } from "./lib/cn.js";

/** Multi-line input. `min-h` rather than `rows` so the field matches the grid. */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, rows = 4, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        rows={rows}
        className={cn(
          "w-full resize-y rounded-sm border border-border-strong bg-surface px-2.5 py-2 text-sm text-foreground",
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
