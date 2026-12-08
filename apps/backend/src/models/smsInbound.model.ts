import mongoose, { Schema, Document } from "mongoose";

export type SmsInboundResult =
  | "ACCEPTED"
  | "BAD_MAC"
  | "STALE"
  | "REPLAY"
  | "UNKNOWN_USER"
  | "MALFORMED";

export interface ISmsInbound extends Document {
  fromNumber: string;
  rawBody: string;
  receivedAt: Date;
  result: SmsInboundResult;
  userId?: string;
  alertId?: string;
}

const SmsInboundSchema = new Schema<ISmsInbound>({
  fromNumber: { type: String, required: true },
  rawBody: { type: String, required: true },
  receivedAt: { type: Date, default: Date.now, index: true },
  result: {
    type: String,
    enum: ["ACCEPTED", "BAD_MAC", "STALE", "REPLAY", "UNKNOWN_USER", "MALFORMED"],
    required: true,
  },
  userId: { type: String },
  alertId: { type: String },
});

export const SmsInboundModel =
  (mongoose.models.SmsInbound as mongoose.Model<ISmsInbound>) ||
  mongoose.model<ISmsInbound>("SmsInbound", SmsInboundSchema);
