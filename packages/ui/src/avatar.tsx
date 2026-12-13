"use client";

import * as AvatarPrimitive from "@radix-ui/react-avatar";
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from "react";

import { cn } from "./lib/cn.js";

/**
 * Avatar served from `photoUrl`. The fallback is the person's initials, which is
 * more useful than a generic silhouette when scanning a roster.
 */
export interface AvatarProps
  extends Omit<ComponentPropsWithoutRef<typeof AvatarPrimitive.Root>, "children"> {
  readonly src?: string | null;
  readonly name: string;
  readonly size?: "sm" | "md";
}

const sizeClass = {
  sm: "size-6 text-2xs",
  md: "size-8 text-xs",
} as const;

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "—";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

export const Avatar = forwardRef<ElementRef<typeof AvatarPrimitive.Root>, AvatarProps>(
  function Avatar({ className, src, name, size = "md", ...props }, ref) {
    return (
      <AvatarPrimitive.Root
        ref={ref}
        className={cn(
          "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-foreground/[0.05]",
          sizeClass[size],
          className,
        )}
        {...props}
      >
        {src ? (
          <AvatarPrimitive.Image src={src} alt="" className="size-full object-cover" />
        ) : null}
        <AvatarPrimitive.Fallback
          className="flex size-full items-center justify-center font-medium text-muted-foreground"
          delayMs={src ? 200 : 0}
        >
          {initialsOf(name)}
        </AvatarPrimitive.Fallback>
      </AvatarPrimitive.Root>
    );
  },
);
