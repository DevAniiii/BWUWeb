"use client";

import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import type { SessionResponse } from "@ams/contracts";
import { Toaster, TooltipProvider, toast } from "@ams/ui";

import { ApiError } from "@/lib/api/client";
import { queryKeys } from "@/lib/query/keys";
import { ThemeProvider } from "@/components/theme-provider";
import type { ThemePreference } from "@/lib/theme";

/**
 * Client providers.
 *
 * ## Query defaults, and why each one is set
 *
 * - **`staleTime: 30s`.** Academic data changes when a faculty member submits a
 *   roster or publishes a result, not continuously. Thirty seconds keeps
 *   navigation instant without serving a figure that is a term out of date.
 * - **`gcTime: 5min`.** Going back to a page the user just left should not refetch.
 * - **`retry` never retries a 4xx.** Retrying a 403 because the CSRF token was
 *   missing, or a 422 because the payload was invalid, cannot succeed and simply
 *   hammers the API — which matters because the API rate-limits by account and IP,
 *   so a retry storm can lock a student out. 5xx and network failures are
 *   transient by contrast, and get two attempts with exponential backoff.
 * - **`refetchOnWindowFocus: false`.** An administrative tool should not reshuffle
 *   its table because the user switched to another tab and back; a page that
 *   reorders under the cursor is how the wrong row gets clicked.
 * - **Global `onError`.** `SESSION_EXPIRED`, `UNAUTHENTICATED` and
 *   `SESSION_INVALID` mean the session is gone and only a sign-in can help, so
 *   they redirect (preserving the intended destination). `PASSWORD_CHANGE_REQUIRED`
 *   redirects to the forced-change screen. Everything else becomes a toast —
 *   unless the query or mutation declared `meta.silent`, or the mutation supplied
 *   its own `onError` (a form that renders the message under the field must not
 *   also raise a toast for the same failure).
 */

function redirectToSignIn(): void {
  if (typeof window === "undefined") return;
  const { pathname, search } = window.location;
  if (pathname.startsWith("/sign-in")) return;
  const next = encodeURIComponent(`${pathname}${search}`);
  window.location.assign(`/sign-in?next=${next}`);
}

function redirectToChangePassword(): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname.startsWith("/change-password")) return;
  window.location.assign("/change-password");
}

function isSilent(meta: unknown): boolean {
  return typeof meta === "object" && meta !== null && (meta as { silent?: boolean }).silent === true;
}

/**
 * @returns true when the error was an authentication failure and has been routed.
 */
function handleGlobalError(error: unknown): boolean {
  const apiError = ApiError.fromUnknown(error);
  if (apiError.isAuthenticationFailure) {
    redirectToSignIn();
    return true;
  }
  if (apiError.code === "PASSWORD_CHANGE_REQUIRED") {
    redirectToChangePassword();
    return true;
  }
  return false;
}

function reportError(error: unknown): void {
  const apiError = ApiError.fromUnknown(error);
  toast.error("Request failed", apiError.message);
}

function createQueryClient(initialSession: SessionResponse | null): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        retry: (failureCount, error) => {
          const apiError = ApiError.fromUnknown(error);
          // 4xx is a decision, not a glitch.
          if (apiError.status >= 400 && apiError.status < 500) return false;
          if (apiError.code === "TIMEOUT") return false;
          return failureCount < 2;
        },
        retryDelay: (attempt) => Math.min(1_000 * 2 ** attempt, 8_000),
      },
      mutations: {
        // A mutation is a deliberate act; re-sending it silently is not a retry,
        // it is a duplicate. Idempotency keys exist for the routes that need them.
        retry: false,
      },
    },
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (handleGlobalError(error)) return;
        if (isSilent(query.meta)) return;
        reportError(error);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        if (handleGlobalError(error)) return;
        if (isSilent(mutation.meta)) return;
        // The call site owns reporting when it declared an `onError`.
        if (mutation.options.onError) return;
        reportError(error);
      },
    }),
  });

  if (initialSession !== null) {
    client.setQueryData(queryKeys.session, initialSession);
  }

  return client;
}

export function Providers({
  children,
  initialSession,
  initialTheme,
}: {
  readonly children: ReactNode;
  readonly initialSession: SessionResponse | null;
  readonly initialTheme: ThemePreference;
}) {
  // Created once per browser session: a new `QueryClient` on every render would
  // discard the entire cache.
  const [queryClient] = useState(() => createQueryClient(initialSession));

  return (
    <ThemeProvider initialPreference={initialTheme}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={250}>
          {children}
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
