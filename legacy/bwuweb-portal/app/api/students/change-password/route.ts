import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import User from "@/models/User.model";
import bcrypt from "bcryptjs";

export async function PUT(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { currentPassword, newPassword } = await req.json();

    if (!currentPassword || !newPassword) {
      return NextResponse.json({ error: "All fields required" }, { status: 400 });
    }
    if (newPassword.length < 6) {
      return NextResponse.json({ error: "Password must be at least 6 characters" }, { status: 400 });
    }

    await connectDB();

    const studentCode = (session.user as any).studentCode;
    const user = await User.findOne({ studentCode }).select("+password");
    if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

    const isValid = await user.comparePassword(currentPassword);
    if (!isValid) return NextResponse.json({ error: "Current password is incorrect" }, { status: 400 });

    const salt = await bcrypt.genSalt(12);
    user.password = await bcrypt.hash(newPassword, salt);
    await user.save();

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("[change-password]", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
