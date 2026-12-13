"use client";

import * as ToastPrimitive from "@radix-ui/react-toast";
import { CircleCheck, CircleExclamationPoint, Info, X } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";

import { cn } from "./lib/cn.js";

/**
 * Toast.
 *
 * The only channel through which the application tells a user that a *server*
 * operation succeeded. The brief is explicit that a success message may appear
 * only after the server has confirmed it, so the query layer and the mutation
 * hooks are the only callers — nothing here is triggered optimistically.
 *
 * The store lives outside React on purpose. `QueryCache.onError` runs outside the
 * component tree, and a toast raised from a query cache needs somewhere to go
 * that is not a hook. `useToast` is a thin subscription over the same store, so
 * components and the cache share one queue and one dismissal model.
 */

export type ToastTone = "neutral" | "success" | "error" | "info";

export interface ToastItem {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly tone: ToastTone;
  readonly duration: number;
}

export interface ToastInput {
  readonly title: string;
  readonly description?: string;
  readonly tone?: ToastTone;
  /** Milliseconds; `Infinity` keeps it until dismissed. */
  readonly duration?: number;
}

let items: readonly ToastItem[] = [];
const EMPTY: readonly ToastItem[] = [];
const listeners = new Set<() => void>();

function publish(next: readonly ToastItem[]): void {
  items = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): readonly ToastItem[] {
  return items;
}

function getServerSnapshot(): readonly ToastItem[] {
  return EMPTY;
}

function nextId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `toast-${String(Date.now())}-${String(Math.random()).slice(2, 8)}`;
}

function show(input: ToastInput): string {
  const id = nextId();
  const item: ToastItem = {
    id,
    title: input.title,
    tone: input.tone ?? "neutral",
    duration: input.duration ?? (input.tone === "error" ? 9000 : 5000),
    ...(input.description === undefined ? {} : { description: input.description }),
  };
  publish([...items, item]);
  return id;
}

function dismiss(id: string): void {
  publish(items.filter((item) => item.id !== id));
}

function clear(): void {
  publish(EMPTY);
}

function success(title: string, description?: string): string {
  return show(description === undefined ? { title, tone: "success" } : { title, description, tone: "success" });
}

function error(title: string, description?: string): string {
  return show(description === undefined ? { title, tone: "error" } : { title, description, tone: "error" });
}

/** Imperative facade, usable outside React (notably from the query cache). */
export const toast = Object.assign(show, { success, error, show, dismiss, clear });

const toneStyles: Record<ToastTone, { glyph: ReactNode; className: string }> = {
  neutral: { glyph: <Info className="size-4" aria-hidden="true" />, className: "text-muted-foreground" },
  info: { glyph: <Info className="size-4" aria-hidden="true" />, className: "text-muted-foreground" },
  success: {
    glyph: <CircleCheck className="size-4" aria-hidden="true" />,
    className: "text-status-sufficient",
  },
  error: {
    glyph: <CircleExclamationPoint className="size-4" aria-hidden="true" />,
    className: "text-status-short",
  },
};

export function useToast() {
  const toasts = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { toasts, toast, dismiss, clear };
}

/**
 * Mounted once, in `app/providers.tsx`. The viewport is a polite live region by
 * default in Radix, so a toast is announced without interrupting the user's
 * current reading position.
 */
export function Toaster() {
  const { toasts, dismiss: dismissToast } = useToast();

  return (
    <ToastPrimitive.Provider swipeDirection="right">
      {toasts.map((item) => (
        <ToastPrimitive.Root
          key={item.id}
          open
          duration={item.duration}
          onOpenChange={(open) => {
            if (!open) dismissToast(item.id);
          }}
          className={cn(
            "flex items-start gap-2.5 rounded-md border border-border bg-surface-raised p-3 shadow-overlay",
            "data-[state=open]:animate-toast-in motion-reduce:animate-none",
          )}
        >
          <span className={cn("mt-px shrink-0", toneStyles[item.tone].className)}>
            {toneStyles[item.tone].glyph}
          </span>
          <div className="min-w-0 flex-1">
            <ToastPrimitive.Title className="text-sm font-medium text-foreground">
              {item.title}
            </ToastPrimitive.Title>
            {item.description ? (
              <ToastPrimitive.Description className="mt-0.5 text-xs text-muted-foreground">
                {item.description}
              </ToastPrimitive.Description>
            ) : null}
          </div>
          <ToastPrimitive.Close
            aria-label="Dismiss notification"
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-foreground/[0.05] hover:text-foreground motion-reduce:transition-none"
          >
            <X className="size-3.5" aria-hidden="true" />
          </ToastPrimitive.Close>
        </ToastPrimitive.Root>
      ))}
      <ToastPrimitive.Viewport className="fixed right-4 bottom-4 z-60 flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-2 outline-hidden" />
    </ToastPrimitive.Provider>
  );
}
