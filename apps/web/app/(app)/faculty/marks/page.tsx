"use client";

import { Suspense } from "react";

import { Skeleton } from "@ams/ui";

import { MarksEntryScreen } from "./marks-entry";

/** `useSearchParams` needs a boundary — see the note in `sign-in/page.tsx`. */
export default function FacultyMarksPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[420px] w-full rounded-[6px]" />}>
      <MarksEntryScreen />
    </Suspense>
  );
}
