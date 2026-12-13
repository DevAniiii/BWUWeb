"use client";

import * as ProgressPrimitive from "@radix-ui/react-progress";
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from "react";

import { cn } from "./lib/cn.js";

/**
 * Determinate progress bar.
 *
 * There is no indeterminate animation: a moving bar that does not know its own
 * progress is decoration, and `aria-valuenow` would have to be omitted, leaving
 * the user with a shape that conveys nothing. Callers that cannot report progress
 * should render a skeleton instead.
 */
export interface ProgressProps
  extends Omit<ComponentPropsWithoutRef<typeof ProgressPrimitive.Root>, "value"> {
  readonly value: number;
  readonly max?: number;
  readonly tone?: "accent" | "sufficient" | "warning" | "short";
}

const toneClass: Record<NonNullable<ProgressProps["tone"]>, string> = {
  accent: "bg-accent",
  sufficient: "bg-status-sufficient",
  warning: "bg-status-warning",
  short: "bg-status-short",
};

export const Progress = forwardRef<ElementRef<typeof ProgressPrimitive.Root>, ProgressProps>(
  function Progress({ className, value, max = 100, tone = "accent", ...props }, ref) {
    const clamped = Math.max(0, Math.min(max, value));
    const percent = max === 0 ? 0 : (clamped / max) * 100;
    return (
      <ProgressPrimitive.Root
        ref={ref}
        value={clamped}
        max={max}
        className={cn("relative h-1.5 w-full overflow-hidden rounded-sm bg-foreground/[0.08]", className)}
        {...props}
      >
        <ProgressPrimitive.Indicator
          className={cn("h-full w-full transition-transform duration-150", toneClass[tone])}
          style={{ transform: `translateX(-${String(100 - percent)}%)` }}
        />
      </ProgressPrimitive.Root>
    );
  },
);
