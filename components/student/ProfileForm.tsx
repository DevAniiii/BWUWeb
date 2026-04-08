"use client";

import { useState, useEffect } from "react";

const HOBBIES = ["Acting","Cooking","Dance","Drama","Embroidery","Indoor Game","Movie","Music","Painting","Photography","Poem","Tubbing"];
const BLOOD_GROUPS = ["A+","A-","B+","B-","AB+","AB-","O+","O-"];
const RELIGIONS = ["Hinduism","Islam","Christianity","Sikhism","Buddhism","Jainism","Other"];
const PROFESSIONS = ["Government Employee","Private Employee","Business","Retired","Self Employed","Farmer","Other"];
const BOARDS_X = ["WEST BENGAL BOARD OF SECONDARY EDUCATION","CBSE","ICSE","Other"];
const BOARDS_XII = ["WEST BENGAL COUNCIL OF HIGHER SECONDARY EDUCATION","CBSE","ICSE","Other"];
const MEDIUMS = ["Bengali","English","Hindi","Other"];
const DISTRICTS = ["North 24 Parganas","South 24 Parganas","Kolkata","Howrah","Hooghly","Murshidabad","Nadia","Other"];
const STATES = ["West Bengal","Delhi","Maharashtra","Karnataka","Tamil Nadu","Other"];

interface Props { student: any; studentCode: string; }

// ── helper to build form state from student data ──────────────
function buildForm(s: any) {
  const d = s ?? {};
  return {
    firstName:    d.firstName    ?? "",
    middleName:   d.middleName   ?? "",
    surname:      d.surname      ?? "",
    mobile1:      d.mobile1      ?? "",
    mobile2:      d.mobile2      ?? "",
    landline:     d.landline     ?? "",
    whatsapp:     d.whatsapp     ?? "",
    bloodGroup:   d.bloodGroup   ?? "",
    height:       d.height       ?? "",
    weight:       d.weight       ?? "",
    dateOfBirth:  d.dateOfBirth
      ? new Date(d.dateOfBirth).toISOString().split("T")[0]
      : "",
    placeOfBirth: d.placeOfBirth ?? "",
    religion:     d.religion     ?? "",
    caste:        d.caste        ?? "",
    nationality:  d.nationality  ?? "Indian",
    careerGoal:   d.careerGoal   ?? "",
    majorDisease: d.majorDisease ?? "",
    whyChooseCourse: d.whyChooseCourse ?? "",
    hobbies:      d.hobbies      ?? [],
    otherHobby:   d.otherHobby   ?? "",
    hostelBorder: d.hostelBorder ?? false,
    personalEmail: d.personalEmail ?? "",
    // present address
    presentAddress:  d.presentAddress  ?? "",
    presentCity:     d.presentCity     ?? "",
    presentArea:     d.presentArea     ?? "",
    presentDistrict: d.presentDistrict ?? "",
    presentPO:       d.presentPO       ?? "",
    presentPS:       d.presentPS       ?? "",
    presentState:    d.presentState    ?? "",
    presentPin:      d.presentPin      ?? "",
    aadharCard:      d.aadharCard      ?? "",
    // permanent address
    permanentAddress:  d.permanentAddress  ?? "",
    permanentCity:     d.permanentCity     ?? "",
    permanentDistrict: d.permanentDistrict ?? "",
    permanentPO:       d.permanentPO       ?? "",
    permanentPS:       d.permanentPS       ?? "",
    permanentState:    d.permanentState    ?? "",
    permanentPin:      d.permanentPin      ?? "",
    permanentAadhar:   d.permanentAadhar   ?? "",
    fbAccount:         d.fbAccount         ?? "",
    // qualification — Class X
    classX_institution: d.classX?.institution   ?? "",
    classX_board:       d.classX?.board         ?? "",
    classX_medium:      d.classX?.medium        ?? "",
    classX_percentage:  d.classX?.percentage    ?? "",
    classX_year:        d.classX?.yearOfPassing ?? "",
    // qualification — Class XII
    classXII_institution: d.classXII?.institution   ?? "",
    classXII_board:       d.classXII?.board         ?? "",
    classXII_medium:      d.classXII?.medium        ?? "",
    classXII_percentage:  d.classXII?.percentage    ?? "",
    classXII_year:        d.classXII?.yearOfPassing ?? "",
    // qualification — Graduation
    grad_institution: d.graduation?.institution   ?? "",
    grad_board:       d.graduation?.board         ?? "",
    grad_medium:      d.graduation?.medium        ?? "",
    grad_percentage:  d.graduation?.percentage    ?? "",
    grad_year:        d.graduation?.yearOfPassing ?? "",
    // guardian
    guardian:        d.guardian         ?? "father",
    fatherName:      d.fatherName       ?? "",
    fatherMobile:    d.fatherMobile     ?? "",
    fatherLandline:  d.fatherLandline   ?? "",
    fatherEmail:     d.fatherEmail      ?? "",
    fatherProfession:d.fatherProfession ?? "",
    motherName:      d.motherName       ?? "",
    motherMobile:    d.motherMobile     ?? "",
    motherEmail:     d.motherEmail      ?? "",
    motherProfession:d.motherProfession ?? "",
    noOfBrothers:    d.noOfBrothers     ?? "",
    noOfSisters:     d.noOfSisters      ?? "",
    localGuardianName:    d.localGuardianName    ?? "",
    localGuardianContact: d.localGuardianContact ?? "",
    localGuardianMobile:  d.localGuardianMobile  ?? "",
    // awards — always 4 slots
    academicAwards:    [...(d.academicAwards    ?? []), "","","",""].slice(0, 4),
    nonAcademicAwards: [...(d.nonAcademicAwards ?? []), "","","",""].slice(0, 4),
    photo: d.photo ?? "",
  };
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-8 rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-800 bg-slate-900/80">
        <h2 className="text-white font-semibold flex items-center gap-2" style={{ fontFamily: "'Syne', sans-serif" }}>
          <span className="w-1 h-4 rounded-full bg-cyan-500 inline-block" />
          {title}
        </h2>
      </div>
      <div className="p-6">{children}</div>
    </div>
  );
}

