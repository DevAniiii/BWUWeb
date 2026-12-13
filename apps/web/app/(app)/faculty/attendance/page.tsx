"use client";

import { Suspense } from "react";

import { Skeleton } from "@ams/ui";

import { MarkAttendanceScreen } from "./mark-attendance";

/** `useSearchParams` needs a boundary — see the note in `sign-in/page.tsx`. */
export default function FacultyAttendancePage() {
  return (
    <Suspense fallback={<Skeleton className="h-[420px] w-full rounded-[6px]" />}>
      <MarkAttendanceScreen />
    </Suspense>
  );
}
