import { Suspense } from "react";

import { Skeleton } from "@ams/ui";

import { ResetPasswordForm } from "./reset-password-form";

/** See the note in `sign-in/page.tsx` on why `useSearchParams` needs a boundary. */
export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<Skeleton className="mx-auto mt-24 h-64 w-[380px] rounded-[6px]" />}>
      <ResetPasswordForm />
    </Suspense>
  );
}
