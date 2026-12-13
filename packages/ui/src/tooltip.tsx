"use client";

import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ReactNode } from "react";

import { cn } from "./lib/cn.js";

/**
 * Tooltip.
 *
 * Only for a control whose meaning is genuinely not visible — an icon-only button,
 * an abbreviated figure. It is never the sole carrier of information a user
 * needs, because a tooltip is unreachable on touch and invisible to a screenshot.
 * The trigger receives `aria-describedby` from Radix, so the text is announced on
 * focus as well as shown on hover.
 */
export const TooltipProvider = TooltipPrimitive.Provider;

export interface TooltipProps {
  readonly content: ReactNode;
  readonly children: ReactNode;
  readonly side?: "top" | "right" | "bottom" | "left";
  readonly delayDuration?: number;
}

export function Tooltip({ content, children, side = "top", delayDuration = 250 }: TooltipProps) {
  return (
    <TooltipPrimitive.Root delayDuration={delayDuration}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className={cn(
            "z-50 max-w-64 rounded-sm border border-border bg-surface-raised px-2 py-1 text-xs text-foreground shadow-overlay",
            "data-[state=delayed-open]:animate-panel-in motion-reduce:animate-none",
          )}
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export const TooltipContent = forwardRef<
  ElementRef<typeof TooltipPrimitive.Content>,
  ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(function TooltipContent({ className, sideOffset = 6, ...props }, ref) {
  return (
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={cn(
        "z-50 rounded-sm border border-border bg-surface-raised px-2 py-1 text-xs text-foreground shadow-overlay",
        className,
      )}
      {...props}
    />
  );
});
