import mongoose, { Schema, Document, Model } from "mongoose";

export interface INotice extends Document {
  title: string;
  body?: string;
  tag: "Admission" | "Exam" | "Event" | "Result" | "Holiday" | "General";
  pinned: boolean;
  postedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

const NoticeSchema = new Schema<INotice>(
  {
    title:    { type: String, required: true, trim: true },
    body:     { type: String, trim: true },
    tag:      {
      type: String,
      enum: ["Admission", "Exam", "Event", "Result", "Holiday", "General"],
      default: "General",
    },
    pinned:   { type: Boolean, default: false },
    postedBy: { type: String, trim: true },
  },
  { timestamps: true }
);

const Notice: Model<INotice> =
  mongoose.models.Notice ?? mongoose.model<INotice>("Notice", NoticeSchema);

export default Notice;
