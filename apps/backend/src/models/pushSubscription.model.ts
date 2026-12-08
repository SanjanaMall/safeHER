import mongoose, { Schema, Document } from "mongoose";

export interface IPushSubscription extends Document {
  key: string; // endpoint (web push) or Expo token - unique
  userId: string;
  kind: "webpush" | "expo";
  endpoint?: string;
  token?: string;
  keys?: { p256dh: string; auth: string };
  userAgent?: string;
  createdAt: Date;
  lastSeenAt: Date;
}

const PushSubscriptionSchema = new Schema<IPushSubscription>(
  {
    key: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    kind: { type: String, enum: ["webpush", "expo"], required: true },
    endpoint: { type: String },
    token: { type: String },
    keys: { p256dh: { type: String }, auth: { type: String } },
    userAgent: { type: String },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export const PushSubscriptionModel =
  (mongoose.models.PushSubscription as mongoose.Model<IPushSubscription>) ||
  mongoose.model<IPushSubscription>("PushSubscription", PushSubscriptionSchema);
