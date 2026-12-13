import { Suspense } from "react";

import { Skeleton } from "@ams/ui";

import { SignInForm } from "./sign-in-form";

/**
 * Sign-in.
 *
 * The form is wrapped in a Suspense boundary because it reads `useSearchParams` to
 * recover the intended destination after a session expiry. In the App Router a client
 * component that calls `useSearchParams` outside a boundary opts the whole route into
 * client-side rendering, which in a production build surfaces as React error #441 and
 * replaces the page with the error boundary. The boundary keeps the route server-
 * rendered and confines the dynamic read to the form.
 *
 * The fallback is shaped like the form rather than being a centred spinner, so the page
 * does not jump when the client component resolves.
 */
export default function SignInPage() {
  return (
    <Suspense fallback={<SignInFallback />}>
      <SignInForm />
    </Suspense>
  );
}

function SignInFallback() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="w-full max-w-[380px]" aria-busy="true">
        <span className="sr-only">Loading the sign-in form</span>
        <Skeleton className="h-3 w-48" />
        <Skeleton className="mt-3 h-6 w-24" />
        <Skeleton className="mt-2 h-3 w-72" />
        <div className="mt-7 space-y-4">
          <Skeleton className="h-9 w-full rounded-[4px]" />
          <Skeleton className="h-9 w-full rounded-[4px]" />
          <Skeleton className="h-9 w-full rounded-[4px]" />
        </div>
      </div>
    </main>
  );
}
