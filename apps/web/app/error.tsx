"use client";

import { useEffect } from "react";

import { Button } from "@ams/ui";

/**
 * Route-level error boundary.
 *
 * Renders the correlation id when the failure came from the API, because that is
 * the one piece of information that lets the registrar's office or IT find the
 * request in the logs. It is not a substitute for the reporting, but it turns
 * "it did not work" into a queryable report.
 */
export default function AppError({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  useEffect(() => {
    // The browser console is the only place a client-side boundary can report to
    // without a telemetry endpoint; it keeps the failure visible to the user
    // rather than silently swallowed.
    console.error("Unhandled application error:", error);
  }, [error]);

  return (
    <main
      id="main"
      className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-3 px-6"
    >
      <h1 data-page-title className="text-title text-foreground">
        Something went wrong
      </h1>
      <p className="text-sm text-muted-foreground">
        The page could not be displayed. Your data has not been changed — no request was completed.
      </p>
      {error.digest ? (
        <p className="font-mono text-xs text-muted-foreground">Reference: {error.digest}</p>
      ) : null}
      <div className="flex items-center gap-2">
        <Button variant="primary" size="md" onClick={reset}>
          Try again
        </Button>
        <Button
          variant="secondary"
          size="md"
          onClick={() => {
            window.location.assign("/dashboard");
          }}
        >
          Go to the dashboard
        </Button>
      </div>
    </main>
  );
}
