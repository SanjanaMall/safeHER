import mongoose, { Schema, Document } from "mongoose";

export interface IAlertEvent extends Document {
  alertId: string;
  type: string;
  at: Date;
  meta?: Record<string, unknown>;
}

const AlertEventSchema = new Schema<IAlertEvent>({
  alertId: { type: String, required: true, index: true },
  type: { type: String, required: true },
  at: { type: Date, default: Date.now, index: true },
  meta: { type: Schema.Types.Mixed },
});

export const AlertEventModel =
  (mongoose.models.AlertEvent as mongoose.Model<IAlertEvent>) ||
  mongoose.model<IAlertEvent>("AlertEvent", AlertEventSchema);
