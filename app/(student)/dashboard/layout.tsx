import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";
import StudentSidebar from "@/components/student/StudentSidebar";

async function getStudentPhoto(studentCode: string) {
  await connectDB();
  const s = await Student.findOne({ studentCode }, { photo: 1 }).lean() as any;
  return s?.photo ?? null;
}

export default async function StudentLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  if ((session.user as any).role === "admin") redirect("/admin/dashboard");

  const studentCode = (session.user as any).studentCode;
  const photo = await getStudentPhoto(studentCode);

  return (
    <div className="min-h-screen bg-[#020812] flex">
      <StudentSidebar user={session.user} photo={photo} />
      <main className="flex-1 lg:ml-64 min-h-screen">
        {children}
      </main>
    </div>
  );
}
