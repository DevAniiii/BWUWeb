import { redirect } from "next/navigation";

export default function PublicNoticesPage() {
  redirect("/login?callbackUrl=/dashboard/notices");
}
