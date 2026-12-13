"use client";

import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ReactNode } from "react";

import { Button } from "./button.js";
import { cn } from "./lib/cn.js";

/**
 * AlertDialog — the confirmation step before an irreversible action.
 *
 * The brief requires a confirmation before anything that cannot be undone, and
 * this is the only sanctioned way to render one. Radix's alert dialog differs
 * from an ordinary dialog in ways that matter here: it is announced with
 * `role="alertdialog"`, focus starts on the cancel action rather than on the
 * destructive one, and clicking outside does not dismiss it — so a stray click
 * cannot be read as consent.
 *
 * `onConfirm` may be asynchronous. `AlertDialog.Action` is given an `onClick`
 * that calls `preventDefault()` first, which stops Radix closing the panel before
 * the request has been confirmed by the server. The dialog stays open with the
 * confirm button in its loading state until the caller changes `open`.
 */

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description: ReactNode;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly onConfirm: () => void;
  readonly loading?: boolean;
  /** `danger` is the default: the component exists for destructive confirmation. */
  readonly tone?: "danger" | "primary";
  readonly extra?: ReactNode;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  loading = false,
  tone = "danger",
  extra,
}: ConfirmDialogProps) {
  return (
    <AlertDialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Overlay
          className={cn(
            "fixed inset-0 z-50 bg-overlay",
            "data-[state=open]:animate-overlay-in motion-reduce:animate-none",
          )}
        />
        <AlertDialogPrimitive.Content
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-3",
            "rounded-md border border-border bg-surface-raised p-5 shadow-overlay",
            "data-[state=open]:animate-panel-in motion-reduce:animate-none",
          )}
        >
          <AlertDialogPrimitive.Title className="text-base font-medium text-foreground">
            {title}
          </AlertDialogPrimitive.Title>
          <AlertDialogPrimitive.Description asChild>
            <div className="text-sm text-muted-foreground">{description}</div>
          </AlertDialogPrimitive.Description>
          {extra}
          <div className="mt-1 flex items-center justify-end gap-2">
            <AlertDialogPrimitive.Cancel asChild>
              <Button variant="secondary" size="md" disabled={loading}>
                {cancelLabel}
              </Button>
            </AlertDialogPrimitive.Cancel>
            <AlertDialogPrimitive.Action asChild>
              <Button
                variant={tone === "danger" ? "danger" : "primary"}
                size="md"
                loading={loading}
                onClick={(event) => {
                  // Keeps the panel mounted while the mutation is in flight.
                  event.preventDefault();
                  onConfirm();
                }}
              >
                {confirmLabel}
              </Button>
            </AlertDialogPrimitive.Action>
          </div>
        </AlertDialogPrimitive.Content>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  );
}

export const AlertDialog = AlertDialogPrimitive.Root;
export const AlertDialogTrigger = AlertDialogPrimitive.Trigger;
export const AlertDialogPortal = AlertDialogPrimitive.Portal;
export const AlertDialogOverlay = AlertDialogPrimitive.Overlay;

export const AlertDialogContent = forwardRef<
  ElementRef<typeof AlertDialogPrimitive.Content>,
  ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Content>
>(function AlertDialogContent({ className, ...props }, ref) {
  return (
    <AlertDialogPrimitive.Content
      ref={ref}
      className={cn(
        "fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2",
        "rounded-md border border-border bg-surface-raised p-5 shadow-overlay",
        "data-[state=open]:animate-panel-in motion-reduce:animate-none",
        className,
      )}
      {...props}
    />
  );
});

export const AlertDialogTitle = AlertDialogPrimitive.Title;
export const AlertDialogDescription = AlertDialogPrimitive.Description;
export const AlertDialogCancel = AlertDialogPrimitive.Cancel;
export const AlertDialogAction = AlertDialogPrimitive.Action;
