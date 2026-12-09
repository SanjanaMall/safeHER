import mongoose, { Schema, Document } from "mongoose";

export interface ISmsCredential extends Document {
  userId: string;
  smsId: string;
  secretEnc: string;
  keyVersion: number;
  counter: number;
  createdAt: Date;
  updatedAt: Date;
}

const SmsCredentialSchema = new Schema<ISmsCredential>(
  {
    userId: { type: String, required: true, unique: true, index: true },
    smsId: { type: String, required: true, unique: true, index: true },
    secretEnc: { type: String, required: true },
    keyVersion: { type: Number, default: 1 },
    counter: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const SmsCredentialModel =
  (mongoose.models.SmsCredential as mongoose.Model<ISmsCredential>) ||
  mongoose.model<ISmsCredential>("SmsCredential", SmsCredentialSchema);
