import mongoose, { Schema, Document } from "mongoose";

export interface ILocationHistory extends Document {
  userId: string;
  alertId?: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  speed?: number | null;
  heading?: number | null;
  address?: string;
  isEmergency: boolean;
  createdAt: Date;
}

// TTL: 30 days (1 month) in seconds (30 * 24 * 60 * 60 = 2,592,000s)
// MongoDB automatically deletes SOS location history 1 month after createdAt.
export const ONE_MONTH_SECONDS = 30 * 24 * 60 * 60;
export const ONE_MONTH_MS = ONE_MONTH_SECONDS * 1000;

const LocationHistorySchema = new Schema<ILocationHistory>({
  userId: { type: String, required: true, index: true },
  alertId: { type: String, index: true },
  latitude: { type: Number, required: true },
  longitude: { type: Number, required: true },
  accuracy: { type: Number },
  speed: { type: Number, default: null },
  heading: { type: Number, default: null },
  address: { type: String },
  isEmergency: { type: Boolean, default: true, index: true },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: ONE_MONTH_SECONDS,
    index: true,
  },
});

LocationHistorySchema.index({ userId: 1, createdAt: -1 });
LocationHistorySchema.index({ userId: 1, alertId: 1, createdAt: -1 });

export const LocationHistoryModel =
  mongoose.models.LocationHistory ||
  mongoose.model<ILocationHistory>("LocationHistory", LocationHistorySchema);
