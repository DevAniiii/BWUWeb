"use client";

import { useEffect } from "react";

import { Button } from "@ams/ui";

export default function AppError({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  useEffect(() => {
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