function Field({ label, children, required }: { label: string; children: React.ReactNode; required?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs text-slate-500 uppercase tracking-wide" style={{ fontFamily: "'DM Sans', sans-serif" }}>
        {label}{required && <span className="text-red-400 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}

const inputCls = "w-full px-3 py-2.5 rounded-lg border border-slate-800 bg-slate-900/60 text-slate-200 text-sm placeholder-slate-700 focus:outline-none focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/20 transition-all duration-200";
const selectCls = `${inputCls} cursor-pointer`;
const readonlyCls = "w-full px-3 py-2.5 rounded-lg border border-slate-800/40 bg-slate-800/30 text-slate-500 text-sm cursor-not-allowed";

export default function ProfileForm({ student, studentCode }: Props) {
  const [saving, setSaving]         = useState(false);
  const [saved, setSaved]           = useState(false);
  const [error, setError]           = useState("");
  const [form, setForm]             = useState(() => buildForm(student));
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoPreview, setPhotoPreview]     = useState<string>(student?.photo ?? "");

  // ── re-sync form when student data arrives from server ──────
  useEffect(() => {
    if (student) setForm(buildForm(student));
  }, [student]);

  const set = (key: string, value: any) => setForm((f) => ({ ...f, [key]: value }));

  const toggleHobby = (h: string) => {
    setForm((f) => ({
      ...f,
      hobbies: f.hobbies.includes(h)
        ? f.hobbies.filter((x: string) => x !== h)
        : [...f.hobbies, h],
    }));
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { setError("Photo must be under 2MB."); return; }
    setPhotoUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("studentCode", studentCode);
      const res = await fetch("/api/students/upload-photo", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setPhotoPreview(data.url);
      set("photo", data.url);
    } catch (err: any) {
      setError(err.message || "Photo upload failed.");
    } finally {
      setPhotoUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true); setSaved(false); setError("");
    try {
      const res = await fetch("/api/students/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentCode, ...form }),
      });
      if (!res.ok) throw new Error("Failed to save");
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch {
      setError("Failed to save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit}>

      {/* ── Photo Upload ── */}
      <Section title="Student Photo">
        <div className="flex items-center gap-6">
          <div className="relative flex-shrink-0">
            <div className="w-24 h-24 rounded-xl overflow-hidden border-2 border-slate-700 bg-slate-800 flex items-center justify-center">
              {photoPreview ? (
                <img src={photoPreview} alt="Student photo" className="w-full h-full object-cover" />
              ) : (
                <svg className="w-10 h-10 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
              )}
            </div>
            {photoUploading && (
              <div className="absolute inset-0 rounded-xl bg-black/60 flex items-center justify-center">
                <svg className="w-6 h-6 animate-spin text-cyan-400" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
              </div>
            )}
          </div>
          <div>
            <p className="text-white text-sm font-medium mb-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>Upload Profile Photo</p>
            <p className="text-slate-500 text-xs mb-3" style={{ fontFamily: "'DM Sans', sans-serif" }}>JPG or PNG · Max 2MB · Passport size recommended</p>
            <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 bg-slate-800 text-slate-300 text-xs hover:border-cyan-500/50 hover:text-cyan-400 transition-all"
              style={{ fontFamily: "'DM Sans', sans-serif" }}>
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
              </svg>
              Choose Photo
              <input type="file" accept="image/jpeg,image/png" className="hidden" onChange={handlePhotoChange} />
            </label>
          </div>
        </div>
      </Section>

      {/* ── Student Profile ── */}
      <Section title="Student Profile">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Field label="Campus"><input readOnly value={student?.campus ?? "Barasat"} className={readonlyCls} /></Field>
          <Field label="Student Code"><input readOnly value={studentCode} className={readonlyCls} /></Field>
          <Field label="University Mail-ID"><input readOnly value={student?.universityEmail ?? ""} className={readonlyCls} /></Field>
          <Field label="Batch Name"><input readOnly value={student?.batchName ?? student?.batch ?? ""} className={readonlyCls} /></Field>
          <Field label="First Name" required><input value={form.firstName} onChange={(e) => set("firstName", e.target.value)} className={inputCls} /></Field>
          <Field label="Middle Name"><input value={form.middleName} onChange={(e) => set("middleName", e.target.value)} className={inputCls} /></Field>
          <Field label="Surname" required><input value={form.surname} onChange={(e) => set("surname", e.target.value)} className={inputCls} /></Field>
          <Field label="Landline"><input value={form.landline} onChange={(e) => set("landline", e.target.value)} className={inputCls} /></Field>
          <Field label="Mobile 1"><input value={form.mobile1} onChange={(e) => set("mobile1", e.target.value)} className={inputCls} /></Field>
          <Field label="Mobile 2"><input value={form.mobile2} onChange={(e) => set("mobile2", e.target.value)} className={inputCls} /></Field>
          <Field label="Blood Group">
            <select value={form.bloodGroup} onChange={(e) => set("bloodGroup", e.target.value)} className={selectCls}>
              <option value="">Select</option>
              {BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}
            </select>
          </Field>
          <Field label="Height"><input value={form.height} onChange={(e) => set("height", e.target.value)} placeholder="cm" className={inputCls} /></Field>
          <Field label="Weight"><input value={form.weight} onChange={(e) => set("weight", e.target.value)} placeholder="kg" className={inputCls} /></Field>
          <Field label="Date of Birth" required><input type="date" value={form.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} className={inputCls} /></Field>
          <Field label="Place of Birth"><input value={form.placeOfBirth} onChange={(e) => set("placeOfBirth", e.target.value)} className={inputCls} /></Field>
          <Field label="Career Goal"><input value={form.careerGoal} onChange={(e) => set("careerGoal", e.target.value)} className={inputCls} /></Field>
          <Field label="Religion">
            <select value={form.religion} onChange={(e) => set("religion", e.target.value)} className={selectCls}>
              <option value="">Select</option>
              {RELIGIONS.map((r) => <option key={r}>{r}</option>)}
            </select>
          </Field>
          <Field label="Caste"><input value={form.caste} onChange={(e) => set("caste", e.target.value)} className={inputCls} /></Field>
          <Field label="Nationality">
            <select value={form.nationality} onChange={(e) => set("nationality", e.target.value)} className={selectCls}>
              <option value="Indian">Indian</option>
              <option value="Other">Other</option>
            </select>
          </Field>
          <Field label="Major Disease"><input value={form.majorDisease} onChange={(e) => set("majorDisease", e.target.value)} className={inputCls} /></Field>
          <Field label="Why Choose This Course">
            <input value={form.whyChooseCourse} onChange={(e) => set("whyChooseCourse", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Student ABC ID"><input readOnly value={student?.abcId ?? ""} className={readonlyCls} /></Field>
        </div>

        {/* Hobbies */}
        <div className="mt-5">
          <label className="text-xs text-slate-500 uppercase tracking-wide block mb-3" style={{ fontFamily: "'DM Sans', sans-serif" }}>Hobby</label>
          <div className="flex flex-wrap gap-3">
            {HOBBIES.map((h) => (
              <label key={h} className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={form.hobbies.includes(h)} onChange={() => toggleHobby(h)} className="w-3.5 h-3.5 accent-cyan-500" />
                <span className="text-slate-400 text-xs" style={{ fontFamily: "'DM Sans', sans-serif" }}>{h}</span>
              </label>
            ))}
          </div>
          <div className="mt-3">
            <Field label="Mention if any">
              <input value={form.otherHobby} onChange={(e) => set("otherHobby", e.target.value)} className={inputCls} />
            </Field>
          </div>
        </div>

        {/* Hostel */}
        <div className="mt-5 flex items-center gap-4">
          <label className="text-xs text-slate-500 uppercase tracking-wide" style={{ fontFamily: "'DM Sans', sans-serif" }}>Hostel Border</label>
          {["Yes","No"].map((v) => (
            <label key={v} className="flex items-center gap-1.5 cursor-pointer">
              <input type="radio" name="hostel" checked={form.hostelBorder === (v === "Yes")} onChange={() => set("hostelBorder", v === "Yes")} className="accent-cyan-500" />
              <span className="text-slate-400 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>{v}</span>
            </label>
          ))}
        </div>
      </Section>

      {/* ── Present Address ── */}
      <Section title="Present Address Details">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="md:col-span-1">
            <Field label="Present Address">
              <textarea value={form.presentAddress} onChange={(e) => set("presentAddress", e.target.value)} rows={3} className={`${inputCls} resize-none`} />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4">
            <Field label="City / Town"><input value={form.presentCity} onChange={(e) => set("presentCity", e.target.value)} className={inputCls} /></Field>
            <Field label="Area"><input value={form.presentArea} onChange={(e) => set("presentArea", e.target.value)} className={inputCls} /></Field>
            <Field label="District">
              <select value={form.presentDistrict} onChange={(e) => set("presentDistrict", e.target.value)} className={selectCls}>
                <option value="">Select</option>
                {DISTRICTS.map((d) => <option key={d}>{d}</option>)}
              </select>
            </Field>
          </div>
          <Field label="P.O"><input value={form.presentPO} onChange={(e) => set("presentPO", e.target.value)} className={inputCls} /></Field>
          <Field label="P.S"><input value={form.presentPS} onChange={(e) => set("presentPS", e.target.value)} className={inputCls} /></Field>
          <Field label="Aadhar Card No."><input value={form.aadharCard} onChange={(e) => set("aadharCard", e.target.value)} className={inputCls} /></Field>
          <Field label="State">
            <select value={form.presentState} onChange={(e) => set("presentState", e.target.value)} className={selectCls}>
              <option value="">Select</option>
              {STATES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="Pin"><input value={form.presentPin} onChange={(e) => set("presentPin", e.target.value)} className={inputCls} /></Field>
        </div>
      </Section>

      {/* ── Permanent Address ── */}
      <Section title="Permanent Address Details">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="md:col-span-1">
            <Field label="Permanent Address">
              <textarea value={form.permanentAddress} onChange={(e) => set("permanentAddress", e.target.value)} rows={3} className={`${inputCls} resize-none`} />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4">
            <Field label="City / Town"><input value={form.permanentCity} onChange={(e) => set("permanentCity", e.target.value)} className={inputCls} /></Field>
            <Field label="District">
              <select value={form.permanentDistrict} onChange={(e) => set("permanentDistrict", e.target.value)} className={selectCls}>
                <option value="">Select</option>
                {DISTRICTS.map((d) => <option key={d}>{d}</option>)}
              </select>
            </Field>
          </div>
          <Field label="P.O"><input value={form.permanentPO} onChange={(e) => set("permanentPO", e.target.value)} className={inputCls} /></Field>
          <Field label="P.S"><input value={form.permanentPS} onChange={(e) => set("permanentPS", e.target.value)} className={inputCls} /></Field>
          <Field label="Aadhar Card No."><input value={form.permanentAadhar} onChange={(e) => set("permanentAadhar", e.target.value)} className={inputCls} /></Field>
          <Field label="State">
            <select value={form.permanentState} onChange={(e) => set("permanentState", e.target.value)} className={selectCls}>
              <option value="">Select</option>
              {STATES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="Pin"><input value={form.permanentPin} onChange={(e) => set("permanentPin", e.target.value)} className={inputCls} /></Field>
          <Field label="Email"><input type="email" value={form.personalEmail} onChange={(e) => set("personalEmail", e.target.value)} className={inputCls} /></Field>
          <Field label="FB Account No"><input value={form.fbAccount} onChange={(e) => set("fbAccount", e.target.value)} className={inputCls} /></Field>
          <Field label="Whatsapp No"><input value={form.whatsapp} onChange={(e) => set("whatsapp", e.target.value)} className={inputCls} /></Field>
        </div>
      </Section>

      {/* ── Qualification ── */}
      <Section title="Qualification Details">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            { title: "Details of Class X",    prefix: "classX",  boards: BOARDS_X },
            { title: "Details of Class XII",   prefix: "classXII", boards: BOARDS_XII },
            { title: "Details of Graduation",  prefix: "grad",    boards: BOARDS_XII },
          ].map(({ title, prefix, boards }) => (
            <div key={prefix}>
              <p className="text-slate-400 text-xs font-semibold uppercase tracking-widest mb-4 text-center" style={{ fontFamily: "'DM Sans', sans-serif" }}>{title}</p>
              <div className="space-y-3">
                <Field label="Institution"><input value={(form as any)[`${prefix}_institution`]} onChange={(e) => set(`${prefix}_institution`, e.target.value)} className={inputCls} /></Field>
                <Field label="Board">
                  <select value={(form as any)[`${prefix}_board`]} onChange={(e) => set(`${prefix}_board`, e.target.value)} className={selectCls}>
                    <option value="">Select</option>
                    {boards.map((b) => <option key={b}>{b}</option>)}
                  </select>
                </Field>
                <Field label="Medium">
                  <select value={(form as any)[`${prefix}_medium`]} onChange={(e) => set(`${prefix}_medium`, e.target.value)} className={selectCls}>
                    <option value="">Select</option>
                    {MEDIUMS.map((m) => <option key={m}>{m}</option>)}
                  </select>
                </Field>
                <Field label="Percentage"><input type="number" value={(form as any)[`${prefix}_percentage`]} onChange={(e) => set(`${prefix}_percentage`, e.target.value)} className={inputCls} /></Field>
                <Field label="Year of Passing"><input type="number" value={(form as any)[`${prefix}_year`]} onChange={(e) => set(`${prefix}_year`, e.target.value)} placeholder="YYYY" className={inputCls} /></Field>
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* ── Guardian ── */}
      <Section title="Guardian Details">
        <div className="mb-5 flex items-center gap-4">
          <span className="text-slate-400 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>Student Guardian</span>
          {["father","mother"].map((g) => (
            <label key={g} className="flex items-center gap-1.5 cursor-pointer">
              <input type="radio" name="guardian" checked={form.guardian === g} onChange={() => set("guardian", g)} className="accent-cyan-500" />
              <span className="text-slate-300 text-sm capitalize" style={{ fontFamily: "'DM Sans', sans-serif" }}>{g}</span>
            </label>
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Field label="Father's Name"><input value={form.fatherName} onChange={(e) => set("fatherName", e.target.value)} className={inputCls} /></Field>
          <Field label="Father's Landline"><input value={form.fatherLandline} onChange={(e) => set("fatherLandline", e.target.value)} className={inputCls} /></Field>
          <Field label="Father's Mobile"><input value={form.fatherMobile} onChange={(e) => set("fatherMobile", e.target.value)} className={inputCls} /></Field>
          <Field label="Father's E-Mail"><input type="email" value={form.fatherEmail} onChange={(e) => set("fatherEmail", e.target.value)} className={inputCls} /></Field>
          <Field label="Father's Profession">
            <select value={form.fatherProfession} onChange={(e) => set("fatherProfession", e.target.value)} className={selectCls}>
              <option value="">Select</option>
              {PROFESSIONS.map((p) => <option key={p}>{p}</option>)}
            </select>
          </Field>
          <div />
          <Field label="Mother's Name"><input value={form.motherName} onChange={(e) => set("motherName", e.target.value)} className={inputCls} /></Field>
          <Field label="Mother's Contact No"><input value={form.motherMobile} onChange={(e) => set("motherMobile", e.target.value)} className={inputCls} /></Field>
          <Field label="Mother's Profession">
            <select value={form.motherProfession} onChange={(e) => set("motherProfession", e.target.value)} className={selectCls}>
              <option value="">Select</option>
              {PROFESSIONS.map((p) => <option key={p}>{p}</option>)}
            </select>
          </Field>
          <Field label="Mother's E-Mail"><input type="email" value={form.motherEmail} onChange={(e) => set("motherEmail", e.target.value)} className={inputCls} /></Field>
          <Field label="No of Brothers"><input type="number" value={form.noOfBrothers} onChange={(e) => set("noOfBrothers", e.target.value)} className={inputCls} /></Field>
          <Field label="No of Sisters"><input type="number" value={form.noOfSisters} onChange={(e) => set("noOfSisters", e.target.value)} className={inputCls} /></Field>
        </div>
        <div className="mt-6">
          <p className="text-slate-400 text-xs font-semibold uppercase tracking-widest mb-4" style={{ fontFamily: "'DM Sans', sans-serif" }}>Local Guardian Details</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <Field label="Local Guardian Name"><input value={form.localGuardianName} onChange={(e) => set("localGuardianName", e.target.value)} className={inputCls} /></Field>
            <Field label="Local Guardian Contact"><input value={form.localGuardianContact} onChange={(e) => set("localGuardianContact", e.target.value)} className={inputCls} /></Field>
            <Field label="Local Guardian Mobile"><input value={form.localGuardianMobile} onChange={(e) => set("localGuardianMobile", e.target.value)} className={inputCls} /></Field>
          </div>
        </div>
      </Section>

      {/* ── Awards ── */}
      <Section title="Awards / Achievement / Honored">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <p className="text-slate-400 text-xs font-semibold uppercase tracking-widest mb-3 text-center" style={{ fontFamily: "'DM Sans', sans-serif" }}>Academic Awards</p>
            <div className="space-y-2">
              {[0,1,2,3].map((i) => (
                <input key={i} value={form.academicAwards[i] ?? ""} onChange={(e) => {
                  const a = [...form.academicAwards]; a[i] = e.target.value; set("academicAwards", a);
                }} className={inputCls} />
              ))}
            </div>
          </div>
          <div>
            <p className="text-slate-400 text-xs font-semibold uppercase tracking-widest mb-3 text-center" style={{ fontFamily: "'DM Sans', sans-serif" }}>Non Academic Awards</p>
            <div className="space-y-2">
              {[0,1,2,3].map((i) => (
                <input key={i} value={form.nonAcademicAwards[i] ?? ""} onChange={(e) => {
                  const a = [...form.nonAcademicAwards]; a[i] = e.target.value; set("nonAcademicAwards", a);
                }} className={inputCls} />
              ))}
            </div>
          </div>
        </div>
      </Section>

      {/* status messages */}
      {error && (
        <div className="mb-4 px-4 py-3 rounded-lg border border-red-500/30 bg-red-500/10 text-red-400 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>{error}</div>
      )}
      {saved && (
        <div className="mb-4 px-4 py-3 rounded-lg border border-green-500/30 bg-green-500/10 text-green-400 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>✓ Profile saved successfully!</div>
      )}

      <div className="flex justify-center pb-8">
        <button type="submit" disabled={saving}
          className="relative group px-10 py-3 rounded-lg text-sm font-semibold text-white overflow-hidden disabled:opacity-60"
          style={{ fontFamily: "'DM Sans', sans-serif" }}
        >
          <span className="absolute inset-0 rounded-lg" style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }} />
          <span className="absolute inset-0 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity duration-300"
            style={{ background: "linear-gradient(135deg, #38bdf8, #818cf8)", boxShadow: "0 0 24px rgba(99,102,241,0.5)" }} />
          <span className="relative flex items-center gap-2">
            {saving
              ? <><svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>Saving...</>
              : "Submit"
            }
          </span>
        </button>
      </div>
    </form>
  );
}
