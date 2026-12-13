"use client";

import * as SwitchPrimitive from "@radix-ui/react-switch";
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from "react";

import { cn } from "./lib/cn.js";

/**
 * Switch — for a setting that takes effect immediately.
 *
 * The track is the product's only `rounded-full` control besides the avatar,
 * because a switch has to read as a physical toggle. State is conveyed by the
 * thumb position as well as the track colour, so it is never colour-only.
 */
export const Switch = forwardRef<
  ElementRef<typeof SwitchPrimitive.Root>,
  ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(function Switch({ className, ...props }, ref) {
  return (
    <SwitchPrimitive.Root
      ref={ref}
      className={cn(
        "peer inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-border-strong",
        "transition-colors duration-[120ms] ease-out motion-reduce:transition-none",
        "data-[state=checked]:border-accent data-[state=checked]:bg-accent",
        "data-[state=unchecked]:bg-foreground/[0.08]",
        "disabled:cursor-not-allowed disabled:opacity-55",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none block size-3.5 rounded-full bg-surface",
          "transition-transform duration-[120ms] ease-out motion-reduce:transition-none",
          "translate-x-0.5 data-[state=checked]:translate-x-[18px]",
          "data-[state=checked]:bg-accent-foreground",
        )}
      />
    </SwitchPrimitive.Root>
  );
});
