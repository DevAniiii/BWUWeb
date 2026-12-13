import Link from "next/link";

export default function NotFoundPage() {
  return (
    <main
      id="main"
      className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-3 px-6"
    >
      <p className="font-mono text-xs text-muted-foreground">404</p>
      <h1 data-page-title className="text-title text-foreground">
        This page does not exist
      </h1>
      <p className="text-sm text-muted-foreground">
        The link may be out of date, or the record it pointed to may have been archived. Nothing
        has been changed.
      </p>
      <p className="text-sm">
        <Link href="/dashboard" className="text-accent underline underline-offset-4">
          Go to the dashboard
        </Link>
      </p>
    </main>
  );
}
