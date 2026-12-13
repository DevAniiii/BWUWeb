"use client";

import { AlertOctagon, Lock, RefreshCw, WifiOff } from "lucide-react";

import { Button, buttonVariants } from "@ams/ui";

import { ApiError } from "@/lib/api/client";

/**
 * The error state for a failed query.
 *
 * ## Why one component rather than a paragraph per page
 *
 * A failed request has four genuinely different causes, and telling a user the wrong one
 * wastes their time: they ring the helpdesk about a network problem that would have
 * fixed itself, or they retry a permission error forever.
 *
 *  - **Network / timeout** — the server could not be reached. A retry is the right
 *    action and is offered prominently.
 *  - **Session expired** — the session is gone; the only useful action is to sign in
 *    again, and the app must not pretend a retry will help.
 *  - **Permission denied** — retrying cannot help. The message explains that the
 *    capability is missing rather than implying the user did something wrong.
 *  - **Anything else** — a genuine server fault, with the correlation id surfaced so a
 *    support ticket is actionable.
 *
 * The correlation id is shown for every case. It is the one piece of information that
 * connects what the user saw to what the server logged.
 */
export function QueryErrorState({
  error,
  onRetry,
  title = "This page could not be loaded",
}: {
  readonly error: unknown;
  readonly onRetry?: () => void;
  readonly title?: string;
}) {
  const described = describe(error);

  return (
    <section
      role="alert"
      className="rounded-[6px] border border-border bg-surface px-4 py-6"
      aria-live="polite"
    >
      <div className="mx-auto max-w-[46ch] text-center">
        <span
          className="mx-auto flex size-9 items-center justify-center rounded-full border border-border bg-surface-raised"
          aria-hidden="true"
        >
          <described.Icon className="size-4 text-muted-foreground" />
        </span>

        <h2 className="mt-3 text-[14px] font-medium text-foreground">{described.heading ?? title}</h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
          {described.message}
        </p>

        <div className="mt-4 flex items-center justify-center gap-2">
          {described.canRetry && onRetry ? (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              <RefreshCw aria-hidden="true" className="mr-1.5 size-3.5" />
              Try again
            </Button>
          ) : null}
          {/*
            A full navigation rather than a client push: the session is gone, so every
            cached query in memory is invalid as well.
          */}
          {described.code === "SESSION_EXPIRED" || described.code === "UNAUTHENTICATED" ? (
            <a href="/sign-in" className={buttonVariants({ variant: "primary", size: "sm" })}>
              Sign in again
            </a>
          ) : null}
        </div>

        {described.requestId ? (
          <p className="mt-4 font-mono text-[10.5px] text-muted-foreground">
            Reference {described.requestId}
          </p>
        ) : null}
      </div>
    </section>
  );
}

interface Described {
  readonly heading: string | null;
  readonly message: string;
  readonly canRetry: boolean;
  readonly code: string | null;
  readonly requestId: string | null;
  readonly Icon: React.ComponentType<{ className?: string }>;
}

function describe(error: unknown): Described {
  if (error instanceof ApiError) {
    if (error.code === "NETWORK_ERROR" || error.code === "TIMEOUT") {
      return {
        heading: "The server could not be reached",
        message:
          error.code === "TIMEOUT"
            ? "The request took too long. This is usually temporary — try again."
            : "Check your connection and try again. If this continues, the service may be down.",
        canRetry: true,
        code: error.code,
        requestId: error.requestId,
        Icon: WifiOff,
      };
    }

    if (error.code === "SESSION_EXPIRED" || error.code === "UNAUTHENTICATED") {
      return {
        heading: "Your session has ended",
        message: "For your security you have been signed out. Sign in again to continue.",
        canRetry: false,
        code: error.code,
        requestId: error.requestId,
        Icon: Lock,
      };
    }

    if (error.code === "PERMISSION_DENIED" || error.code === "SCOPE_DENIED") {
      return {
        heading: "You do not have access to this",
        message:
          error.code === "SCOPE_DENIED"
            ? "This record belongs to a course offering you are not assigned to. If you believe you should have access, ask the academic office to check your faculty assignment."
            : `${error.message} Ask an administrator if you need this capability.`,
        canRetry: false,
        code: error.code,
        requestId: error.requestId,
        Icon: AlertOctagon,
      };
    }

    if (error.code === "SERVICE_DEGRADED" || error.code === "DEPENDENCY_UNAVAILABLE") {
      return {
        heading: "A service is temporarily unavailable",
        message:
          "A dependency this page needs is not reachable. No academic data has been lost — try again in a moment.",
        canRetry: true,
        code: error.code,
        requestId: error.requestId,
        Icon: RefreshCw,
      };
    }

    return {
      heading: null,
      message: error.message,
      canRetry: true,
      code: error.code,
      requestId: error.requestId,
      Icon: AlertOctagon,
    };
  }

  return {
    heading: null,
    message: "Something went wrong while loading this page. Try again.",
    canRetry: true,
    code: null,
    requestId: null,
    Icon: AlertOctagon,
  };
}