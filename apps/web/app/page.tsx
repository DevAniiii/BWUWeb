import { redirect } from "next/navigation";

/**
 * The application has no public landing page: it is an authenticated academic
 * record system, not a website. `/` sends the visitor to the one destination that
 * is correct for them — the student dashboard, or the sign-in form via the
 * middleware's cookie check.
 */
export default function RootPage() {
  redirect("/dashboard");
}
