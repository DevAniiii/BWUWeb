import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";
import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const formData   = await req.formData();
    const file        = formData.get("file") as File;
    const studentCode = formData.get("studentCode") as string;

    if (!file) return NextResponse.json({ error: "No file provided" }, { status: 400 });
    if (file.size > 2 * 1024 * 1024) return NextResponse.json({ error: "File too large. Max 2MB." }, { status: 400 });

    // only allow own photo upload
    if ((session.user as any).studentCode !== studentCode && (session.user as any).role !== "admin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // convert to base64 for cloudinary
    const bytes  = await file.arrayBuffer();
    const base64 = Buffer.from(bytes).toString("base64");
    const dataUri = `data:${file.type};base64,${base64}`;

    // upload to cloudinary
    const result = await cloudinary.uploader.upload(dataUri, {
      folder:         "brainware-students",
      public_id:      studentCode.replace(/\//g, "-"),
      overwrite:      true,
      transformation: [{ width: 400, height: 400, crop: "fill", gravity: "face" }],
    });

    // save URL to student record
    await connectDB();
    await Student.findOneAndUpdate(
      { studentCode },
      { $set: { photo: result.secure_url } }
    );

    return NextResponse.json({ success: true, url: result.secure_url });
  } catch (err: any) {
    console.error("[upload-photo]", err);
    return NextResponse.json({ error: "Upload failed" }, { status: 500 });
  }
}
