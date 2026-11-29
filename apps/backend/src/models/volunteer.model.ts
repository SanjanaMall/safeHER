import mongoose, { Schema, Document } from "mongoose";

export interface IVolunteer extends Document {
  userId: string;
  name: string;
  phoneNumber: string;
  phoneNormalized: string;
  address: string;
  age: number | null;
  occupation: string;
  isAvailable: boolean;
  sourceRole: "user" | "guardian" | "volunteer" | "admin";
  profileCompleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const VolunteerSchema = new Schema<IVolunteer>(
  {
    userId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    phoneNumber: { type: String, required: true },
    phoneNormalized: { type: String, required: true, unique: true, index: true },
    address: { type: String, default: "" },
    age: { type: Number, default: null },
    occupation: { type: String, default: "" },
    isAvailable: { type: Boolean, default: true },
    sourceRole: {
      type: String,
      enum: ["user", "guardian", "volunteer", "admin"],
      default: "volunteer",
    },
    profileCompleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const VolunteerModel =
  mongoose.models.Volunteer ||
  mongoose.model<IVolunteer>("Volunteer", VolunteerSchema);
