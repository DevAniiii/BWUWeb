import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";
import ProfileForm from "@/components/student/ProfileForm";

async function getStudent(studentCode: string) {
  await connectDB();
  return Student.findOne({ studentCode }).lean();
}

export default async function ProfilePage() {
  const session = await getServerSession(authOptions);
  const studentCode = (session?.user as any)?.studentCode;
  const raw = await Student.findOne({ studentCode }).lean();
  const student = raw ? JSON.parse(JSON.stringify(raw)) : null;

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1 className="text-2xl md:text-3xl font-bold text-white" style={{ fontFamily: "'Syne', sans-serif" }}>
          Student Profile
        </h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          Your personal, address, qualification and guardian details
        </p>
      </div>
      <ProfileForm student={student} studentCode={studentCode} />
    </div>
  );
}
