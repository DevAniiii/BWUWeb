"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "./lib/cn.js";

/**
 * Dialog.
 *
 * Radix provides the three things that are easy to get wrong by hand and
 * expensive to get wrong in an administrative tool: focus is trapped inside the
 * panel and restored to the trigger on close, `Escape` always closes, and the
 * panel is labelled by its own title via `aria-labelledby`.
 *
 * The composed props (`title`, `description`, `footer`) exist so a caller cannot
 * accidentally render a dialog with no accessible name — `title` is required by
 * the type.
 */
export interface DialogProps {
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Rendered as the trigger via `asChild`; omit for a fully controlled dialog. */
  readonly trigger?: ReactNode;
  readonly title: string;
  readonly description?: string;
  readonly children?: ReactNode;
  readonly footer?: ReactNode;
  readonly size?: "sm" | "md" | "lg";
  readonly className?: string;
}

const sizeClass = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-3xl",
} as const;

export function Dialog({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  footer,
  size = "md",
  className,
}: DialogProps) {
  return (
    <DialogPrimitive.Root {...(open === undefined ? {} : { open })} onOpenChange={onOpenChange}>
      {trigger ? <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger> : null}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn(
            "fixed inset-0 z-50 bg-overlay",
            "data-[state=open]:animate-overlay-in motion-reduce:animate-none",
          )}
        />
        <DialogPrimitive.Content
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-3rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col",
            "rounded-md border border-border bg-surface-raised shadow-overlay",
            "data-[state=open]:animate-panel-in motion-reduce:animate-none",
            sizeClass[size],
            className,
          )}
        >
          <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-3">
            <div className="flex flex-col gap-1">
              <DialogPrimitive.Title className="text-base font-medium text-foreground">
                {title}
              </DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="text-xs text-muted-foreground">
                  {description}
                </DialogPrimitive.Description>
              ) : null}
            </div>
            <DialogPrimitive.Close
              aria-label="Close dialog"
              className="-mt-0.5 -mr-1 inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-foreground/[0.05] hover:text-foreground motion-reduce:transition-none"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogPrimitive.Close>
          </header>

          {children ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-sm">{children}</div>
          ) : null}

          {footer ? (
            <footer className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
              {footer}
            </footer>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export const DialogRoot = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
