import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";

export async function PUT(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { studentCode, ...data } = body;

    // students can only update their own profile
    const sessionCode = (session.user as any).studentCode;
    const sessionRole = (session.user as any).role;
    if (sessionCode !== studentCode && sessionRole !== "admin") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await connectDB();

    // check student exists
    const existing = await Student.findOne({ studentCode });
    if (!existing) {
      return NextResponse.json({ error: "Student not found" }, { status: 404 });
    }

    const updateData = {
      // basic info
      firstName:    data.firstName    || "",
      middleName:   data.middleName   || "",
      surname:      data.surname      || "",
      name:         `${data.firstName || ""} ${data.surname || ""}`.trim() || existing.name,
      mobile1:      data.mobile1      || "",
      mobile2:      data.mobile2      || "",
      landline:     data.landline     || "",
      whatsapp:     data.whatsapp     || "",
      bloodGroup:   data.bloodGroup   || "",
      height:       data.height       || "",
      weight:       data.weight       || "",
      dateOfBirth:  data.dateOfBirth  ? new Date(data.dateOfBirth) : undefined,
      placeOfBirth: data.placeOfBirth || "",
      religion:     data.religion     || "",
      caste:        data.caste        || "",
      nationality:  data.nationality  || "Indian",
      careerGoal:   data.careerGoal   || "",
      majorDisease: data.majorDisease || "",
      whyChooseCourse: data.whyChooseCourse || "",
      hobbies:      Array.isArray(data.hobbies) ? data.hobbies : [],
      otherHobby:   data.otherHobby   || "",
      hostelBorder: Boolean(data.hostelBorder),
      personalEmail: data.personalEmail || "",
      // present address
      presentAddress:  data.presentAddress  || "",
      presentCity:     data.presentCity     || "",
      presentArea:     data.presentArea     || "",
      presentDistrict: data.presentDistrict || "",
      presentPO:       data.presentPO       || "",
      presentPS:       data.presentPS       || "",
      presentState:    data.presentState    || "",
      presentPin:      data.presentPin      || "",
      aadharCard:      data.aadharCard      || "",
      // permanent address
      permanentAddress:  data.permanentAddress  || "",
      permanentCity:     data.permanentCity     || "",
      permanentDistrict: data.permanentDistrict || "",
      permanentPO:       data.permanentPO       || "",
      permanentPS:       data.permanentPS       || "",
      permanentState:    data.permanentState    || "",
      permanentPin:      data.permanentPin      || "",
      permanentAadhar:   data.permanentAadhar   || "",
      fbAccount:         data.fbAccount         || "",
      // qualification
      classX: {
        institution:   data.classX_institution || "",
        board:         data.classX_board       || "",
        medium:        data.classX_medium      || "",
        percentage:    data.classX_percentage  ? Number(data.classX_percentage) : undefined,
        yearOfPassing: data.classX_year        ? Number(data.classX_year)       : undefined,
      },
      classXII: {
        institution:   data.classXII_institution || "",
        board:         data.classXII_board       || "",
        medium:        data.classXII_medium      || "",
        percentage:    data.classXII_percentage  ? Number(data.classXII_percentage) : undefined,
        yearOfPassing: data.classXII_year        ? Number(data.classXII_year)       : undefined,
      },
      graduation: {
        institution:   data.grad_institution || "",
        board:         data.grad_board       || "",
        medium:        data.grad_medium      || "",
        percentage:    data.grad_percentage  ? Number(data.grad_percentage) : undefined,
        yearOfPassing: data.grad_year        ? Number(data.grad_year)       : undefined,
      },
      // guardian
      guardian:         data.guardian         || "father",
      fatherName:       data.fatherName       || "",
      fatherMobile:     data.fatherMobile     || "",
      fatherLandline:   data.fatherLandline   || "",
      fatherEmail:      data.fatherEmail      || "",
      fatherProfession: data.fatherProfession || "",
      motherName:       data.motherName       || "",
      motherMobile:     data.motherMobile     || "",
      motherEmail:      data.motherEmail      || "",
      motherProfession: data.motherProfession || "",
      noOfBrothers: data.noOfBrothers !== "" ? Number(data.noOfBrothers) : undefined,
      noOfSisters:  data.noOfSisters  !== "" ? Number(data.noOfSisters)  : undefined,
      localGuardianName:    data.localGuardianName    || "",
      localGuardianContact: data.localGuardianContact || "",
      localGuardianMobile:  data.localGuardianMobile  || "",
      // awards — filter empty strings
      academicAwards:    (data.academicAwards    ?? []).filter((x: string) => x.trim()),
      nonAcademicAwards: (data.nonAcademicAwards ?? []).filter((x: string) => x.trim()),
    };

    const updated = await Student.findOneAndUpdate(
      { studentCode },
      { $set: updateData },
      { new: true, runValidators: false }
    );

    if (!updated) {
      return NextResponse.json({ error: "Update failed" }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: "Profile updated successfully" });

  } catch (err: any) {
    console.error("[profile PUT error]", err?.message ?? err);
    return NextResponse.json({ error: "Server error", detail: err?.message }, { status: 500 });
  }
}

// GET — fetch current student profile
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const studentCode = (session.user as any).studentCode;
    await connectDB();

    const student = await Student.findOne({ studentCode }).lean();
    if (!student) return NextResponse.json({ error: "Not found" }, { status: 404 });

    return NextResponse.json({ success: true, student: JSON.parse(JSON.stringify(student)) });
  } catch (err: any) {
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
