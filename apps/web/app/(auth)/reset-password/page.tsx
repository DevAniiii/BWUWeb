import { Suspense } from "react";

import { Skeleton } from "@ams/ui";

import { ResetPasswordForm } from "./reset-password-form";

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<Skeleton className="mx-auto mt-24 h-64 w-[380px] rounded-[6px]" />}>
      <ResetPasswordForm />
    </Suspense>
  );
}
