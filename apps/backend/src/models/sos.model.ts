import mongoose, { Schema, Document } from "mongoose";

export interface ISosAlert extends Document {
  alertId: string;
  userId: string;
  userName: string;
  userPhone: string;
  status: "ACTIVE" | "CANCELLED" | "RESOLVED";
  triggeredAt: Date;
  resolvedAt?: Date;
  helplineDispatched: boolean;
  helplineDispatchedAt?: Date;
  helplineNumber: string;
  source?: "APP" | "SMS" | "SHAKE";
  clientAlertId?: string;
  triggeredAtClient?: Date;
  serverReceivedAt?: Date;
  acknowledgedAt?: Date;
  acknowledgedBy?: string;
  initialLocation?: {
    latitude: number;
    longitude: number;
    address?: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

const SosAlertSchema = new Schema<ISosAlert>(
  {
    alertId: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    userName: { type: String, required: true },
    userPhone: { type: String, required: true },
    status: {
      type: String,
      enum: ["ACTIVE", "CANCELLED", "RESOLVED"],
      default: "ACTIVE",
      index: true,
    },
    triggeredAt: { type: Date, default: Date.now },
    resolvedAt: { type: Date },
    helplineDispatched: { type: Boolean, default: false },
    helplineDispatchedAt: { type: Date },
    helplineNumber: { type: String, default: "112" },
    source: { type: String, enum: ["APP", "SMS", "SHAKE"], default: "APP" },
    clientAlertId: { type: String, unique: true, sparse: true },
    triggeredAtClient: { type: Date },
    serverReceivedAt: { type: Date },
    acknowledgedAt: { type: Date },
    acknowledgedBy: { type: String },
    initialLocation: {
      latitude: Number,
      longitude: Number,
      address: String,
    },
  },
  { timestamps: true }
);

export const SosAlertModel =
  mongoose.models.SosAlert ||
  mongoose.model<ISosAlert>("SosAlert", SosAlertSchema);
