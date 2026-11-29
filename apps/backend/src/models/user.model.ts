import mongoose, { Schema, Document } from "mongoose";

export interface IGuardianContact {
  id: string;
  name: string;
  phone: string;
  phoneNormalized?: string;
  relationship: string;
  isPrimary: boolean;
}

export interface ILastLocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
  speed?: number | null;
  heading?: number | null;
  address?: string;
  isSharing: boolean;
  isEmergency: boolean;
  timestamp: Date;
}

export interface IUser extends Document {
  userId: string;
  name: string;
  phoneNumber: string;
  phoneNormalized: string;
  address?: string;
  age?: number | null;
  occupation?: string;
  profileCompleted?: boolean;
  role: "user" | "guardian" | "volunteer" | "admin";
  isVerified: boolean;
  guardians: IGuardianContact[];
  lastLocation?: ILastLocation;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const GuardianContactSchema = new Schema<IGuardianContact>(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    phone: { type: String, required: true },
    phoneNormalized: { type: String },
    relationship: { type: String, default: "Guardian" },
    isPrimary: { type: Boolean, default: false },
  },
  { _id: false }
);

const UserSchema = new Schema<IUser>(
  {
    userId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    phoneNumber: { type: String, required: true },
    phoneNormalized: { type: String, required: true, index: true },
    address: { type: String, default: "" },
    age: { type: Number, default: null },
    occupation: { type: String, default: "" },
    profileCompleted: { type: Boolean, default: false },
    role: {
      type: String,
      enum: ["user", "guardian", "volunteer", "admin"],
      default: "user",
    },
    isVerified: { type: Boolean, default: true },
    guardians: {
      type: [GuardianContactSchema],
      validate: [
        (val: IGuardianContact[]) => val.length <= 5,
        "Cannot exceed 5 trusted guardians",
      ],
      default: [],
    },
    lastLocation: {
      latitude: { type: Number },
      longitude: { type: Number },
      accuracy: { type: Number },
      speed: { type: Number, default: null },
      heading: { type: Number, default: null },
      address: { type: String },
      isSharing: { type: Boolean, default: false },
      isEmergency: { type: Boolean, default: false },
      timestamp: { type: Date },
    },
    lastLoginAt: { type: Date },
  },
  { timestamps: true }
);

UserSchema.index({ phoneNormalized: 1, role: 1 }, { unique: true });

export const UserModel =
  mongoose.models.User || mongoose.model<IUser>("User", UserSchema);
