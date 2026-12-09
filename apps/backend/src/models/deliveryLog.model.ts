import mongoose, { Schema, Document } from "mongoose";

export interface IDeliveryLog extends Document {
  deliveryId: string;
  alertId: string;
  recipientUserId?: string;
  recipientPhone?: string;
  recipientName?: string;
  recipientRole: "guardian" | "volunteer";
  channel: "WEBPUSH" | "EXPO" | "SMS";
  status: "QUEUED" | "SENT" | "DELIVERED" | "FAILED" | "ACKED";
  providerId?: string;
  error?: string;
  queuedAt: Date;
  sentAt?: Date;
  deliveredAt?: Date;
  ackedAt?: Date;
}

const DeliveryLogSchema = new Schema<IDeliveryLog>({
  deliveryId: { type: String, required: true, unique: true, index: true },
  alertId: { type: String, required: true, index: true },
  recipientUserId: { type: String },
  recipientPhone: { type: String },
  recipientName: { type: String },
  recipientRole: { type: String, enum: ["guardian", "volunteer"], required: true },
  channel: { type: String, enum: ["WEBPUSH", "EXPO", "SMS"], required: true },
  status: {
    type: String,
    enum: ["QUEUED", "SENT", "DELIVERED", "FAILED", "ACKED"],
    default: "QUEUED",
  },
  providerId: { type: String },
  error: { type: String },
  queuedAt: { type: Date, default: Date.now },
  sentAt: { type: Date },
  deliveredAt: { type: Date },
  ackedAt: { type: Date },
});

export const DeliveryLogModel =
  (mongoose.models.DeliveryLog as mongoose.Model<IDeliveryLog>) ||
  mongoose.model<IDeliveryLog>("DeliveryLog", DeliveryLogSchema);
