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
          if (apiError.status >= 400 && apiError.status < 500) return false;
          if (apiError.code === "TIMEOUT") return false;
          return failureCount < 2;
        },
        retryDelay: (attempt) => Math.min(1_000 * 2 ** attempt, 8_000),
      },
      mutations: {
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
