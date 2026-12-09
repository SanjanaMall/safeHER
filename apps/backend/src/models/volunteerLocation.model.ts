import mongoose, { Schema, Document } from "mongoose";

export interface IVolunteerLocation extends Document {
  userId: string;
  name: string;
  phone: string;
  location: { type: string; coordinates: number[] }; // [lng, lat]
  updatedAt: Date;
}

const VolunteerLocationSchema = new Schema<IVolunteerLocation>({
  userId: { type: String, required: true, unique: true, index: true },
  name: { type: String, default: "Volunteer" },
  phone: { type: String, default: "" },
  location: {
    type: { type: String, enum: ["Point"], default: "Point" },
    coordinates: { type: [Number], required: true },
  },
  updatedAt: { type: Date, default: Date.now, index: true },
});
VolunteerLocationSchema.index({ location: "2dsphere" });

export const VolunteerLocationModel =
  (mongoose.models.VolunteerLocation as mongoose.Model<IVolunteerLocation>) ||
  mongoose.model<IVolunteerLocation>("VolunteerLocation", VolunteerLocationSchema);
