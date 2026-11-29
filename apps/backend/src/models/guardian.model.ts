import mongoose, { Schema, Document } from "mongoose";

export interface IGuardianRecord extends Document {
  guardianId: string;
  userId: string;
  userName: string;
  userPhone: string;
  name: string;
  phone: string;
  phoneNormalized: string;
  relationship: string;
  isPrimary: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const GuardianSchema = new Schema<IGuardianRecord>(
  {
    guardianId: { type: String, required: true },
    userId: { type: String, required: true, index: true },
    userName: { type: String, required: true },
    userPhone: { type: String, required: true },
    name: { type: String, required: true },
    phone: { type: String, required: true },
    phoneNormalized: { type: String, required: true, index: true },
    relationship: { type: String, default: "Guardian" },
    isPrimary: { type: Boolean, default: false },
  },
  { timestamps: true }
);

GuardianSchema.index({ userId: 1, guardianId: 1 }, { unique: true });
GuardianSchema.index({ userId: 1, phoneNormalized: 1 });

export const GuardianModel =
  mongoose.models.Guardian ||
  mongoose.model<IGuardianRecord>("Guardian", GuardianSchema);
