import { forwardRef, type InputHTMLAttributes } from "react";

import { cn } from "./lib/cn.js";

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
